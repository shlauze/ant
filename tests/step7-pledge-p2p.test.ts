import { test, after } from 'node:test'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { randomUUID } from 'node:crypto'
import { PDFDocument } from 'pdf-lib'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { day, hour, PLEDGE_CANCEL_MS } from '../shared.ts'
import type { Account } from '../server/db.ts'
const dir = mkdtempSync(join(tmpdir(), 'ant-pledge-test-'))
process.env.ANT_DATA = dir
process.env.ANT_FLAGS = 'all'
const { db, empty, seal, sha, id } = await import('../server/db.ts')
const { perform, view, tick } = await import('../server/domain.ts')
const { setFeatureFlag, isFeatureEnabled } = await import('../server/flags.ts')
const { requestFriend, respondFriend } = await import('../server/social.ts')
const { getPledgeRowByGoal, syncPledges, canAccessReceipt, assertAssignedReviewer, pledgeMetrics } =
  await import('../server/pledges.ts')
after(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})
const start = Date.UTC(2026, 11, 20, 8)
let seq = 0
function setup() {
  const s = empty()
  const users = ['owner', 'recipient', 'outsider', 'admin'].map((name) => ({
    id: name + '-' + ++seq,
    name,
    login: name + '_' + seq,
    created: start - day,
    alerts: [],
    zone: 'Asia/Almaty',
    reporting: 'Asia/Almaty',
    quiet: '22:00',
    endQuiet: '08:00',
    reminders: true,
    admin: name === 'admin',
  })) as Account[]
  s.users = users
  const [owner, recipient, outsider, admin] = users
  requestFriend(s, owner.id, recipient.id, start)
  respondFriend(s, recipient.id, owner.id, 'accept', start)
  const terms = {
    title: 'Synthetic commitment',
    result: 'A measurable result',
    proof: 'text',
    mode: 'free',
    category: 'Работа',
    shared: false,
    due: start + hour * 2,
    zone: 'Asia/Almaty',
  }
  const pledge = {
    amountKzt: 1000,
    beneficiaryKind: 'friend',
    recipientUserId: recipient.id,
    reviewerId: recipient.id,
    accepted: true,
  }
  const activate = (p: unknown = pledge, at = start) =>
    perform(
      s,
      owner,
      'live',
      { action: 'activate', accept: true, terms: { ...terms, due: at + hour * 2 }, pledge: p },
      at,
    ) as string
  return { s, owner, recipient, outsider, admin, activate, pledge, terms }
}
function upload(owner: Account, content: string, type = 'application/pdf') {
  const fid = id(),
    buf = Buffer.from(content)
  const meta = { id: fid, name: 'synthetic.pdf', type, size: buf.length }
  db.prepare('INSERT INTO files(id,space,uid,at,meta,digest,body) VALUES(?,?,?,?,?,?,?)').run(
    fid,
    'live',
    owner.id,
    start,
    seal(Buffer.from(JSON.stringify(meta)), fid).toString('base64'),
    sha(buf),
    seal(buf, fid),
  )
  return fid
}
test('migration 007 enables pledges, disabling remains possible', () => {
  assert.equal(
    db.prepare('SELECT name FROM schema_migrations WHERE version=6').get()?.name,
    '006_pledge_p2p',
  )
  assert.equal(db.prepare('SELECT name FROM schema_migrations WHERE version=7').get()?.name,'007_friend_first')
  assert.equal(isFeatureEnabled('ff_pledge_p2p'),true)
  setFeatureFlag('ff_pledge_p2p',false)
  assert.equal(isFeatureEnabled('ff_pledge_p2p'), false)
  const x = setup()
  assert.throws(() => x.activate(), /недоступна/)
  setFeatureFlag('ff_pledge_p2p', true)
})
test('amount, recipient, agreement, reviewer assignment and cross-space gates', () => {
  const x = setup()
  for (const amountKzt of [0, 99, 100.5, 20001, -100])
    assert.throws(() => x.activate({ ...x.pledge, amountKzt }))
  assert.throws(() => x.activate({ ...x.pledge, accepted: false }))
  assert.throws(() => x.activate({ ...x.pledge, recipientUserId: x.owner.id }))
  assert.throws(() => x.activate({ ...x.pledge, recipientUserId: x.outsider.id }))
  assert.throws(() =>
    perform(
      x.s,
      x.owner,
      'demo',
      { action: 'activate', accept: true, terms: x.terms, pledge: x.pledge },
      start,
    ),
  )
  const gid = x.activate(),
    g = x.s.goals.find((g) => g.id === gid)!
  assert.equal(g.commitmentMode, 'financial')
  assert.equal(g.verificationMethod, 'friend')
  assert.doesNotThrow(() => assertAssignedReviewer(g, x.recipient.id))
  assert.throws(() => assertAssignedReviewer(g, x.outsider.id))
  assert.throws(() =>
    perform(x.s, x.owner, 'live', { action: 'selfVerify', id: gid, version: g.version }, start + 100),
  )
  assert.equal(getPledgeRowByGoal(gid)?.status, 'committed')
  assert.equal(
    view(x.s, x.owner, undefined, start).mine.find((g) => g.id === gid)?.pledge?.amountKzt,
    1000,
  )
  assert.equal(view(x.s, x.outsider, undefined, start).pledgeReviews?.length, 0)
  assert.throws(() =>
    perform(
      x.s,
      x.owner,
      'live',
      { action: 'cancel', id: gid, version: g.version },
      start + PLEDGE_CANCEL_MS + 1,
    ),
  )
})
test('grace cancellation and successful goal need no transfer', () => {
  const x = setup(),
    gid = x.activate(),
    g = x.s.goals.find((g) => g.id === gid)!
  perform(x.s, x.owner, 'live', { action: 'cancel', id: gid, version: g.version }, start + 60_000)
  assert.equal(getPledgeRowByGoal(gid)?.status, 'cancelled')
  const gid2 = x.activate(),
    g2 = x.s.goals.find((g) => g.id === gid2)!
  g2.status = 'confirmed'
  syncPledges(x.s, start + hour)
  assert.equal(getPledgeRowByGoal(gid2)?.status, 'released')
})
test('appeal gate, owner-only upload, private receipt, recipient-only decision, version and replay protection', () => {
  const x = setup(),
    gid = x.activate(),
    g = x.s.goals.find((g) => g.id === gid)!
  const failedAt = start + 3 * hour
  g.status = 'failed'
  g.failedAt = failedAt
  syncPledges(x.s, failedAt)
  assert.equal(getPledgeRowByGoal(gid)?.status, 'awaiting_appeal')
  const receipt = upload(x.owner, 'synthetic receipt A')
  const submit = (who: Account, fid = receipt, space = 'live') =>
    perform(
      x.s,
      who,
      space,
      {
        action: 'pledgeSubmitReceipt',
        id: gid,
        pledgeVersion: getPledgeRowByGoal(gid)?.version,
        fileId: fid,
      },
      failedAt + 2 * day + 2,
    )
  assert.throws(() => submit(x.owner))
  assert.throws(() => x.activate(x.pledge, failedAt))
  g.status = 'appeal'
  syncPledges(x.s, failedAt + 2 * day)
  assert.equal(getPledgeRowByGoal(gid)?.status, 'awaiting_appeal')
  g.status = 'failed'
  g.resolved = failedAt + 2 * day
  syncPledges(x.s, failedAt + 2 * day)
  assert.equal(getPledgeRowByGoal(gid)?.status, 'due')
  assert.throws(() => submit(x.outsider))
  assert.throws(() => submit(x.owner, upload(x.outsider, 'foreign file')))
  assert.throws(() => submit(x.owner, upload(x.owner, 'invalid type', 'text/plain')))
  assert.throws(() => submit(x.owner, receipt, 'demo'))
  submit(x.owner)
  let row = getPledgeRowByGoal(gid)!
  assert.equal(row.status, 'receipt_submitted')
  assert.ok(canAccessReceipt(row, x.owner))
  assert.ok(canAccessReceipt(row, x.recipient))
  assert.ok(!canAccessReceipt(row, x.admin))
  assert.equal(canAccessReceipt(row, x.outsider), false)
  assert.equal(
    view(x.s, x.recipient, undefined, failedAt + 2 * day + 2).pledgeReviews?.[0]?.receiptFileId,
    receipt,
  )
  const decide = (who: Account, decision: string, version = row.version) =>
    perform(
      x.s,
      who,
      'live',
      { action: 'pledgeConfirmReceipt', id: gid, pledgeVersion: version, decision },
      failedAt + 2 * day + 3,
    )
  assert.throws(() => decide(x.owner, 'confirm'))
  assert.throws(() => decide(x.outsider, 'confirm'))
  assert.throws(() => decide(x.admin, 'confirm'))
  assert.throws(() => decide(x.recipient, 'confirm', row.version - 1))
  decide(x.recipient, 'reject')
  assert.equal(getPledgeRowByGoal(gid)?.status, 'due')
  assert.equal(db.prepare('SELECT 1 FROM files WHERE id=?').get(receipt), undefined)
  const receipt2 = upload(x.owner, 'synthetic receipt B')
  submit(x.owner, receipt2)
  row = getPledgeRowByGoal(gid)!
  decide(x.recipient, 'confirm')
  assert.equal(getPledgeRowByGoal(gid)?.status, 'settled')
  assert.throws(() => decide(x.recipient, 'confirm'))
  syncPledges(x.s, failedAt + 33 * day)
  assert.equal(getPledgeRowByGoal(gid)?.receipt_file_id, null)
  assert.equal(db.prepare('SELECT 1 FROM files WHERE id=?').get(receipt2), undefined)
  const later = failedAt + 34 * day,
    gid2 = x.activate(x.pledge, later),
    g2 = x.s.goals.find((g) => g.id === gid2)!
  g2.status = 'failed'
  g2.failedAt = later + 3 * hour
  g2.resolved = later + 3 * hour
  syncPledges(x.s, later + 3 * hour)
  assert.throws(
    () =>
      perform(
        x.s,
        x.owner,
        'live',
        {
          action: 'pledgeSubmitReceipt',
          id: gid2,
          pledgeVersion: getPledgeRowByGoal(gid2)?.version,
          fileId: upload(x.owner, 'synthetic receipt B'),
        },
        later + 3 * hour + 1,
      ),
    /уже использован/,
  )
  assert.ok(Number(pledgeMetrics(x.s, later + 4 * hour)['Цена слова · подтверждено чеков']) >= 1)
})
test('charity receipts require admin confirmation', () => {
  const x = setup()
  const gid = x.activate({
    amountKzt: 900,
    beneficiaryKind: 'charity',
    charityKey: 'dara',
    reviewerId: x.recipient.id,
    accepted: true,
  })
  const g = x.s.goals.find((g) => g.id === gid)!
  g.status = 'failed'
  g.failedAt = start + 3 * hour
  g.resolved = start + 3 * hour
  const now = start + 4 * hour
  syncPledges(x.s, now)
  perform(
    x.s,
    x.owner,
    'live',
    {
      action: 'pledgeSubmitReceipt',
      id: gid,
      pledgeVersion: getPledgeRowByGoal(gid)?.version,
      fileId: upload(x.owner, 'synthetic charity receipt'),
    },
    now,
  )
  const decision = {
    action: 'pledgeConfirmReceipt',
    id: gid,
    pledgeVersion: getPledgeRowByGoal(gid)?.version,
    decision: 'confirm',
  }
  assert.throws(() => perform(x.s, x.recipient, 'live', decision, now + 1))
  perform(x.s, x.admin, 'live', decision, now + 1)
  assert.equal(getPledgeRowByGoal(gid)?.status, 'settled')
})

