import {finishWithFriend} from './peer-fixture.ts'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { createHmac, randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { createInterface } from 'node:readline'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { deflateSync } from 'node:zlib'
import { PDFDocument, PDFName, PDFString } from 'pdf-lib'
import { day, hour } from '../shared.ts'

const unitDir = mkdtempSync(join(tmpdir(), 'ant-s6-unit-'))
const httpDir = mkdtempSync(join(tmpdir(), 'ant-s6-http-'))
process.env.ANT_DATA = unitDir
process.env.ANT_FLAGS = 'all,!ff_multi_party'

const BOT_TOKEN = '123456:STEP6_ACCEPTANCE_BOT_TOKEN'
const WEBHOOK_SECRET = 'step6_webhook_secret_token_32chars'

const { empty, db } = await import('../server/db.ts')
type Account = import('../server/db.ts').Account
const { perform, view, tick, adminView } = await import('../server/domain.ts')

let server: ReturnType<typeof spawn> | null = null
let serverUrl = ''

async function startServer() {
  server = spawn(process.execPath, ['server/main.ts'], {
    env: {
      ...process.env,
      ANT_DATA: httpDir,
      ANT_FLAGS: 'all,!ff_multi_party',
      PORT: '0',
      HOST: '127.0.0.1',
      PUBLIC_URL: 'https://ant.example.com',
      BOT_TOKEN,
      WEBHOOK_SECRET,
      BOT_NAME: 'ant_s6_bot',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  // A single stdout chunk may also include the public phone URL. Consume only
  // the local listening address, even if the first line is split across chunks.
  const lines = createInterface({ input: server.stdout!, crlfDelay: Infinity })
  try {
    const [line] = await once(lines, 'line')
    const match = /^ANT (http:\/\/127\.0\.0\.1:\d+)$/.exec(line)
    assert.ok(match, 'Expected the local HTTP test server address')
    serverUrl = match[1]
  } finally {
    lines.close()
  }
}

after(async () => {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit')
    server.kill()
    await exited
  }
  db.close()
  rmSync(unitDir, { recursive: true, force: true })
  rmSync(httpDir, { recursive: true, force: true })
})

let seq = 0
const baseNow = Date.UTC(2026, 11, 14, 7, 0)

function makeUsers(names: string[], now = baseNow): Account[] {
  return names.map((name) => {
    const id = name + '_' + ++seq
    return {
      id,
      name,
      login: id.toLowerCase(),
      created: now - 7 * day,
      alerts: [],
      zone: 'Asia/Almaty',
      reporting: 'Asia/Almaty',
      quiet: '22:00',
      endQuiet: '08:00',
      reminders: true,
    }
  })
}

function makeTinyPng(): Buffer {
  const crcTable = new Uint32Array(256)
  for (let n = 0; n < 256; n++) {
    let c = n
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1
    crcTable[n] = c >>> 0
  }
  const crc32 = (buf: Buffer) => {
    let c = 0xffffffff
    for (const byte of buf) c = crcTable[(c ^ byte) & 0xff] ^ (c >>> 8)
    return (c ^ 0xffffffff) >>> 0
  }
  const chunk = (type: string, data: Buffer) => {
    const tBuf = Buffer.from(type, 'ascii')
    const len = Buffer.alloc(4)
    len.writeUInt32BE(data.length, 0)
    const crcBuf = Buffer.alloc(4)
    crcBuf.writeUInt32BE(crc32(Buffer.concat([tBuf, data])), 0)
    return Buffer.concat([len, tBuf, data, crcBuf])
  }
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(1, 0)
  ihdr.writeUInt32BE(1, 4)
  ihdr[8] = 8
  ihdr[9] = 6
  const idat = deflateSync(Buffer.from([0, 185, 255, 0, 255]))
  return Buffer.concat([
    Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', Buffer.alloc(0)),
  ])
}

function signInitData(params: Record<string, string>) {
  const entries = Object.entries(params).sort(([a], [b]) => a.localeCompare(b))
  const dataCheckString = entries.map(([k, v]) => k + '=' + v).join('\n')
  const secret = createHmac('sha256', 'WebAppData').update(BOT_TOKEN).digest()
  const hash = createHmac('sha256', secret).update(dataCheckString).digest('hex')
  return new URLSearchParams({ ...params, hash }).toString()
}

async function httpReq(
  path: string,
  body?: unknown,
  cookie = '',
  extraHeaders: Record<string, string> = {},
) {
  const headers: Record<string, string> = {
    'x-ant': '1',
    'idempotency-key': randomUUID(),
    cookie,
    ...extraHeaders,
  }
  if (body && !headers['content-type']) headers['content-type'] = 'application/json'
  const r = await fetch(serverUrl + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers,
    body: body ? (Buffer.isBuffer(body) ? new Uint8Array(body) : JSON.stringify(body)) : undefined,
  })
  return {
    status: r.status,
    headers: r.headers,
    body: r.headers.get('content-type')?.includes('application/json')
      ? await r.json().catch(() => null)
      : await r.arrayBuffer(),
    cookie: r.headers.get('set-cookie')?.split(';')[0] || cookie,
  }
}

async function registerHttpUser(login: string, name: string) {
  const r = await httpReq('auth', {
    action: 'register',
    login,
    name,
    password: 'password-1234',
    zone: 'Asia/Almaty',
    preference: 'social',
    obstacle: '',
    accept: true,
  })
  assert.equal(r.status, 200)
  const st = await httpReq('state', undefined, r.cookie)
  assert.equal(st.status, 200)
  return { cookie: r.cookie, state: st.body, login }
}

test('Приёмка (2, 4, 6): 7-дневный челлендж с пропуском, скрытие провалов везде и Weekly Report', () => {
  const s = empty()
  const [a, b, admin] = makeUsers(['Acc2A', 'Acc2B', 'Acc2Adm'])
  admin.admin = true
  s.users = [a, b, admin]

  // Criterion (2): 7-day challenge with 1 miss rescued by freeze and a 2nd multi-day miss resetting streak
  const chId = perform(
    s,
    a,
    'test',
    { action: 'challengeCreate', templateKey: 'tpl_focus_7', maxFreezes: 1 },
    baseNow,
  ) as string
  perform(s, a, 'test', { action: 'challengeCheckin', id: chId }, baseNow + 1000)
  const day3 = baseNow + 2 * day
  perform(s, a, 'test', { action: 'challengeFreeze', id: chId, day: 'yesterday' }, day3)
  perform(s, a, 'test', { action: 'challengeCheckin', id: chId }, day3 + 1000)
  let chView = view(s, a, undefined, day3 + 2000).challenges!.find((c) => c.id === chId)!
  assert.equal(chView.myStreak, 2)
  assert.equal(chView.myFreezesUsed, 1)

  const day6 = baseNow + 5 * day
  assert.throws(
    () => perform(s, a, 'test', { action: 'challengeFreeze', id: chId, day: 'yesterday' }, day6),
    { statusCode: 400 },
  )
  perform(s, a, 'test', { action: 'challengeCheckin', id: chId }, day6 + 1000)
  chView = view(s, a, undefined, day6 + 2000).challenges!.find((c) => c.id === chId)!
  assert.equal(chView.myStreak, 1)
  assert.equal(chView.myCompletedDays, 3)

  // Criterion (4): Hidden failures never leak anywhere
  perform(s, a, 'test', { action: 'party', name: 'ПриватПати' }, baseNow)
  const pCode = view(s, a, undefined, baseNow).team!.code!
  perform(s, b, 'test', { action: 'enter', code: pCode }, baseNow + 100)
  perform(s, a, 'test', { action: 'friendRequest', user: b.id }, baseNow + 200)
  perform(s, b, 'test', { action: 'friendRespond', user: a.id, decision: 'accept' }, baseNow + 300)
  perform(s, a, 'test', { action: 'partnerRequest', user: b.id }, baseNow + 400)
  perform(s, b, 'test', { action: 'partnerRespond', user: a.id, decision: 'accept' }, baseNow + 500)

  perform(
    s,
    a,
    'test',
    {
      action: 'privacy',
      settings: {
        defaultVisibility: 'party',
        hideFailures: true,
        hideTitles: false,
        showInLeaderboards: true,
        allowFriendRequests: true,
      },
    },
    baseNow + 600,
  )

  const gcId = perform(
    s,
    a,
    'test',
    {
      action: 'groupCommitmentCreate',
      title: 'Группа со скрытием провалов',
      criteria: 'Выполнить отчёт за 2 дня',
      proofType: 'text',
      category: 'Работа',
      dueAt: baseNow + 2 * day,
      zone: 'Asia/Almaty',
      successMode: 'individual',
      activateNow: true,
    },
    baseNow + 700,
  ) as string
  const aGroupGoal = s.goals.find((g) => g.owner === a.id && g.groupCommitmentId === gcId)!
  perform(
    s,
    a,
    'test',
    { action: 'cancel', id: aGroupGoal.id, version: aGroupGoal.version },
    baseNow + 800,
  )

  const failDue = baseNow + 2 * hour
  const partnerFailId = perform(
    s,
    a,
    'test',
    {
      action: 'activate',
      accept: true,
      assignPartner: true,
      terms: {
        title: 'Проваленная задача партнёра',
        result: 'Чёткий результат',
        proof: 'text',
        category: 'Работа',
        due: failDue,
        shared: true,
        mode: 'social',
        zone: 'Asia/Almaty',
        visibility: 'party',
      },
    },
    baseNow + 900,
  ) as string

  const okId = perform(
    s,
    a,
    'test',
    {
      action: 'activate',
      accept: true,
      terms: {
        title: 'Успешная задача недели',
        result: 'Итог выполнен',
        proof: 'text',
        category: 'Личное',
        due: baseNow + 3 * hour,
        shared: false,
        mode: 'free',
        zone: 'Asia/Almaty',
      },
    },
    baseNow + 1000,
  ) as string
  const gOk = s.goals.find((g) => g.id === okId)!
  finishWithFriend(perform,s,a,gOk.id,baseNow + 2000)

  tick(s, failDue + hour)

  const bView = view(s, b, undefined, failDue + 2 * hour)
  assert.ok(!bView.team!.feed.some((p) => p.status === 'failed'))
  assert.ok(!bView.reviews.some((g) => g.status === 'failed'))
  assert.ok(!bView.partner!.active!.sharedCommitments.some((g) => g.status === 'failed'))
  const aPartForB = bView.groupCommitments![0].participants.find((p) => p.user.id === a.id)!
  assert.equal(aPartForB.status, 'unmarked')

  assert.equal(
    view(s, a, undefined, failDue + 2 * hour).mine.find((g) => g.id === partnerFailId)!.status,
    'failed',
  )
  assert.equal(adminView(s, admin).all.find((g) => g.id === partnerFailId)!.status, 'failed')

  // Criterion (6): Weekly Report arrives on Sunday >=18:00 local with accurate counts
  const sun1759 = Date.UTC(2026, 11, 20, 12, 59)
  const sun1800 = Date.UTC(2026, 11, 20, 13, 0)
  tick(s, sun1759)
  assert.equal(view(s, a, undefined, sun1759).weeklyReport?.isPreview, true)

  assert.equal(tick(s, sun1800), true)
  const wr = view(s, a, undefined, sun1800 + 1000).weeklyReport!
  assert.equal(wr.isPreview, undefined)
  assert.equal(wr.weekKey, '2026-12-14')
  assert.equal(wr.stats.created, 3)
  assert.equal(wr.stats.completed, 1)
  assert.equal(wr.stats.failed, 1)
  assert.equal(wr.stats.completionRate, 50)
  assert.equal(wr.stats.partyContribution.challengeCheckins, 3)
  assert.ok(a.alerts.some((al) => al.category === 'reports' && /Итоги недели готовы/.test(al.body)))
})

test('Приёмка HTTP (1, 3, 5, 7) + OWASP (IDOR, initData, файлы, CSRF/Rate Limits)', async () => {
  await startServer()

  const adm = await registerHttpUser('s6_admin', 'Админ')
  const a = await registerHttpUser('s6_alice', 'Алиса')
  const b = await registerHttpUser('s6_bob', 'Боб')
  const c = await registerHttpUser('s6_carol', 'Карина')
  const stranger = await registerHttpUser('s6_stranger', 'Чужой')

  execFileSync(process.execPath, ['server/admin.ts', adm.login], {
    env: { ...process.env, ANT_DATA: httpDir },
  })

  // OWASP 1: CSRF & Origin checks
  const noHeader = await fetch(serverUrl + '/api/do', {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: a.cookie },
    body: JSON.stringify({ action: 'analytics', name: 'app_open' }),
  })
  assert.equal(noHeader.status, 403)

  const evilOrigin = await httpReq('do', { action: 'analytics', name: 'app_open' }, a.cookie, {
    origin: 'https://evil.attacker.example',
  })
  assert.equal(evilOrigin.status, 403)

  // OWASP 2: Spoofed & replayed Telegram initData + reserved tg_ web login
  assert.equal(
    (
      await httpReq('auth', {
        action: 'register',
        login: 'tg_999001',
        name: 'Spoofed',
        password: 'password-1234',
        zone: 'Asia/Almaty',
        preference: 'free',
        obstacle: '',
        accept: true,
      })
    ).status,
    400,
  )

  const nowSec = Math.floor(Date.now() / 1000)
  const validInit = signInitData({
    auth_date: String(nowSec),
    user: JSON.stringify({ id: 777123, first_name: 'Тимур', allows_write_to_pm: true }),
  })
  const tgReg = await httpReq('auth', {
    init: validInit,
    accept: true,
    name: 'Тимур',
    zone: 'Asia/Almaty',
    preference: 'social',
    obstacle: '',
  })
  assert.equal(tgReg.status, 200)
  assert.ok(tgReg.body.token)

  const tgReplay = await httpReq('auth', {
    init: validInit,
    accept: true,
    name: 'Тимур',
    zone: 'Asia/Almaty',
    preference: 'social',
    obstacle: '',
  })
  assert.equal(tgReplay.status, 409)

  assert.equal(
    (
      await httpReq('auth', {
        init: validInit.replace('777123', '777124'),
        accept: true,
        name: 'Хакер',
        zone: 'Asia/Almaty',
        preference: 'social',
        obstacle: '',
      })
    ).status,
    401,
  )

  const expiredInit = signInitData({
    auth_date: String(nowSec - 350),
    user: JSON.stringify({ id: 777123, first_name: 'Тимур' }),
  })
  assert.equal(
    (
      await httpReq('auth', {
        init: expiredInit,
        accept: true,
        name: 'Тимур',
        zone: 'Asia/Almaty',
        preference: 'social',
        obstacle: '',
      })
    ).status,
    401,
  )

  // OWASP 3: File upload security
  const spoofImg = await httpReq(
    'upload',
    Buffer.from('\xff\xd8\xff\xe0<html><script>alert(1)</script></html>'),
    a.cookie,
    { 'content-type': 'application/octet-stream', 'x-filename': 'fake.jpg' },
  )
  assert.equal(spoofImg.status, 400)

  const pdfDoc = await PDFDocument.create()
  pdfDoc.addPage()
  pdfDoc.catalog.set(
    PDFName.of('OpenAction'),
    pdfDoc.context.obj({ S: PDFName.of('JavaScript'), JS: PDFString.of('app.alert(1)') }),
  )
  const evilPdfBytes = Buffer.from(await pdfDoc.save())
  const badPdf = await httpReq('upload', evilPdfBytes, a.cookie, {
    'content-type': 'application/octet-stream',
    'x-filename': 'bad.pdf',
  })
  assert.equal(badPdf.status, 400)

  const pngUpload = await httpReq('upload', makeTinyPng(), a.cookie, {
    'content-type': 'application/octet-stream',
    'x-filename': encodeURIComponent('../../etc/evil_proof.png'),
  })
  assert.equal(pngUpload.status, 200)
  const fileMeta = pngUpload.body
  assert.equal(fileMeta.type, 'image/webp')
  assert.ok(!fileMeta.name.includes('..') && !fileMeta.name.includes('/'))

  // Criterion (1): A creates Party & group commitment, B enters via link and immediately sees it
  assert.equal((await httpReq('do', { action: 'party', name: 'ПриёмкаПати' }, a.cookie)).status, 200)
  const gcCreate = await httpReq(
    'do',
    {
      action: 'groupCommitmentCreate',
      title: 'Приёмочный спринт',
      criteria: 'Сдать текстовый отчёт вовремя',
      proofType: 'text',
      category: 'Работа',
      dueAt: Date.now() + 5 * hour,
      zone: 'Asia/Almaty',
      successMode: 'individual',
      activateNow: false,
    },
    a.cookie,
  )
  assert.equal(gcCreate.status, 200)
  const gcId = gcCreate.body.created as string

  const invGc = await httpReq(
    'do',
    { action: 'inviteCreate', kind: 'group_commitment', targetId: gcId, maxUses: 4 },
    a.cookie,
  )
  assert.equal(invGc.status, 200)
  const gcCode = invGc.body.created.code as string
  const bPreview = await httpReq('state?join=' + gcCode, undefined, b.cookie)
  assert.equal(bPreview.body.pending.kind, 'group_commitment')
  assert.equal(bPreview.body.pending.targetId, gcId)
  assert.equal((await httpReq('do', { action: 'inviteAccept', code: gcCode }, b.cookie)).status, 200)

  const bStateAfterGc = (await httpReq('state', undefined, b.cookie)).body
  assert.equal(bStateAfterGc.groupCommitments.length, 1)
  assert.equal(bStateAfterGc.groupCommitments[0].id, gcId)

  // Criterion (3): Partner confirms with comment
  const invPartner = await httpReq(
    'do',
    { action: 'inviteCreate', kind: 'partner', maxUses: 1 },
    a.cookie,
  )
  assert.equal(invPartner.status, 200)
  assert.equal(
    (await httpReq('do', { action: 'inviteAccept', code: invPartner.body.created.code }, c.cookie))
      .status,
    200,
  )

  const pGoalRes = await httpReq(
    'do',
    {
      action: 'activate',
      accept: true,
      assignPartner: true,
      terms: {
        title: 'Фотоотчёт для партнёра',
        result: 'Снимок результата',
        proof: 'photo',
        category: 'Спорт',
        due: Date.now() + 5 * hour,
        shared: true,
        mode: 'social',
        zone: 'Asia/Almaty',
        visibility: 'party',
      },
    },
    a.cookie,
  )
  assert.equal(pGoalRes.status, 200)
  const partnerGoalId = pGoalRes.body.created as string
  let aGoalObj = (await httpReq('state', undefined, a.cookie)).body.mine.find(
    (g: any) => g.id === partnerGoalId,
  )
  assert.equal(
    (
      await httpReq(
        'do',
        {
          action: 'submit',
          id: partnerGoalId,
          version: aGoalObj.version,
          report: { text: 'Фото приложено', links: [], files: [fileMeta.id] },
        },
        a.cookie,
      )
    ).status,
    200,
  )

  const fileResStranger = await httpReq('file/' + fileMeta.id, undefined, stranger.cookie)
  assert.equal(fileResStranger.status, 404)
  const fileResPartner = await httpReq('file/' + fileMeta.id, undefined, c.cookie)
  assert.equal(fileResPartner.status, 200)
  assert.equal(fileResPartner.headers.get('content-security-policy'), "default-src 'none'; sandbox")
  assert.equal(fileResPartner.headers.get('x-content-type-options'), 'nosniff')

  const cReviewGoal = (await httpReq('state', undefined, c.cookie)).body.reviews.find(
    (g: any) => g.id === partnerGoalId,
  )
  const partnerComment = 'Проверено, отличный результат!'
  assert.equal(
    (
      await httpReq(
        'do',
        {
          action: 'review',
          id: partnerGoalId,
          version: cReviewGoal.version,
          decision: 'yes',
          comment: partnerComment,
        },
        c.cookie,
      )
    ).status,
    200,
  )
  const aAfterReview = (await httpReq('state', undefined, a.cookie)).body
  aGoalObj = aAfterReview.mine.find((g: any) => g.id === partnerGoalId)
  assert.equal(aGoalObj.verified, 'partner')
  assert.equal(aGoalObj.verifiedComment, partnerComment)
  assert.ok(aAfterReview.alerts.some((al: any) => al.body.includes(partnerComment)))

  // OWASP 4: IDOR checks
  assert.equal((await httpReq('admin', undefined, stranger.cookie)).status, 403)
  assert.equal((await httpReq('case/' + partnerGoalId, undefined, stranger.cookie)).status, 403)
  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'featureFlag', key: 'ff_weekly_report', enabled: false },
        stranger.cookie,
      )
    ).status,
    403,
  )
  assert.equal(
    (await httpReq('do', { action: 'inviteRevoke', id: invGc.body.created.id }, stranger.cookie)).status,
    404,
  )
  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'cancel', id: partnerGoalId, version: aGoalObj.version },
        stranger.cookie,
      )
    ).status,
    404,
  )

  const chCreate = await httpReq(
    'do',
    { action: 'challengeCreate', templateKey: 'tpl_focus_7' },
    a.cookie,
  )
  assert.equal(chCreate.status, 200)
  const aChallengeId = chCreate.body.created as string
  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'inviteCreate', kind: 'challenge', targetId: aChallengeId },
        stranger.cookie,
      )
    ).status,
    404,
  )
  assert.equal(
    (await httpReq('do', { action: 'challengeJoin', id: aChallengeId }, stranger.cookie)).status,
    403,
  )

  const teamCh = await httpReq(
    'do',
    {
      action: 'challengeCreate',
      title: 'Пати-челлендж',
      kind: 'party_team',
      durationDays: 7,
      targetValue: 50,
      unit: 'км',
    },
    a.cookie,
  )
  const teamChId = teamCh.body.created as string
  assert.equal(
    (await httpReq('do', { action: 'challengeCheckin', id: teamChId, value: 5 }, b.cookie)).status,
    200,
  )

  const aDirectInvForB = await httpReq(
    'do',
    { action: 'inviteCreate', kind: 'friend', maxUses: 1 },
    a.cookie,
  )
  const blockCode = aDirectInvForB.body.created.code as string

  // Criterion (5): Blocking A -> B closes all interaction vectors
  assert.equal((await httpReq('do', { action: 'userBlock', user: b.state.me.id }, a.cookie)).status, 200)

  assert.equal(
    (await httpReq('do', { action: 'friendRequest', user: a.state.me.id }, b.cookie)).status,
    403,
  )
  assert.equal((await httpReq('state?join=' + blockCode, undefined, b.cookie)).body.pending, undefined)
  assert.equal((await httpReq('do', { action: 'inviteAccept', code: blockCode }, b.cookie)).status, 403)
  assert.equal(
    (await httpReq('do', { action: 'partnerRequest', user: a.state.me.id }, b.cookie)).status,
    403,
  )
  assert.equal(
    (await httpReq('do', { action: 'challengeJoin', id: aChallengeId }, b.cookie)).status,
    403,
  )
  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'react', targetType: 'goal', targetId: partnerGoalId, code: 'fire' },
        b.cookie,
      )
    ).status,
    403,
  )
  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'contentReport', targetType: 'goal', targetId: partnerGoalId, reason: 'spam' },
        b.cookie,
      )
    ).status,
    403,
  )
  assert.equal((await httpReq('file/' + fileMeta.id, undefined, b.cookie)).status, 404)

  const aTeamChAfterBlock = (await httpReq('state', undefined, a.cookie)).body.challenges.find(
    (ch: any) => ch.id === teamChId,
  )
  assert.ok(!aTeamChAfterBlock.leaderboard.some((e: any) => e.user.id === b.state.me.id))

  // Criterion (7): Admin metrics, audit logs, reports, experiments & events
  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'react', targetType: 'goal', targetId: partnerGoalId, code: 'star' },
        c.cookie,
      )
    ).status,
    200,
  )
  const cRep = await httpReq(
    'do',
    {
      action: 'contentReport',
      targetType: 'goal',
      targetId: partnerGoalId,
      reason: 'other',
      comment: 'Проверка Админа',
    },
    c.cookie,
  )
  assert.equal(
    (
      await httpReq(
        'do',
        {
          action: 'reportReview',
          id: cRep.body.created.id,
          decision: 'resolved',
          hide: true,
          reason: 'Аудит',
        },
        adm.cookie,
      )
    ).status,
    200,
  )

  const admView = await httpReq('admin', undefined, adm.cookie)
  assert.equal(admView.status, 200)
  for (const key of [
    'Участники',
    'Активировали',
    'K-factor',
    'Доля с партнёром или пати',
    'Open rate отчётов',
    'Жалобы на контент',
    'Скрытый контент',
  ]) {
    assert.ok(key in admView.body.metrics, 'Missing admin metric: ' + key)
  }
  assert.ok(admView.body.logs.length >= 3)
  assert.equal(admView.body.reports.length, 1)
  assert.equal(admView.body.hiddenContent.length, 1)
  assert.ok(admView.body.experiments.length >= 10)

  const ro = new DatabaseSync(join(httpDir, 'ant.sqlite'), { readOnly: true })
  try {
    const names = new Set(
      (ro.prepare('SELECT DISTINCT name FROM events').all() as { name: string }[]).map((r) => r.name),
    )
    for (const ev of [
      'onboarding_completed',
      'contract_activated',
      'contract_completed',
      'invite_created',
      'invite_accepted',
      'challenge_created',
      'challenge_checkin',
      'streak_updated',
      'reaction_added',
      'content_reported',
      'content_hidden',
      'content_report_reviewed',
    ]) {
      assert.ok(names.has(ev), 'Missing funnel event in SQLite: ' + ev)
    }
  } finally {
    ro.close()
  }

  // OWASP 5: Account brute-force lockout (429) & /api/auth rate limit (429)
  let lockoutHit = false
  for (let i = 0; i < 6; i++) {
    const badLogin = await httpReq('auth', { login: stranger.login, password: 'wrong-password-123' })
    if (badLogin.status === 429) {
      lockoutHit = true
      break
    }
    assert.equal(badLogin.status, 401)
  }
  assert.ok(lockoutHit, 'Expected per-account brute-force lockout (429)')

  let rateLimitHit = false
  for (let i = 0; i < 30; i++) {
    const rl = await httpReq('auth', { login: 'rl_probe_' + i, password: 'wrong-password-123' })
    if (rl.status === 429) {
      rateLimitHit = true
      break
    }
  }
  assert.ok(rateLimitHit, 'Expected /api/auth IP rate limit (429)')
})
