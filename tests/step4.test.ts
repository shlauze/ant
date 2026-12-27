import {finishWithFriend} from './peer-fixture.ts'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { CHALLENGE_TEMPLATES, STREAK_MILESTONES, day, hour } from '../shared.ts'

const unitDir = mkdtempSync(join(tmpdir(), 'ant-step4-unit-'))
const httpDir = mkdtempSync(join(tmpdir(), 'ant-step4-http-'))
process.env.ANT_DATA = unitDir
process.env.ANT_FLAGS = 'all,!ff_multi_party'

const { empty, db } = await import('../server/db.ts')
type Account = import('../server/db.ts').Account
const { perform, view, tick, adminView } = await import('../server/domain.ts')
const { runMigrations, rollbackMigration } = await import('../server/migrations.ts')
const { recordStreakActivity, getStreakSummary } = await import('../server/streaks.ts')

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
      PUBLIC_URL: '',
      BOT_TOKEN: '',
      BOT_NAME: 'ant_test_bot',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  serverUrl = String((await once(server.stdout!, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)!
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
// 2026-12-20 12:00 UTC+5 (Asia/Almaty) = 07:00 UTC
const baseNow = Date.UTC(2026, 11, 20, 7, 0)

function makeUsers(names: string[], now = baseNow): Account[] {
  return names.map((name) => {
    const id = name + '_' + ++seq
    return {
      id,
      name,
      login: id.toLowerCase(),
      created: now - 5 * day,
      alerts: [],
      zone: 'Asia/Almaty',
      reporting: 'Asia/Almaty',
      quiet: '00:00',
      endQuiet: '00:00',
      reminders: true,
    }
  })
}

async function httpReq(path: string, body?: unknown, cookie = '') {
  const r = await fetch(serverUrl + '/api/' + path, {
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
  return { cookie: r.cookie, state: st.body }
}

test('Миграция v3 (003_challenges_streaks_reactions) создаёт таблицы, откатывается к v2 и накатывается повторно', () => {
  const tmpMigDir = mkdtempSync(join(tmpdir(), 'ant-mig4-'))
  try {
    const migDb = new DatabaseSync(join(tmpMigDir, 'test.sqlite'))
    migDb.exec(`
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, at INTEGER, name TEXT, uid TEXT, target TEXT, mode TEXT, category TEXT, source TEXT);
      CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, space TEXT, uid TEXT, at INTEGER, meta TEXT, digest TEXT, body BLOB, used INTEGER DEFAULT 0);
    `)
    runMigrations(migDb)
    const v3Tables = new Set(
      (
        migDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
      ).map((r) => r.name),
    )
    for (const t of [
      'challenges',
      'challenge_participants',
      'challenge_checkins',
      'user_streaks',
      'reactions',
      'content_reports',
    ]) {
      assert.ok(v3Tables.has(t), 'Expected v3 table ' + t)
    }
    const versions = (
      migDb.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as {
        version: number
      }[]
    ).map((r) => Number(r.version))
    assert.ok([1, 2, 3].every((v) => versions.includes(v)))

    rollbackMigration(migDb, 2)
    const afterRollback = new Set(
      (
        migDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
      ).map((r) => r.name),
    )
    for (const t of [
      'challenges',
      'challenge_participants',
      'challenge_checkins',
      'user_streaks',
      'reactions',
      'content_reports',
    ]) {
      assert.equal(afterRollback.has(t), false, 'Expected v3 table rolled back: ' + t)
    }
    assert.ok(afterRollback.has('parties'))
    assert.ok(afterRollback.has('group_commitments'))
    assert.ok(afterRollback.has('friendships'))

    runMigrations(migDb)
    runMigrations(migDb)
    const afterReapply = new Set(
      (
        migDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
      ).map((r) => r.name),
    )
    assert.ok(afterReapply.has('challenges'))
    assert.ok(afterReapply.has('reactions'))
    assert.ok(afterReapply.has('content_reports'))
    migDb.close()
  } finally {
    rmSync(tmpMigDir, { recursive: true, force: true })
  }
})

test('Streaks v2: переход через полночь, смена часового пояса и анти-фарм <6ч', () => {
  const s = empty()
  const [u1, u2] = makeUsers(['MidnightUser', 'TzUser'])
  s.users = [u1, u2]

  // 1) Midnight rollover in Asia/Almaty (UTC+5):
  // 2026-12-20 23:55 Almaty = 2026-12-20 18:55 UTC
  const beforeMidnight = Date.UTC(2026, 11, 20, 18, 55)
  const r1 = recordStreakActivity(s, u1.id, 'Asia/Almaty', beforeMidnight)
  assert.equal(r1.current, 1)

  // 2026-12-21 00:05 Almaty = 2026-12-20 19:05 UTC (10 minutes later, crosses midnight)
  const afterMidnight = Date.UTC(2026, 11, 20, 19, 5)
  const r2 = recordStreakActivity(s, u1.id, 'Asia/Almaty', afterMidnight)
  assert.equal(r2.current, 2)

  // Duplicate activity on the same local day keeps streak = 2
  const sameDayLater = Date.UTC(2026, 11, 21, 5, 0) // 10:00 Almaty on Dec 21
  const r2Dup = recordStreakActivity(s, u1.id, 'Asia/Almaty', sameDayLater)
  assert.equal(r2Dup.current, 2)

  // Westward TZ switch (Almaty Dec 21 -> America/New_York still Dec 20): high-water day preserved, no double count or reset
  const rWest = recordStreakActivity(s, u1.id, 'America/New_York', Date.UTC(2026, 11, 21, 2, 0))
  assert.equal(rWest.current, 2)
  assert.equal(
    getStreakSummary(u1.id, 'America/New_York', Date.UTC(2026, 11, 21, 2, 0)).overall.current,
    2,
  )

  // 2) Eastward TZ switch anti-farming (<6h blocked even on repeated attempts, >=6h allowed):
  // Europe/London (UTC+0) Dec 20 20:00
  const londonStart = Date.UTC(2026, 11, 20, 20, 0)
  assert.equal(recordStreakActivity(s, u2.id, 'Europe/London', londonStart).current, 1)

  // +2h -> Asia/Almaty (UTC+5): local time is Dec 21 03:00 (diff = 1, gap = 2h < 6h) -> guarded!
  const plus2h = londonStart + 2 * hour
  assert.equal(recordStreakActivity(s, u2.id, 'Asia/Almaty', plus2h).current, 1)

  // +2h01m -> repeat attempt in Asia/Almaty MUST STILL be guarded (last_zone/last_activity_at preserved)
  const plus2h01m = plus2h + 60_000
  assert.equal(recordStreakActivity(s, u2.id, 'Asia/Almaty', plus2h01m).current, 1)

  // +6h30m -> Dec 21 07:30 Almaty (>=6h since londonStart) -> advances to 2
  const plus6h30m = londonStart + 6.5 * hour
  assert.equal(recordStreakActivity(s, u2.id, 'Asia/Almaty', plus6h30m).current, 2)
})

test('Streaks v2: пропущенный день, заморозка 1 раз в неделю, вехи 3/7 и связь с целями (self/friend)', () => {
  assert.deepEqual([...STREAK_MILESTONES], [3, 7, 14, 30, 100])
  const s = empty()
  const [alice, bob, charlie] = makeUsers(['StreakA', 'StreakB', 'StreakC'])
  s.users = [alice, bob, charlie]

  // 1) Missed day without freeze -> visible current becomes 0, best preserved, checkin resets to 1
  const d0 = Date.UTC(2026, 11, 20, 7, 0) // Dec 20 12:00 Almaty (Sunday, ISO week 2026-12-14)
  recordStreakActivity(s, charlie.id, 'Asia/Almaty', d0)
  recordStreakActivity(s, charlie.id, 'Asia/Almaty', d0 + day) // Dec 21 (current=2, best=2)
  const missedCheck = getStreakSummary(charlie.id, 'Asia/Almaty', d0 + 3 * day) // Dec 23 (diff=2)
  assert.equal(missedCheck.overall.current, 0)
  assert.equal(missedCheck.overall.best, 2)
  assert.equal(missedCheck.overall.canRescueYesterday, true)
  const afterReset = recordStreakActivity(s, charlie.id, 'Asia/Almaty', d0 + 3 * day)
  assert.equal(afterReset.current, 1)
  assert.equal(afterReset.best, 2)

  // 2) Weekly freeze rescues yesterday (diff === 2) and is limited to 1 per ISO week
  recordStreakActivity(s, alice.id, 'Asia/Almaty', d0) // Dec 20
  recordStreakActivity(s, alice.id, 'Asia/Almaty', d0 + day) // Dec 21 (current=2)
  // Dec 23 (Wednesday of week 2026-12-21): rescue Dec 22 via streakFreeze action
  const dec23 = d0 + 3 * day
  perform(s, alice, 'test', { action: 'streakFreeze' }, dec23)
  let aliceView = view(s, alice, undefined, dec23)
  assert.equal(aliceView.streaks?.overall.current, 2)
  assert.equal(aliceView.streaks?.overall.canRescueYesterday, false)
  assert.equal(aliceView.streaks?.overall.weeklyFreezeAvailable, false)

  // Cannot use a second freeze in the same ISO week (Dec 24)
  assert.throws(() => perform(s, alice, 'test', { action: 'streakFreeze' }, dec23 + day), {
    statusCode: 400,
  })

  // Self-verified goal on Dec 23 -> reaches milestone 3!
  const goalRes = perform(
    s,
    alice,
    'test',
    {
      action: 'activate',
      accept: true,
      terms: {
        title: 'Ежедневный шаг',
        result: 'Выполнено',
        proof: 'text',
        category: 'Спорт',
        due: dec23 + 2 * hour,
        shared: false,
        mode: 'free',
        zone: alice.zone,
      },
    },
    dec23 + 1000,
  ) as string
  const gSelf = s.goals.find((g) => g.id === goalRes)!
  finishWithFriend(perform,s,alice,gSelf.id,dec23 + 2000)

  aliceView = view(s, alice, undefined, dec23 + 2000)
  assert.equal(aliceView.streaks?.overall.current, 3)
  assert.equal(aliceView.streaks?.overall.pendingMilestone, 3)

  // Acknowledge milestone 3
  perform(s, alice, 'test', { action: 'streakAckMilestone', milestone: 3 }, dec23 + 3000)
  aliceView = view(s, alice, undefined, dec23 + 3000)
  assert.equal(aliceView.streaks?.overall.pendingMilestone, undefined)
  assert.deepEqual(aliceView.streaks?.overall.celebratedMilestones, [3])

  // Continue days Dec 24, 25, 26 -> current = 6
  for (let offset = 4; offset <= 6; offset++) {
    recordStreakActivity(s, alice.id, 'Asia/Almaty', d0 + offset * day)
  }
  // Dec 27 (Sunday): submit peer-verified goal on Dec 27, Bob approves on Dec 28 ->
  // must credit Dec 27 via g.acceptedAt (not Dec 28), hitting milestone 7!
  const dec27 = d0 + 7 * day
  const peerGoalId = perform(
    s,
    alice,
    'test',
    {
      action: 'activate',
      accept: true,
      terms: {
        title: 'Отчёт другу',
        result: 'Текст отчёта',
        proof: 'text',
        category: 'Работа',
        due: dec27 + 2 * day,
        shared: false,
        mode: 'social',
        zone: alice.zone,
      },
    },
    dec27,
  ) as string
  const gp = s.goals.find((g) => g.id === peerGoalId)!
  gp.friend = bob.id
  delete gp.invite

  // Submit alone must NOT advance streak (still 6 before confirmation)
  perform(
    s,
    alice,
    'test',
    {
      action: 'submit',
      id: gp.id,
      version: gp.version,
      report: { text: 'Готово', links: [], files: [] },
    },
    dec27 + hour,
  )
  assert.equal(getStreakSummary(alice.id, 'Asia/Almaty', dec27 + hour).overall.current, 6)

  // Bob approves on Dec 28 (new ISO week 2026-12-28!) -> g.acceptedAt = dec27 + hour -> credits Dec 27 (streak = 7, milestone 7)
  const dec28 = dec27 + day
  perform(s, bob, 'test', { action: 'review', id: gp.id, version: gp.version, decision: 'yes' }, dec28)
  const aliceAfterConfirm = view(s, alice, undefined, dec28)
  assert.equal(aliceAfterConfirm.streaks?.overall.current, 7)
  assert.equal(aliceAfterConfirm.streaks?.overall.pendingMilestone, 7)
  assert.equal(aliceAfterConfirm.streaks?.overall.weeklyFreezeAvailable, true)

  // New ISO week (Dec 28): today's freeze succeeds when active yesterday (diff === 1)
  perform(s, alice, 'test', { action: 'streakFreeze' }, dec28 + 1000)
  const aliceFrozenToday = view(s, alice, undefined, dec28 + 2000)
  assert.equal(aliceFrozenToday.streaks?.overall.frozenToday, true)
  assert.equal(aliceFrozenToday.streaks?.overall.weeklyFreezeAvailable, false)
  assert.equal(aliceFrozenToday.streaks?.overall.current, 7)
})

test('Challenges: 7/14/21/30, шаблоны, ежедневный/накопительный, заморозки и приватный лидерборд в пати', () => {
  assert.ok(CHALLENGE_TEMPLATES.length >= 6)
  const s = empty()
  const [alice, bob, carol, dave] = makeUsers(['ChA', 'ChB', 'ChC', 'ChD'])
  s.users = [alice, bob, carol, dave]

  // Invalid duration (e.g. 10 days) rejected; valid durations 7/14/21/30 work
  assert.throws(
    () =>
      perform(
        s,
        alice,
        'test',
        { action: 'challengeCreate', title: 'Неверно', kind: 'daily_checkin', durationDays: 10 },
        baseNow,
      ),
    (err: unknown) => err instanceof Error && err.name === 'ZodError',
  )

  // 1) Daily challenge (7 days from template) + duplicate checkin check + freeze limit + 2+ missed day reset
  const dailyId = perform(
    s,
    alice,
    'test',
    { action: 'challengeCreate', templateKey: 'tpl_focus_7', maxFreezes: 1 },
    baseNow,
  ) as string
  perform(s, alice, 'test', { action: 'challengeCheckin', id: dailyId }, baseNow + 1000)
  assert.throws(
    () => perform(s, alice, 'test', { action: 'challengeCheckin', id: dailyId }, baseNow + 2000),
    { statusCode: 400 },
  )

  // Skip Day 2, rescue Day 2 on Day 3 -> challenge streak preserved and advances to 2
  const day3 = baseNow + 2 * day
  perform(s, alice, 'test', { action: 'challengeFreeze', id: dailyId, day: 'yesterday' }, day3)
  perform(s, alice, 'test', { action: 'challengeCheckin', id: dailyId }, day3 + 1000)
  const dailyView = view(s, alice, undefined, day3 + 2000).challenges!.find((c) => c.id === dailyId)!
  assert.equal(dailyView.myFreezesUsed, 1)
  assert.equal(dailyView.myStreak, 2)

  // 2nd freeze exhausted
  assert.throws(
    () =>
      perform(s, alice, 'test', { action: 'challengeFreeze', id: dailyId, day: 'today' }, day3 + day),
    { statusCode: 400 },
  )

  // Test 2+ missed days do NOT preserve challenge streak when freezing
  const strictStreakTestId = perform(
    s,
    bob,
    'test',
    {
      action: 'challengeCreate',
      title: 'Проверка разрыва',
      kind: 'daily_checkin',
      durationDays: 7,
      maxFreezes: 2,
    },
    baseNow,
  ) as string
  perform(s, bob, 'test', { action: 'challengeCheckin', id: strictStreakTestId }, baseNow + 1000)
  // Skip Day 2 & Day 3; freeze Day 4 -> gap from Day 1 to Day 3 > 1 -> resets streak to 0
  const day4 = baseNow + 3 * day
  perform(s, bob, 'test', { action: 'challengeFreeze', id: strictStreakTestId, day: 'yesterday' }, day4)
  assert.equal(
    view(s, bob, undefined, day4).challenges!.find((c) => c.id === strictStreakTestId)!.myStreak,
    0,
  )

  // 2) Cumulative challenge (14 days, 50 km): multiple entries on same day sum up cleanly
  const cumId = perform(
    s,
    carol,
    'test',
    { action: 'challengeCreate', templateKey: 'tpl_walk_14' },
    baseNow,
  ) as string
  perform(s, carol, 'test', { action: 'challengeCheckin', id: cumId, value: 20 }, baseNow + 1000)
  perform(s, carol, 'test', { action: 'challengeCheckin', id: cumId, value: 30 }, baseNow + 2000)
  const cumView = view(s, carol, undefined, baseNow + 3000).challenges!.find((c) => c.id === cumId)!
  assert.equal(cumView.myTotalValue, 50)
  assert.equal(cumView.myProgressPct, 100)
  assert.equal(cumView.status, 'completed')

  // Tick expiration for an expired 30-day challenge after end_day_key
  const expId = perform(
    s,
    carol,
    'test',
    { action: 'challengeCreate', templateKey: 'tpl_lang_30' },
    baseNow,
  ) as string
  tick(s, baseNow + 31 * day)
  assert.equal(
    view(s, carol, undefined, baseNow + 31 * day).challenges!.find((c) => c.id === expId)!.status,
    'expired',
  )

  // 3) Party team challenge + privacy-aware leaderboard + blocking + real streak per teammate
  perform(s, alice, 'test', { action: 'party', name: 'Бегуны' }, baseNow)
  const partyCode = view(s, alice, undefined, baseNow + 500).team?.code
  assert.ok(partyCode, 'Party owner should see the active invitation')
  for (const m of [bob, carol, dave]) {
    perform(s, m, 'test', { action: 'enter', code: partyCode }, baseNow + 500)
  }

  // Bob opts out of leaderboards
  perform(
    s,
    bob,
    'test',
    { action: 'privacy', settings: { ...view(s, bob).privacy!, showInLeaderboards: false } },
    baseNow + 600,
  )

  const teamChId = perform(
    s,
    alice,
    'test',
    {
      action: 'challengeCreate',
      title: 'Командный забег',
      kind: 'party_team',
      durationDays: 21,
      targetValue: 100,
      unit: 'км',
    },
    baseNow + 1000,
  ) as string

  // Carol logs on Day 1 & Day 2 (streak=2), misses Day 3, logs on Day 4 -> completedDays=3, streak=1
  perform(s, carol, 'test', { action: 'challengeCheckin', id: teamChId, value: 10 }, baseNow + 2000)
  perform(
    s,
    carol,
    'test',
    { action: 'challengeCheckin', id: teamChId, value: 10 },
    baseNow + day + 2000,
  )
  perform(
    s,
    carol,
    'test',
    { action: 'challengeCheckin', id: teamChId, value: 15 },
    baseNow + 3 * day + 2000,
  )
  perform(
    s,
    bob,
    'test',
    { action: 'challengeCheckin', id: teamChId, value: 25 },
    baseNow + 3 * day + 2500,
  )

  // Alice blocks Dave after challenge creation -> Dave disappears from Alice's leaderboard
  perform(s, alice, 'test', { action: 'userBlock', user: dave.id }, baseNow + 3 * day + 3000)

  const checkAt = baseNow + 3 * day + 4000
  const aliceTeamCh = view(s, alice, undefined, checkAt).challenges!.find((c) => c.id === teamChId)!
  const bobTeamCh = view(s, bob, undefined, checkAt).challenges!.find((c) => c.id === teamChId)!

  assert.equal(aliceTeamCh.teamTotalValue, 60)
  assert.equal(aliceTeamCh.teamProgressPct, 60)
  const aliceLbIds = aliceTeamCh.leaderboard.map((e) => e.user.id)
  assert.ok(!aliceLbIds.includes(bob.id), 'Bob with showInLeaderboards=false must be hidden from Alice')
  assert.ok(!aliceLbIds.includes(dave.id), 'Blocked Dave must be hidden from Alice')

  // Carol's leaderboard streak reflects current streak (1), not completedDays (3)
  const carolEntryForAlice = aliceTeamCh.leaderboard.find((e) => e.user.id === carol.id)!
  assert.equal(carolEntryForAlice.completedDays, 3)
  assert.equal(carolEntryForAlice.streak, 1)

  // Bob sees his own row flagged as hiddenFromOthers
  const bobSelfEntry = bobTeamCh.leaderboard.find((e) => e.user.id === bob.id)!
  assert.equal(bobSelfEntry.isSelf, true)
  assert.equal(bobSelfEntry.hiddenFromOthers, true)
})

test('HTTP E2E: Reactions, агрегированные уведомления, жалобы, блокировка, Admin и deep link челленджа', async () => {
  await startServer()
  const alice = await registerHttpUser('s4_alice', 'Алиса')
  const bob = await registerHttpUser('s4_bob', 'Боб')
  const carol = await registerHttpUser('s4_carol', 'Карина')
  const dave = await registerHttpUser('s4_dave', 'Данияр')

  assert.equal(alice.state.features.ff_challenges, true)
  assert.equal(alice.state.features.ff_streaks_v2, true)
  assert.equal(alice.state.features.ff_reactions, true)

  // Alice creates Party + shares a goal to party feed
  assert.equal((await httpReq('do', { action: 'party', name: 'Поддержка' }, alice.cookie)).status, 200)
  const aliceParty = (await httpReq('state', undefined, alice.cookie)).body.team
  for (const u of [bob, carol, dave]) {
    assert.equal((await httpReq('do', { action: 'enter', code: aliceParty.code }, u.cookie)).status, 200)
  }

  const gCreate = await httpReq(
    'do',
    {
      action: 'activate',
      accept: true,
      terms: {
        title: 'Публичная привычка в пати',
        result: 'Отчёт за день',
        proof: 'text',
        category: 'Личное',
        due: Date.now() + 4 * hour,
        shared: true,
        mode: 'free',
        zone: 'Asia/Almaty',
        visibility: 'party',
      },
    },
    alice.cookie,
  )
  assert.equal(gCreate.status, 200)
  const goalId = gCreate.body.created as string

  // 1) One reaction per user per object: add, replace, toggle off
  let reactRes = await httpReq(
    'do',
    { action: 'react', targetType: 'goal', targetId: goalId, code: 'fire' },
    bob.cookie,
  )
  assert.equal(reactRes.status, 200)
  assert.equal(reactRes.body.created.total, 1)
  assert.equal(reactRes.body.created.mine, 'fire')

  reactRes = await httpReq(
    'do',
    { action: 'react', targetType: 'goal', targetId: goalId, code: 'clap' },
    bob.cookie,
  )
  assert.equal(reactRes.status, 200)
  assert.equal(reactRes.body.created.total, 1)
  assert.equal(reactRes.body.created.mine, 'clap')

  reactRes = await httpReq(
    'do',
    { action: 'react', targetType: 'goal', targetId: goalId, code: 'clap' },
    bob.cookie,
  )
  assert.equal(reactRes.status, 200)
  assert.equal(reactRes.body.created.total, 0)
  assert.equal(reactRes.body.created.mine, undefined)

  // 2) Three teammates react -> Alice gets 1 coalesced unread notification ("и ещё 2 поддержали")
  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'react', targetType: 'goal', targetId: goalId, code: 'fire' },
        bob.cookie,
      )
    ).status,
    200,
  )
  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'react', targetType: 'goal', targetId: goalId, code: 'clap' },
        carol.cookie,
      )
    ).status,
    200,
  )
  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'react', targetType: 'goal', targetId: goalId, code: 'target' },
        dave.cookie,
      )
    ).status,
    200,
  )

  const aliceState = (await httpReq('state', undefined, alice.cookie)).body
  const reactionAlerts = aliceState.alerts.filter(
    (a: any) => !a.read && a.groupKey === 'react:goal:' + goalId,
  )
  assert.equal(reactionAlerts.length, 1)
  assert.match(reactionAlerts[0].body, /и ещё 2 поддержали/)

  // 3) Content reporting hides target immediately from reporter only; self-report rejected
  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'contentReport', targetType: 'goal', targetId: goalId, reason: 'spam' },
        alice.cookie,
      )
    ).status,
    400,
  )
  assert.equal(
    (
      await httpReq(
        'do',
        {
          action: 'contentReport',
          targetType: 'goal',
          targetId: goalId,
          reason: 'inappropriate',
          comment: 'Проверить содержание',
        },
        bob.cookie,
      )
    ).status,
    200,
  )
  const bobAfterReport = (await httpReq('state', undefined, bob.cookie)).body
  assert.ok(bobAfterReport.reportedTargets.includes('goal:' + goalId))
  assert.ok(!bobAfterReport.team.feed.some((p: any) => p.id === goalId))

  const carolState = (await httpReq('state', undefined, carol.cookie)).body
  assert.ok(carolState.team.feed.some((p: any) => p.id === goalId))

  // 4) Challenge contextual deep link: creator invites via t.me deep link
  const chCreate = await httpReq(
    'do',
    { action: 'challengeCreate', templateKey: 'tpl_focus_7' },
    alice.cookie,
  )
  assert.equal(chCreate.status, 200)
  const challengeId = chCreate.body.created as string

  const invRes = await httpReq(
    'do',
    { action: 'inviteCreate', kind: 'challenge', targetId: challengeId, maxUses: 5 },
    alice.cookie,
  )
  assert.equal(invRes.status, 200)
  assert.match(invRes.body.created.deepLink, /^https:\/\/t\.me\/ant_test_bot\?startapp=inv_/)
  const chCode = invRes.body.created.code as string

  const carolPreview = await httpReq('state?join=' + chCode, undefined, carol.cookie)
  assert.equal(carolPreview.body.pending.kind, 'challenge')
  assert.equal(carolPreview.body.pending.targetId, challengeId)

  const acceptRes = await httpReq('do', { action: 'inviteAccept', code: chCode }, carol.cookie)
  assert.equal(acceptRes.status, 200)
  const carolAfterJoin = (await httpReq('state', undefined, carol.cookie)).body
  assert.ok(carolAfterJoin.challenges.some((c: any) => c.id === challengeId && c.joined))

  // 5) Alice blocks Dave -> Dave gets 403 on react & challengeJoin
  assert.equal(
    (await httpReq('do', { action: 'userBlock', user: dave.state.me.id }, alice.cookie)).status,
    200,
  )
  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'react', targetType: 'goal', targetId: goalId, code: 'star' },
        dave.cookie,
      )
    ).status,
    403,
  )
  assert.equal(
    (await httpReq('do', { action: 'challengeJoin', id: challengeId }, dave.cookie)).status,
    403,
  )

  // Verify SQLite open content reports count & events
  const ro = new DatabaseSync(join(httpDir, 'ant.sqlite'), { readOnly: true })
  try {
    const openReports = ro
      .prepare("SELECT COUNT(*) AS n FROM content_reports WHERE status='open'")
      .get() as {
      n: number
    }
    assert.equal(Number(openReports.n), 1)
    const reactEvents = ro
      .prepare("SELECT COUNT(*) AS n FROM events WHERE name='reaction_added'")
      .get() as {
      n: number
    }
    assert.ok(Number(reactEvents.n) >= 5)
  } finally {
    ro.close()
  }

  // Verify adminView reports count directly as well
  const admStore = empty()
  const admUsers = makeUsers(['AdminU', 'UserX', 'UserY'])
  admUsers[0].admin = true
  admStore.users = admUsers
  assert.equal(typeof adminView(admStore, admUsers[0]).metrics['Жалобы на контент'], 'number')
})
