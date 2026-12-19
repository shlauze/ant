import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { day, hour, nextWallEpoch } from '../shared.ts'

const unitDir = mkdtempSync(join(tmpdir(), 'ant-step5-unit-'))
const httpDir = mkdtempSync(join(tmpdir(), 'ant-step5-http-'))
process.env.ANT_DATA = unitDir
process.env.ANT_FLAGS = 'all,!ff_multi_party'

const { empty, db } = await import('../server/db.ts')
type Account = import('../server/db.ts').Account
const { perform, view, tick, adminView, notify } = await import('../server/domain.ts')
const { runMigrations, rollbackMigration } = await import('../server/migrations.ts')
const { evaluateFeatureFlag, isFeatureEnabled, setFeatureFlag, setUserFeatureOverride } =
  await import('../server/flags.ts')
const {
  generateWeeklyReportForUser,
  isSundayEveningLocal,
  resolveWeeklyAdvice,
  StubLlmAdviceGenerator,
} = await import('../server/weekly-report.ts')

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
// Monday 2026-12-14 12:00 Asia/Almaty (UTC+5) = 07:00 UTC
const monNow = Date.UTC(2026, 11, 14, 7, 0)

function makeUsers(names: string[], now = monNow): Account[] {
  return names.map((name) => {
    const id = name + '_' + ++seq
    return {
      id,
      name,
      login: id.toLowerCase(),
      created: now - 14 * day,
      alerts: [],
      zone: 'Asia/Almaty',
      reporting: 'Asia/Almaty',
      quiet: '22:00',
      endQuiet: '08:00',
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

test('Миграция v4 (004_weekly_notifications_moderation_ab) создаёт таблицы, откатывается к v3 и накатывается повторно', () => {
  const tmpMigDir = mkdtempSync(join(tmpdir(), 'ant-mig5-'))
  try {
    const migDb = new DatabaseSync(join(tmpMigDir, 'test.sqlite'))
    migDb.exec(`
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, at INTEGER, name TEXT, uid TEXT, target TEXT, mode TEXT, category TEXT, source TEXT);
      CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, space TEXT, uid TEXT, at INTEGER, meta TEXT, digest TEXT, body BLOB, used INTEGER DEFAULT 0);
    `)
    runMigrations(migDb)

    const v4Tables = new Set(
      (
        migDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
      ).map((r) => r.name),
    )
    for (const t of [
      'weekly_reports',
      'user_notification_prefs',
      'hidden_content',
      'experiment_exposures',
    ]) {
      assert.ok(v4Tables.has(t), 'Expected v4 table ' + t)
    }

    const reportCols = new Set(
      (migDb.prepare('PRAGMA table_info(content_reports)').all() as { name: string }[]).map(
        (r) => r.name,
      ),
    )
    assert.ok(reportCols.has('reviewed_by'))
    assert.ok(reportCols.has('resolution_note'))

    const versions = (
      migDb.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as {
        version: number
      }[]
    ).map((r) => Number(r.version))
    assert.ok([1, 2, 3, 4].every((v) => versions.includes(v)))

    rollbackMigration(migDb, 3)
    const afterRollback = new Set(
      (
        migDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
      ).map((r) => r.name),
    )
    for (const t of [
      'weekly_reports',
      'user_notification_prefs',
      'hidden_content',
      'experiment_exposures',
    ]) {
      assert.equal(afterRollback.has(t), false, 'Expected v4 table rolled back: ' + t)
    }
    assert.ok(afterRollback.has('challenges'))
    assert.ok(afterRollback.has('content_reports'))

    runMigrations(migDb)
    runMigrations(migDb)
    const afterReapply = new Set(
      (
        migDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
      ).map((r) => r.name),
    )
    assert.ok(afterReapply.has('weekly_reports'))
    assert.ok(afterReapply.has('hidden_content'))
    assert.ok(afterReapply.has('experiment_exposures'))
    migDb.close()
  } finally {
    rmSync(tmpMigDir, { recursive: true, force: true })
  }
})

test('Weekly Report: воскресенье вечером по TZ, точные метрики, rule-based + LLM stub/fallback и честная нехватка данных', async () => {
  const s = empty()
  const [alice, lowDataUser] = makeUsers(['WeeklyAlice', 'WeeklyLow'])
  s.users = [alice, lowDataUser]

  const sun1759 = Date.UTC(2026, 11, 20, 12, 59)
  const sun1800 = Date.UTC(2026, 11, 20, 13, 0)
  assert.equal(isSundayEveningLocal(sun1759, 'Asia/Almaty'), false)
  assert.equal(isSundayEveningLocal(sun1800, 'Asia/Almaty'), true)

  // Previous week (2026-12-07..13): 1 confirmed, 1 failed => 50%
  s.goals.push(
    {
      id: 'pw_ok',
      owner: alice.id,
      title: 'Прошлая выполнено',
      result: 'Ок',
      proof: 'text',
      mode: 'free',
      category: 'Работа',
      due: monNow - 4 * day,
      original: monNow - 4 * day,
      zone: 'Asia/Almaty',
      shared: false,
      status: 'confirmed',
      version: 1,
      submissions: [],
      audit: [],
      created: monNow - 5 * day,
      changed: monNow - 4 * day,
      acceptedAt: monNow - 4 * day,
      policy: 'v1',
    },
    {
      id: 'pw_fail',
      owner: alice.id,
      title: 'Прошлая провал',
      result: 'Ок',
      proof: 'text',
      mode: 'free',
      category: 'Работа',
      due: monNow - 3 * day,
      original: monNow - 3 * day,
      zone: 'Asia/Almaty',
      shared: false,
      status: 'failed',
      outcome: 'missed',
      failedAt: monNow - 3 * day,
      version: 1,
      submissions: [],
      audit: [],
      created: monNow - 4 * day,
      changed: monNow - 3 * day,
      policy: 'v1',
    },
  )

  // Current week (2026-12-14..20): 2 confirmed (1 solo Mon Dec 14, 1 party/group Wed Dec 16),
  // 1 failed (missed_deadline Thu Dec 17), 1 cancelled (must NOT count as failed!)
  const wedDec16 = monNow + 2 * day
  const thuDec17 = monNow + 3 * day
  s.goals.push(
    {
      id: 'cw_ok1',
      owner: alice.id,
      title: 'Соло задача',
      result: 'Готово',
      proof: 'text',
      mode: 'free',
      category: 'Работа',
      due: monNow + 6 * hour,
      original: monNow + 6 * hour,
      zone: 'Asia/Almaty',
      shared: false,
      status: 'confirmed',
      version: 1,
      submissions: [],
      audit: [],
      created: monNow,
      changed: monNow + hour,
      acceptedAt: monNow + hour,
      policy: 'v1',
    },
    {
      id: 'cw_ok_grp',
      owner: alice.id,
      title: 'Групповая задача',
      result: 'Готово',
      proof: 'text',
      mode: 'free',
      category: 'Спорт',
      due: wedDec16 + 6 * hour,
      original: wedDec16 + 6 * hour,
      zone: 'Asia/Almaty',
      shared: true,
      scope: 'party',
      groupCommitmentId: 'gc_demo',
      status: 'confirmed',
      version: 1,
      submissions: [],
      audit: [],
      created: wedDec16,
      changed: wedDec16 + hour,
      acceptedAt: wedDec16 + hour,
      policy: 'v1',
    },
    {
      id: 'cw_fail',
      owner: alice.id,
      title: 'Не в срок',
      result: 'Готово',
      proof: 'text',
      mode: 'free',
      category: 'Учёба',
      due: thuDec17 + 2 * hour,
      original: thuDec17 + 2 * hour,
      zone: 'Asia/Almaty',
      shared: false,
      status: 'failed',
      outcome: 'missed',
      failedAt: thuDec17 + 3 * hour,
      version: 1,
      submissions: [],
      audit: [],
      created: thuDec17,
      changed: thuDec17 + 3 * hour,
      policy: 'v1',
    },
    {
      id: 'cw_cancel',
      owner: alice.id,
      title: 'Отменённая',
      result: 'Ок',
      proof: 'text',
      mode: 'free',
      category: 'Личное',
      due: thuDec17 + 5 * hour,
      original: thuDec17 + 5 * hour,
      zone: 'Asia/Almaty',
      shared: false,
      status: 'cancelled',
      failedAt: thuDec17 + 4 * hour,
      version: 1,
      submissions: [],
      audit: [],
      created: thuDec17,
      changed: thuDec17 + 4 * hour,
      policy: 'v1',
    },
  )

  const chId = perform(
    s,
    alice,
    'test',
    { action: 'challengeCreate', templateKey: 'tpl_focus_7' },
    wedDec16,
  ) as string
  perform(s, alice, 'test', { action: 'challengeCheckin', id: chId }, wedDec16 + 1000)

  // 17:59 Sunday -> no persisted report yet (preview only)
  assert.equal(tick(s, sun1759), false)
  assert.equal(view(s, alice, undefined, sun1759).weeklyReport?.isPreview, true)

  // 18:00 Sunday -> persists weekly report + notifies user; repeated tick is idempotent
  const alertsBefore = alice.alerts.length
  assert.equal(tick(s, sun1800), true)
  assert.equal(tick(s, sun1800 + 60_000), false)
  assert.equal(alice.alerts.length, alertsBefore + 1)
  assert.equal(alice.alerts[0].category, 'reports')

  const rep = view(s, alice, undefined, sun1800 + 1000).weeklyReport!
  assert.equal(rep.isPreview, undefined)
  assert.equal(rep.weekKey, '2026-12-14')
  assert.equal(rep.stats.created, 4)
  assert.equal(rep.stats.completed, 2)
  assert.equal(rep.stats.failed, 1) // cw_cancel excluded
  assert.equal(rep.stats.completionRate, 67)
  assert.equal(rep.stats.prevCompletionRate, 50)
  assert.equal(rep.stats.deltaPct, 17)
  assert.equal(rep.stats.bestDay?.dayKey, '2026-12-16')
  assert.equal(rep.stats.topFailureReason, 'missed_deadline')
  assert.equal(rep.stats.partyContribution.groupCompleted, 1)
  assert.equal(rep.stats.partyContribution.challengeCheckins, 1)
  assert.equal(rep.insufficientData, false)
  assert.ok(rep.recommendations.length >= 1 && rep.recommendations.length <= 2)

  // Insufficient data user receives honest cautious tip without invented patterns
  const lowRep = view(s, lowDataUser, undefined, sun1800 + 1000).weeklyReport!
  assert.equal(lowRep.insufficientData, true)
  assert.match(lowRep.recommendations[0], /Данных за неделю пока недостаточно/)

  // LLM generator interface + stub fallback + error/timeout fallback + valid custom provider
  const stubRes = await resolveWeeklyAdvice(rep.stats, {
    useLlm: true,
    generator: StubLlmAdviceGenerator,
  })
  assert.equal(stubRes.source, 'llm_fallback')
  assert.ok(stubRes.recommendations.length >= 1)

  const errRes = await resolveWeeklyAdvice(rep.stats, {
    useLlm: true,
    generator: {
      async generate() {
        throw new Error('network down')
      },
    },
  })
  assert.equal(errRes.source, 'llm_fallback')

  const timeoutRes = await resolveWeeklyAdvice(rep.stats, {
    useLlm: true,
    timeoutMs: 100,
    generator: {
      async generate() {
        await new Promise((r) => setTimeout(r, 250))
        return ['Не успеет']
      },
    },
  })
  assert.equal(timeoutRes.source, 'llm_fallback')

  const okLlm = await resolveWeeklyAdvice(rep.stats, {
    useLlm: true,
    generator: {
      async generate() {
        return ['Переносите сложные задачи на утро среды.']
      },
    },
  })
  assert.equal(okLlm.source, 'llm')
  assert.deepEqual(okLlm.recommendations, ['Переносите сложные задачи на утро среды.'])

  // Open tracking & Admin Open Rate
  perform(s, alice, 'test', { action: 'weeklyReportOpen', weekKey: rep.weekKey }, sun1800 + 5000)
  const adminU = makeUsers(['AdminWR'])[0]
  adminU.admin = true
  const av = adminView(s, adminU)
  assert.match(String(av.metrics['Open rate отчётов']), /1 \/ 2 · 50%/)

  // Verify generateWeeklyReportForUser async idempotency
  const dupGen = await generateWeeklyReportForUser(s, alice, rep.weekKey, sun1800 + 6000)
  assert.equal(dupGen.created, false)
})

test('Notifications v2: отписка по 4 типам, обязательные системные в приложении, тихие часы и флаг OFF', () => {
  const s = empty()
  const [alice, bob, carol] = makeUsers(['NotifA', 'NotifB', 'NotifC'])
  alice.tg = '111111'
  alice.bot = true
  s.users = [alice, bob, carol]

  perform(
    s,
    alice,
    'test',
    {
      action: 'notificationPrefs',
      prefs: { reminders: false, reactions: false, reports: false, party_activity: false },
    },
    monNow,
  )

  const beforeAlerts = alice.alerts.length
  const beforeJobs = s.jobs.length

  notify(
    s,
    alice.id,
    'Напоминание · Тест',
    undefined,
    true,
    monNow + 1000,
    undefined,
    undefined,
    'reminders',
    'standard',
  )
  notify(
    s,
    alice.id,
    'Боб · 🔥',
    undefined,
    false,
    monNow + 2000,
    bob.id,
    'react:goal:1',
    'reactions',
    'standard',
  )
  notify(
    s,
    alice.id,
    'Итоги недели готовы',
    undefined,
    false,
    monNow + 3000,
    undefined,
    'weekly:2026-12-14',
    'reports',
    'standard',
  )
  notify(
    s,
    alice.id,
    'Движение в пати',
    undefined,
    false,
    monNow + 4000,
    bob.id,
    undefined,
    'party_activity',
    'standard',
  )
  assert.equal(alice.alerts.length, beforeAlerts)
  assert.equal(s.jobs.length, beforeJobs)

  // Mandatory 'system' alerts MUST STILL appear in-app regardless of optional unsubscribes
  perform(s, bob, 'test', { action: 'friendRequest', user: alice.id }, monNow + 5000)
  perform(s, alice, 'test', { action: 'friendRespond', user: bob.id, decision: 'accept' }, monNow + 6000)
  perform(s, alice, 'test', { action: 'partnerRequest', user: bob.id }, monNow + 7000)
  perform(
    s,
    bob,
    'test',
    { action: 'partnerRespond', user: alice.id, decision: 'decline' },
    monNow + 8000,
  )
  assert.ok(
    alice.alerts.some(
      (a) => a.category === 'system' && a.priority === 'critical' && /отклонил/.test(a.body),
    ),
  )

  const adm = makeUsers(['SysAdmin'])[0]
  adm.admin = true
  perform(s, adm, 'test', { action: 'block', user: alice.id, reason: 'Проверка системы' }, monNow + 9000)
  assert.ok(
    alice.alerts.some((a) => a.category === 'system' && /ограничены администратором/.test(a.body)),
  )
  perform(
    s,
    adm,
    'test',
    { action: 'block', user: alice.id, reason: 'Снято после проверки' },
    monNow + 10000,
  )

  // Re-enable optional prefs and test quiet hours vs critical priority + groupKey coalescing
  perform(
    s,
    alice,
    'test',
    {
      action: 'notificationPrefs',
      prefs: { reminders: true, reactions: true, reports: true, party_activity: true },
    },
    monNow + 11000,
  )

  const nightAlmaty = Date.UTC(2026, 11, 14, 18, 0)
  const jobsBeforeNight = s.jobs.length
  notify(
    s,
    alice.id,
    'Вечерняя реакция',
    undefined,
    false,
    nightAlmaty,
    carol.id,
    'react:goal:night',
    'reactions',
    'standard',
  )
  assert.equal(s.jobs.length, jobsBeforeNight + 1)
  assert.equal(s.jobs.at(-1)!.next, nextWallEpoch('08:00', alice.zone, nightAlmaty))

  const countBeforeCoalesce = alice.alerts.length
  notify(
    s,
    alice.id,
    'Карина и ещё 1 поддержали',
    undefined,
    false,
    nightAlmaty + 1000,
    carol.id,
    'react:goal:night',
    'reactions',
    'standard',
  )
  assert.equal(alice.alerts.length, countBeforeCoalesce)
  assert.equal(alice.alerts[0].body, 'Карина и ещё 1 поддержали')

  // ff_notifications_v2 = false restores legacy behavior
  perform(
    s,
    alice,
    'test',
    {
      action: 'notificationPrefs',
      prefs: { reminders: false, reactions: false, reports: false, party_activity: false },
    },
    monNow + 12000,
  )
  setUserFeatureOverride(alice.id, 'ff_notifications_v2', false)
  const alertsLegacyBefore = alice.alerts.length
  notify(
    s,
    alice.id,
    'Легаси-уведомление',
    undefined,
    false,
    monNow + 13000,
    bob.id,
    undefined,
    'party_activity',
  )
  assert.equal(alice.alerts.length, alertsLegacyBefore + 1)
  assert.equal(alice.alerts[0].category, undefined)
  setUserFeatureOverride(alice.id, 'ff_notifications_v2', null)
})

test('Admin Модерация и A/B эксперименты: скрытие/восстановление, party bucketing, overrides и глобальный kill-switch', () => {
  const s = empty()
  const users = makeUsers([
    'ModAdmin',
    'ModAlice',
    'ModBob',
    'ModCarol',
    ...Array.from({ length: 16 }, (_, i) => 'AbU' + i),
  ])
  const [adminU, alice, bob, carol, ...extraUsers] = users
  adminU.admin = true
  s.users = users

  perform(s, alice, 'test', { action: 'party', name: 'Модерация' }, monNow)
  const pCode = view(s, alice, undefined, monNow).team!.code!
  perform(s, bob, 'test', { action: 'enter', code: pCode }, monNow + 100)
  perform(s, carol, 'test', { action: 'enter', code: pCode }, monNow + 200)

  const gId = perform(
    s,
    alice,
    'test',
    {
      action: 'activate',
      accept: true,
      terms: {
        title: 'Спорная публикация',
        result: 'Текст отчёта',
        proof: 'text',
        category: 'Работа',
        due: monNow + 4 * hour,
        shared: true,
        mode: 'free',
        zone: alice.zone,
        visibility: 'party',
      },
    },
    monNow + 300,
  ) as string

  const repRes = perform(
    s,
    bob,
    'test',
    {
      action: 'contentReport',
      targetType: 'goal',
      targetId: gId,
      reason: 'inappropriate',
      comment: 'Проверка',
    },
    monNow + 400,
  ) as { id: string }

  // Dismiss keeps object visible for Carol
  perform(
    s,
    adminU,
    'test',
    { action: 'reportReview', id: repRes.id, decision: 'dismissed', reason: 'Нарушений нет' },
    monNow + 500,
  )
  assert.ok(view(s, carol, undefined, monNow + 600).team!.feed.some((p) => p.id === gId))

  // contentHide hides from Carol's party feed + blocks non-admin react (403), keeping owner status intact
  perform(
    s,
    adminU,
    'test',
    { action: 'contentHide', targetType: 'goal', targetId: gId, reason: 'Скрыто на проверку' },
    monNow + 700,
  )
  assert.ok(!view(s, carol, undefined, monNow + 800).team!.feed.some((p) => p.id === gId))
  assert.throws(
    () =>
      perform(
        s,
        carol,
        'test',
        { action: 'react', targetType: 'goal', targetId: gId, code: 'fire' },
        monNow + 850,
      ),
    { statusCode: 403 },
  )
  const aliceGoal = view(s, alice, undefined, monNow + 850).mine.find((g) => g.id === gId)!
  assert.equal(aliceGoal.status, 'active')
  assert.ok(adminView(s, adminU).all.some((g) => g.id === gId))

  // contentRestore makes it visible again & allows reactions
  perform(
    s,
    adminU,
    'test',
    { action: 'contentRestore', targetType: 'goal', targetId: gId, reason: 'Контент корректен' },
    monNow + 900,
  )
  assert.ok(view(s, carol, undefined, monNow + 950).team!.feed.some((p) => p.id === gId))
  perform(
    s,
    carol,
    'test',
    { action: 'react', targetType: 'goal', targetId: gId, code: 'fire' },
    monNow + 960,
  )

  // Combined "Скрыть и закрыть"
  const repRes2 = perform(
    s,
    carol,
    'test',
    { action: 'contentReport', targetType: 'goal', targetId: gId, reason: 'spam' },
    monNow + 1000,
  ) as { id: string }
  perform(
    s,
    adminU,
    'test',
    {
      action: 'reportReview',
      id: repRes2.id,
      decision: 'resolved',
      hide: true,
      reason: 'Скрыто модератором',
    },
    monNow + 1100,
  )
  const avMod = adminView(s, adminU)
  assert.equal(avMod.metrics['Жалобы на контент'], 0)
  assert.equal(avMod.metrics['Скрытый контент'], 1)
  assert.equal(avMod.reports!.find((r) => r.id === repRes2.id)!.status, 'resolved')
  assert.equal(avMod.reports!.find((r) => r.id === repRes2.id)!.isHidden, true)

  // A/B Split, Locking, Party Scope, Override Exclusion & Global Kill-Switch
  const prevEnvFlags = process.env.ANT_FLAGS
  delete process.env.ANT_FLAGS
  try {
    setFeatureFlag('ff_weekly_report', true, 50)
    const firstPass = new Map<string, boolean>()
    for (const eu of extraUsers) {
      const enabled = Boolean(view(s, eu, undefined, monNow + 2000).features!.ff_weekly_report)
      firstPass.set(eu.id, enabled)
    }
    const trueCount = [...firstPass.values()].filter(Boolean).length
    assert.ok(
      trueCount > 0 && trueCount < extraUsers.length,
      'Expected mixed 50% split, got ' + trueCount,
    )

    const overrideUser = extraUsers[0]
    setUserFeatureOverride(overrideUser.id, 'ff_weekly_report', !firstPass.get(overrideUser.id))
    assert.equal(isFeatureEnabled('ff_weekly_report', overrideUser.id), !firstPass.get(overrideUser.id))

    assert.throws(() => setUserFeatureOverride(alice.id, 'ff_normalized_store', true), {
      statusCode: 400,
    })

    // Changing rolloutPct to 10% MUST NOT flip already-exposed users
    setFeatureFlag('ff_weekly_report', true, 10)
    for (const eu of extraUsers.slice(1)) {
      const locked = Boolean(view(s, eu, undefined, monNow + 3000).features!.ff_weekly_report)
      assert.equal(locked, firstPass.get(eu.id))
    }

    // Party-scoped flag ff_challenges at 50% assigns IDENTICAL cohort to all members of Alice's party
    setFeatureFlag('ff_challenges', true, 50)
    const partyId = s.parties[0].id
    const evalAlice = evaluateFeatureFlag('ff_challenges', {
      userId: alice.id,
      partyId,
      recordExposure: true,
    })
    const evalBob = evaluateFeatureFlag('ff_challenges', {
      userId: bob.id,
      partyId,
      recordExposure: true,
    })
    const evalCarol = evaluateFeatureFlag('ff_challenges', {
      userId: carol.id,
      partyId,
      recordExposure: true,
    })
    assert.equal(evalAlice.variant, evalBob.variant)
    assert.equal(evalBob.variant, evalCarol.variant)
    assert.equal(evalAlice.bucketScope, 'party')

    // Admin A/B metrics exclude overridden users
    const avExp = adminView(s, adminU)
    const wrExp = avExp.experiments!.find((e) => e.key === 'ff_weekly_report')!
    assert.equal(wrExp.excludedOverrides, 1)
    assert.equal(wrExp.control.users + wrExp.treatment.users, extraUsers.length - 1)
    assert.match(String(avExp.metrics['Доля с партнёром или пати']), /3 \/ 20/)

    // Global kill-switch OFF disables feature immediately EVEN for treatment exposures & manual overrides
    setFeatureFlag('ff_weekly_report', false, 50)
    assert.equal(isFeatureEnabled('ff_weekly_report', overrideUser.id), false)
    for (const eu of extraUsers) {
      assert.equal(isFeatureEnabled('ff_weekly_report', eu.id), false)
    }
  } finally {
    process.env.ANT_FLAGS = prevEnvFlags
    setFeatureFlag('ff_weekly_report', true, 100)
    setFeatureFlag('ff_challenges', true, 100)
  }
})

test('HTTP E2E: Notification v2, Admin модерация жалоб и управление A/B через /api', async () => {
  await startServer()
  const adminHttp = await registerHttpUser('s5_admin', 'Модератор')
  const alice = await registerHttpUser('s5_alice', 'Алиса')
  const bob = await registerHttpUser('s5_bob', 'Боб')

  execFileSync(process.execPath, ['server/admin.ts', 's5_admin'], {
    env: { ...process.env, ANT_DATA: httpDir },
  })

  // Non-admin blocked from /api/admin and reportReview (403)
  assert.equal((await httpReq('admin', undefined, alice.cookie)).status, 403)
  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'reportReview', id: 'rep_1', decision: 'dismissed', reason: 'test' },
        alice.cookie,
      )
    ).status,
    403,
  )

  // Save notification preferences via API
  const prefRes = await httpReq(
    'do',
    {
      action: 'notificationPrefs',
      prefs: { reminders: true, reactions: false, reports: true, party_activity: true },
    },
    alice.cookie,
  )
  assert.equal(prefRes.status, 200)
  const aliceState = (await httpReq('state', undefined, alice.cookie)).body
  assert.equal(aliceState.notificationPrefs.reactions, false)
  assert.equal(aliceState.features.ff_weekly_report, true)
  assert.equal(aliceState.features.ff_notifications_v2, true)

  assert.equal((await httpReq('do', { action: 'party', name: 'E2E Мод' }, alice.cookie)).status, 200)
  const pCode = (await httpReq('state', undefined, alice.cookie)).body.team.code
  assert.equal((await httpReq('do', { action: 'enter', code: pCode }, bob.cookie)).status, 200)

  const gRes = await httpReq(
    'do',
    {
      action: 'activate',
      accept: true,
      terms: {
        title: 'Публичный отчёт E2E',
        result: 'Скриншот выполненного',
        proof: 'text',
        category: 'Работа',
        due: Date.now() + 4 * hour,
        shared: true,
        mode: 'free',
        zone: 'Asia/Almaty',
        visibility: 'party',
      },
    },
    alice.cookie,
  )
  assert.equal(gRes.status, 200)
  const goalId = gRes.body.created as string

  const repRes = await httpReq(
    'do',
    { action: 'contentReport', targetType: 'goal', targetId: goalId, reason: 'inappropriate' },
    bob.cookie,
  )
  assert.equal(repRes.status, 200)
  const reportId = repRes.body.created.id as string

  const adm1 = await httpReq('admin', undefined, adminHttp.cookie)
  assert.equal(adm1.status, 200)
  assert.equal(adm1.body.reports.length, 1)
  assert.ok('K-factor' in adm1.body.metrics)
  assert.ok('Open rate отчётов' in adm1.body.metrics)
  assert.ok(adm1.body.experiments.length >= 1)

  assert.equal(
    (
      await httpReq(
        'do',
        {
          action: 'reportReview',
          id: reportId,
          decision: 'resolved',
          hide: true,
          reason: 'Скрыто по жалобе',
        },
        adminHttp.cookie,
      )
    ).status,
    200,
  )

  const admAfterHide = (await httpReq('admin', undefined, adminHttp.cookie)).body
  assert.equal(admAfterHide.metrics['Скрытый контент'], 1)
  assert.equal(admAfterHide.metrics['Жалобы на контент'], 0)

  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'contentRestore', targetType: 'goal', targetId: goalId, reason: 'После правки' },
        adminHttp.cookie,
      )
    ).status,
    200,
  )

  assert.equal(
    (
      await httpReq(
        'do',
        { action: 'featureFlag', key: 'ff_weekly_report', enabled: false, rolloutPct: 50 },
        adminHttp.cookie,
      )
    ).status,
    200,
  )
  const bobAfterKill = (await httpReq('state', undefined, bob.cookie)).body
  assert.equal(bobAfterKill.features.ff_weekly_report, false)
})
