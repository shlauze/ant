import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'

const dir = mkdtempSync(join(tmpdir(), 'ant-foundation-'))
const env = {
  ...process.env,
  ANT_DATA: dir,
  ANT_FLAGS: 'all',
  PORT: '0',
  HOST: '127.0.0.1',
  PUBLIC_URL: '',
  BOT_TOKEN: '',
  BOT_NAME: 'ant_test_bot',
}

let server: ReturnType<typeof spawn> | null = null
let url = ''

async function startServer() {
  server = spawn(process.execPath, ['server/main.ts'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
  url = String((await once(server.stdout!, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)!
}

async function stopServer() {
  if (!server || server.exitCode !== null || server.signalCode !== null) return
  const exited = once(server, 'exit')
  server.kill()
  await exited
}

after(async () => {
  await stopServer()
  rmSync(dir, { recursive: true, force: true })
})

async function req(path: string, body?: unknown, cookie = '') {
  const r = await fetch(url + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'x-ant': '1',
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
      cookie,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  return {
    status: r.status,
    body: await r.json().catch(() => null),
    cookie: r.headers.get('set-cookie')?.split(';')[0] || cookie,
  }
}

async function registerUser(login: string, name: string) {
  const r = await req('auth', {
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
  const st = await req('state', undefined, r.cookie)
  assert.equal(st.status, 200)
  return { cookie: r.cookie, state: st.body }
}

test('Приватность, приглашения v2, друзья, блокировка, IDOR-файлы и аналитика работают через API', async () => {
  await startServer()

  const alice = await registerUser('alice_f2', 'Алиса')
  const bob = await registerUser('bob_f2', 'Боб')
  const carol = await registerUser('carol_f2', 'Карина')
  const dave = await registerUser('dave_f2', 'Данияр')

  assert.equal(alice.state.features.ff_privacy_v2, true)
  assert.equal(alice.state.features.ff_friends, true)
  assert.equal(alice.state.features.ff_invitations_v2, true)

  // Alice creates a friend invite (t.me deepLink + webUrl)
  const invRes = await req(
    'do',
    { action: 'inviteCreate', kind: 'friend', maxUses: 2, ttlHours: 48 },
    alice.cookie,
  )
  assert.equal(invRes.status, 200)
  const inv = invRes.body.created
  assert.match(inv.deepLink, /^https:\/\/t\.me\/ant_test_bot\?startapp=inv_/)
  assert.equal(inv.maxUses, 2)

  // Self-invite blocked
  assert.equal((await req('do', { action: 'inviteAccept', code: inv.code }, alice.cookie)).status, 400)

  // Bob opens preview & redeems invite, idempotent second accept doesn't burn 2nd slot
  const preview = await req('state?join=' + inv.code, undefined, bob.cookie)
  assert.equal(preview.body.pending.kind, 'user_friend')
  const acc1 = await req('do', { action: 'inviteAccept', code: inv.code }, bob.cookie)
  assert.equal(acc1.status, 200)
  assert.equal(acc1.body.created.alreadyRedeemed, false)
  const acc1Repeat = await req('do', { action: 'inviteAccept', code: inv.code }, bob.cookie)
  assert.equal(acc1Repeat.status, 200)
  assert.equal(acc1Repeat.body.created.alreadyRedeemed, true)

  // Carol takes 2nd slot; Dave exceeds maxUses
  const acc2 = await req('do', { action: 'inviteAccept', code: inv.code }, carol.cookie)
  assert.equal(acc2.status, 200)
  assert.equal((await req('do', { action: 'inviteAccept', code: inv.code }, dave.cookie)).status, 400)

  // Check friends state
  const aliceAfterInv = (await req('state', undefined, alice.cookie)).body
  assert.equal(aliceAfterInv.friends.accepted.length, 2)

  // Reciprocal friend requests auto-accept (Carol <-> Dave)
  assert.equal(
    (await req('do', { action: 'friendRequest', user: dave.state.me.id }, carol.cookie)).status,
    200,
  )
  const auto = await req('do', { action: 'friendRequest', user: carol.state.me.id }, dave.cookie)
  assert.equal(auto.status, 200)
  assert.equal(auto.body.created, 'accepted')

  // Alice sets hideTitles & hideFailures
  assert.equal(
    (
      await req(
        'do',
        {
          action: 'privacy',
          settings: {
            defaultVisibility: 'party',
            hideFailures: true,
            hideTitles: true,
            showInLeaderboards: true,
            allowFriendRequests: true,
          },
        },
        alice.cookie,
      )
    ).status,
    200,
  )

  // Alice creates a Party and invites Dave
  assert.equal((await req('do', { action: 'party', name: 'Фундамент' }, alice.cookie)).status, 200)
  const alicePartyState = (await req('state', undefined, alice.cookie)).body
  assert.equal(
    (await req('do', { action: 'enter', code: alicePartyState.team.code }, dave.cookie)).status,
    200,
  )

  // Alice activates a shared goal with hidden title + uploads a photo proof
  const goalRes = await req(
    'do',
    {
      action: 'activate',
      accept: true,
      terms: {
        title: 'Секретная цель Алисы',
        result: 'Фотоотчёт',
        category: 'Учёба',
        proof: 'photo',
        mode: 'social',
        due: Date.now() + 7200000,
        zone: 'Asia/Almaty',
        shared: true,
        visibility: 'party',
        hideTitle: true,
      },
    },
    alice.cookie,
  )
  assert.equal(goalRes.status, 200)
  const aliceGoalState = (await req('state', undefined, alice.cookie)).body
  const goal = aliceGoalState.mine.find((g: any) => g.id === goalRes.body.created)

  // Invite preview masks hidden title
  const verifyPreview = (await req('state?join=' + goal.invite, undefined, bob.cookie)).body
  assert.equal(verifyPreview.pending.terms, 'Личное обязательство · Учёба')

  // Party feed masks hidden title for Dave
  const daveState = (await req('state', undefined, dave.cookie)).body
  assert.equal(daveState.team.feed[0].title, 'Личное обязательство · Учёба')

  // Bob accepts verify invite, Alice assigns Bob, uploads file & submits
  assert.equal((await req('do', { action: 'enter', code: goal.invite }, bob.cookie)).status, 200)
  const goalV1 = (await req('state', undefined, alice.cookie)).body.mine.find(
    (g: any) => g.id === goal.id,
  )
  assert.equal(
    (await req('do', { action: 'assign', id: goal.id, version: goalV1.version }, alice.cookie)).status,
    200,
  )
  const up = await fetch(url + '/api/upload', {
    method: 'POST',
    headers: {
      'x-ant': '1',
      'content-type': 'application/octet-stream',
      'x-filename': 'proof.png',
      cookie: alice.cookie,
    },
    body: readFileSync('public/icon-192.png'),
  })
  assert.equal(up.status, 200)
  const fileMeta = await up.json()
  const goalV2 = (await req('state', undefined, alice.cookie)).body.mine.find(
    (g: any) => g.id === goal.id,
  )
  assert.equal(
    (
      await req(
        'do',
        {
          action: 'submit',
          id: goal.id,
          version: goalV2.version,
          report: { text: 'Готово', links: [], files: [fileMeta.id] },
        },
        alice.cookie,
      )
    ).status,
    200,
  )

  // Proof file access: Bob (assigned reviewer) allowed, Carol (non-reviewer) blocked 404 (IDOR guard)
  const bobFileRes = await fetch(url + '/api/file/' + fileMeta.id, { headers: { cookie: bob.cookie } })
  assert.equal(bobFileRes.status, 200)
  await bobFileRes.arrayBuffer()
  const carolFileRes = await fetch(url + '/api/file/' + fileMeta.id, {
    headers: { cookie: carol.cookie },
  })
  assert.equal(carolFileRes.status, 404)

  // Client analytics call
  assert.equal((await req('do', { action: 'analytics', name: 'app_open' }, alice.cookie)).status, 200)

  // Alice blocks Bob -> revokes active peer review via fallback, blocks Bob's file access and new invites
  assert.equal(
    (await req('do', { action: 'userBlock', user: bob.state.me.id }, alice.cookie)).status,
    200,
  )
  const bobFileBlocked = await fetch(url + '/api/file/' + fileMeta.id, {
    headers: { cookie: bob.cookie },
  })
  assert.equal(bobFileBlocked.status, 404)
  const bobBlockedInv = await req('do', { action: 'inviteCreate', kind: 'friend' }, alice.cookie)
  assert.equal(
    (await req('do', { action: 'inviteAccept', code: bobBlockedInv.body.created.code }, bob.cookie))
      .status,
    403,
  )
  // Only blocker can unblock
  assert.equal(
    (await req('do', { action: 'userUnblock', user: alice.state.me.id }, bob.cookie)).status,
    403,
  )
  assert.equal(
    (await req('do', { action: 'userUnblock', user: bob.state.me.id }, alice.cookie)).status,
    200,
  )

  // Verify SQLite events & props recorded
  const ro = new DatabaseSync(join(dir, 'ant.sqlite'), { readOnly: true })
  try {
    const names = new Set(
      (ro.prepare('SELECT DISTINCT name FROM events').all() as { name: string }[]).map((r) => r.name),
    )
    for (const expected of [
      'app_open',
      'invite_created',
      'invite_accepted',
      'friend_added',
      'privacy_changed',
      'user_blocked',
    ]) {
      assert.ok(names.has(expected), 'Missing analytics event ' + expected)
    }
    const invRow = ro.prepare("SELECT props FROM events WHERE name='invite_accepted' LIMIT 1").get() as {
      props: string
    }
    assert.equal(JSON.parse(invRow.props).inviterId, alice.state.me.id)
  } finally {
    ro.close()
  }
})

test('Планировщик задач: дедупликация, экспоненциальный backoff и переход в dead', async () => {
  process.env.ANT_DATA = dir
  const { clearJobHandlers, enqueueJob, getJobByDedupeKey, registerJobHandler, runDueJobs } =
    await import('../server/scheduler.ts')
  clearJobHandlers()

  let calls = 0
  registerJobHandler('test_retry', async () => {
    calls++
    if (calls < 3) throw new Error('temporary error')
  })
  registerJobHandler('test_fail', async () => {
    throw new Error('permanent error')
  })

  const t0 = Date.UTC(2026, 11, 18, 12, 0)
  const j1 = enqueueJob({
    dedupeKey: 'job:1',
    jobType: 'test_retry',
    payload: { n: 1 },
    runAt: t0,
    maxAttempts: 4,
    now: t0,
  })
  const dup = enqueueJob({
    dedupeKey: 'job:1',
    jobType: 'test_retry',
    payload: { n: 1 },
    runAt: t0,
    now: t0,
  })
  assert.equal(j1.inserted, true)
  assert.equal(dup.inserted, false)

  // Attempt 1 fails -> backoff +1000ms
  const r1 = await runDueJobs({ now: t0, baseBackoffMs: 1000 })
  assert.equal(r1.retried, 1)
  assert.equal(getJobByDedupeKey('job:1')?.attempts, 1)
  assert.equal(getJobByDedupeKey('job:1')?.run_at, t0 + 1000)

  // Not due yet at t0 + 500
  assert.equal((await runDueJobs({ now: t0 + 500, baseBackoffMs: 1000 })).claimed, 0)

  // Attempt 2 fails -> backoff +2000ms
  const r2 = await runDueJobs({ now: t0 + 1000, baseBackoffMs: 1000 })
  assert.equal(r2.retried, 1)
  assert.equal(getJobByDedupeKey('job:1')?.run_at, t0 + 3000)

  // Attempt 3 succeeds
  const r3 = await runDueJobs({ now: t0 + 3000, baseBackoffMs: 1000 })
  assert.equal(r3.completed, 1)
  assert.equal(getJobByDedupeKey('job:1')?.status, 'done')

  // Exhaust maxAttempts -> dead
  enqueueJob({ dedupeKey: 'job:dead', jobType: 'test_fail', runAt: t0, maxAttempts: 2, now: t0 })
  await runDueJobs({ now: t0, baseBackoffMs: 100 })
  const rd = await runDueJobs({ now: t0 + 100, baseBackoffMs: 100 })
  assert.equal(rd.dead, 1)
  assert.equal(getJobByDedupeKey('job:dead')?.status, 'dead')
  assert.match(getJobByDedupeKey('job:dead')?.last_error || '', /permanent error/)
  clearJobHandlers()
  const { db } = await import('../server/db.ts')
  db.close()
})