test('HTTP end-to-end: uploaded receipt is private, not public proof, and confirmation is scoped', async () => {
  const httpDir = mkdtempSync(join(tmpdir(), 'ant-pledge-http-'))
  const env = {
    ...process.env,
    ANT_DATA: httpDir,
    ANT_FLAGS: 'all',
    HOST: '127.0.0.1',
    PORT: '0',
    BOT_TOKEN: '',
    PUBLIC_URL: '',
    ANT_POSTHOG_MODE: 'off',
    ANT_REMOTE_BACKUP_MODE: 'off',
    ANT_EMAIL_MODE: 'off',
  }
  execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      "import {setFeatureFlag} from './server/flags.ts';setFeatureFlag('ff_pledge_p2p',true)",
    ],
    { env },
  )
  const proc = spawn(process.execPath, ['server/main.ts'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
  try {
    const base = String((await once(proc.stdout!, 'data'))[0])
      .trim()
      .split(' ')
      .at(-1)!
    async function req(path: string, cookie = '', body?: unknown, headers: Record<string, string> = {}) {
      return fetch(base + '/api/' + path, {
        method: body ? 'POST' : 'GET',
        headers: {
          cookie,
          'x-ant': '1',
          'idempotency-key': randomUUID(),
          ...(body ? { 'content-type': 'application/json' } : {}),
          ...headers,
        },
        body:
          body instanceof Uint8Array ? new Uint8Array(body) : body ? JSON.stringify(body) : undefined,
      })
    }
    async function register(name: string) {
      const r = await req('auth', '', {
        action: 'register',
        login: 'qa_pledge_' + name,
        name,
        password: 'test-only-password',
        zone: 'Asia/Almaty',
        preference: 'social',
        obstacle: '',
        accept: true,
      })
      assert.equal(r.status, 200)
      const cookie = r.headers.get('set-cookie')!.split(';')[0]
      const state = await (await req('state', cookie)).json()
      return { cookie, id: state.me.id as string }
    }
    const owner = await register('owner'),
      recipient = await register('recipient'),
      stranger = await register('stranger')
    // Seed only synthetic friend relation and a completed appeal in isolated SQLite.
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import {load,save,transaction} from './server/db.ts';
      import {requestFriend,respondFriend} from './server/social.ts';
      transaction(()=>{const s=load('live'); requestFriend(s,'${owner.id}','${recipient.id}');respondFriend(s,'${recipient.id}','${owner.id}','accept');save('live',s)})
    `,
      ],
      { env },
    )
    const act = await req('do', owner.cookie, {
      action: 'activate',
      accept: true,
      terms: {
        title: 'Synthetic HTTP goal',
        result: 'Test only',
        mode: 'free',
        proof: 'text',
        category: 'Работа',
        shared: false,
        due: Date.now() + 2 * hour,
        zone: 'Asia/Almaty',
      },
      pledge: {
        amountKzt: 500,
        beneficiaryKind: 'friend',
        recipientUserId: recipient.id,
        reviewerId: recipient.id,
        accepted: true,
      },
    })
    assert.equal(act.status, 200)
    const gid = (await act.json()).created as string
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `
      import {load,save,transaction} from './server/db.ts'; import {syncPledges} from './server/pledges.ts';
      transaction(()=>{const s=load('live');const g=s.goals.find(g=>g.id==='${gid}');g.status='failed';g.failedAt=Date.now()-1000;g.resolved=Date.now();syncPledges(s,Date.now());save('live',s)})
    `,
      ],
      { env },
    )
    const pdf = await PDFDocument.create()
    pdf.addPage().drawText('SYNTHETIC RECEIPT — NO TRANSACTION')
    const uploaded = await req('upload', owner.cookie, await pdf.save(), {
      'content-type': 'application/octet-stream',
      'x-filename': 'synthetic.pdf',
    })
    assert.equal(uploaded.status, 200)
    const fid = (await uploaded.json()).id
    const state = await (await req('state', owner.cookie)).json()
    const pledge = state.mine.find((g: { id: string }) => g.id === gid).pledge
    assert.equal(pledge.status, 'due')
    const submit = await req('do', owner.cookie, {
      action: 'pledgeSubmitReceipt',
      id: gid,
      pledgeVersion: pledge.version,
      fileId: fid,
    })
    assert.equal(submit.status, 200)
    const ownerFile = await req('file/' + fid, owner.cookie)
    assert.equal(ownerFile.status, 200)
    assert.equal(ownerFile.headers.get('cache-control'), 'private, no-store')
    assert.equal((await req('file/' + fid, recipient.cookie)).status, 200)
    assert.equal((await req('file/' + fid, stranger.cookie)).status, 404)
    const recipientData = await (await req('state', recipient.cookie)).json()
    const review = recipientData.pledgeReviews.find((p: { goalId: string }) => p.goalId === gid)
    assert.equal(review.receiptFileId, fid)
    const decision = {
      action: 'pledgeConfirmReceipt',
      id: gid,
      pledgeVersion: review.version,
      decision: 'confirm',
    }
    assert.equal((await req('do', owner.cookie, decision)).status, 404)
    assert.equal((await req('do', stranger.cookie, decision)).status, 404)
    assert.equal((await req('do', recipient.cookie, decision)).status, 200)
    const settled = await (await req('state', owner.cookie)).json()
    assert.equal(settled.mine.find((g: { id: string }) => g.id === gid).pledge.status, 'settled')
  } finally {
    proc.kill()
    await once(proc, 'exit')
    rmSync(httpDir, { recursive: true, force: true })
  }
})
function peerCase() {
  const x = setup()
  assert.throws(() => x.activate({ ...x.pledge, reviewerId: x.outsider.id }))
  assert.throws(() =>
    x.activate({
      ...x.pledge,
      beneficiaryKind: 'charity',
      recipientUserId: undefined,
      charityKey: 'https://invalid.example',
    }),
  )
  const id = x.activate(),
    g = x.s.goals.find((a) => a.id === id)!
  const act = (user: Account, action: string, offset: number, extra = {}) =>
    perform(x.s, user, 'live', { action, id, version: g.version, ...extra }, start + offset)
  const report = { text: 'A complete and timely result', links: [], files: [] }
  act(x.owner, 'submit', 1000, { report })
  assert.throws(() => act(x.admin, 'review', 2000, { decision: 'yes' }))
  assert.throws(() => act(x.outsider, 'review', 2000, { decision: 'yes' }))
  return { ...x, id, g, act, report }
}
test('peer rejection cannot trigger a transfer without consent, including after 48h', () => {
  const x = peerCase()
  x.act(x.recipient, 'review', 3000, { decision: 'no', reason: 'Insufficient proof' })
  syncPledges(x.s, start + 3 * day)
  assert.equal(getPledgeRowByGoal(x.id)?.status, 'awaiting_appeal')
  assert.throws(() => x.activate(x.pledge, start + 3 * day))
  x.act(x.owner, 'appeal', 3 * day + 1, { report: x.report })
  assert.equal(
    view(x.s, x.recipient, undefined, start + 3 * day + 2).reviews.find((g) => g.id === x.id)?.appeal
      ?.text,
    x.report.text,
  )
  assert.throws(() => x.act(x.admin, 'resolve', 3 * day + 3, { decision: 'no', reason: 'No proof' }))
  assert.throws(() => x.act(x.owner, 'waivePledge', 3 * day + 4))
  x.act(x.recipient, 'waivePledge', 3 * day + 5)
  assert.equal(x.g.status, 'confirmed')
  assert.equal(getPledgeRowByGoal(x.id)?.status, 'released')
})
test('only owner can agree to settlement after rejection', () => {
  const x = peerCase()
  x.act(x.recipient, 'review', 3000, { decision: 'no', reason: 'Insufficient proof' })
  assert.throws(() => x.act(x.recipient, 'acceptPledgeFailure', 4000, { accept: true }))
  assert.throws(() => x.act(x.owner, 'acceptPledgeFailure', 4000))
  x.act(x.owner, 'acceptPledgeFailure', 5000, { accept: true })
  assert.equal(getPledgeRowByGoal(x.id)?.status, 'due')
  assert.throws(() => x.act(x.owner, 'appeal', 6000, { report: x.report }))
})
test('no transfer on peer approval or reviewer timeout', () => {
  const x = peerCase()
  x.act(x.recipient, 'review', 3000, { decision: 'yes' })
  assert.equal(getPledgeRowByGoal(x.id)?.status, 'released')
  const z = peerCase()
  tick(z.s, start + day + 2000)
  assert.equal(z.g.status, 'void')
  assert.equal(getPledgeRowByGoal(z.id)?.status, 'cancelled')
})
