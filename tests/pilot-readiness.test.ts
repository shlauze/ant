import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { copyFileSync, existsSync, mkdtempSync, readdirSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { day, hour } from '../shared.ts'

const unitDir = mkdtempSync(join(tmpdir(), 'ant-pilot-unit-'))
const httpDir = mkdtempSync(join(tmpdir(), 'ant-pilot-http-'))
process.env.ANT_DATA = unitDir
delete process.env.ANT_FLAGS

const { db, deleteUserFoundationData, empty, save } = await import('../server/db.ts')
type Account = import('../server/db.ts').Account
const { adminView, perform, view } = await import('../server/domain.ts')
const {
  PILOT_DISABLED_FLAGS,
  PILOT_READY_FLAGS,
  applyPilotFlagPreset,
  getEnvExperimentExcludedUserIds,
  isFeatureEnabled,
  listAdminExperimentExclusions,
  setExperimentExclusion,
  setFeatureFlag,
  setUserFeatureOverride,
} = await import('../server/flags.ts')
const { rollbackMigration, runMigrations } = await import('../server/migrations.ts')

const servers: Array<ReturnType<typeof spawn>> = []

async function spawnServer(dataDir: string, extraEnv: Record<string, string>) {
  const proc = spawn(process.execPath, ['server/main.ts'], {
    env: {
      ...process.env,
      ANT_DATA: dataDir,
      PORT: '0',
      HOST: '127.0.0.1',
      PUBLIC_URL: '',
      BOT_TOKEN: '',
      BOT_NAME: 'ant_pilot_bot',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  servers.push(proc)
  const url = String((await once(proc.stdout!, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)!
  return { proc, url }
}

async function stopServer(proc: ReturnType<typeof spawn>) {
  if (proc.exitCode === null && proc.signalCode === null) {
    const exited = once(proc, 'exit')
    proc.kill()
    await exited
  }
}

after(async () => {
  for (const proc of servers) {
    await stopServer(proc)
  }
  db.close()
  rmSync(unitDir, { recursive: true, force: true })
  rmSync(httpDir, { recursive: true, force: true })
})

let seq = 0
const baseNow = Date.UTC(2026, 11, 20, 12, 0)

function makeAccount(
  name: string,
  opts?: { login?: string; admin?: boolean; demo?: boolean; created?: number },
): Account {
  const id = 'usr_' + ++seq
  return {
    id,
    name,
    login: opts?.login ?? name.toLowerCase() + '_' + seq,
    admin: opts?.admin,
    demo: opts?.demo,
    created: opts?.created ?? baseNow,
    accepted: opts?.created ?? baseNow,
    alerts: [],
    zone: 'Asia/Almaty',
    reporting: 'Asia/Almaty',
    quiet: '00:00',
    endQuiet: '00:00',
    reminders: true,
  }
}

async function reqJson(baseUrl: string, path: string, body?: unknown, cookie = '', xff = '') {
  const res = await fetch(baseUrl + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'x-ant': '1',
      'content-type': 'application/json',
      'idempotency-key': randomUUID(),
      ...(xff ? { 'x-forwarded-for': xff } : {}),
      cookie,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  return {
    status: res.status,
    body: await res.json().catch(() => null),
    cookie: res.headers.get('set-cookie')?.split(';')[0] || cookie,
  }
}

test('Пилотные флаги, exp_social_onboarding 50/50, исключения персонала/тестов/overrides и метрики 24ч/пати/1-й цели', () => {
  const preset = applyPilotFlagPreset()
  assert.equal(preset.enabled.length, 13)
  assert.equal(preset.disabled.length, 4)
  assert.equal(preset.experiments[0].rolloutPct, 50)

  for (const k of PILOT_READY_FLAGS) {
    assert.equal(isFeatureEnabled(k, 'any_pilot_user'), true, `${k} must be ON`)
  }
  for (const k of PILOT_DISABLED_FLAGS) {
    assert.equal(isFeatureEnabled(k, 'any_pilot_user'), false, `${k} must be OFF`)
  }
  assert.equal(isFeatureEnabled('ff_normalized_store', 'any_pilot_user'), false)

  const s = empty()
  const eligible = Array.from({ length: 40 }, (_, i) =>
    makeAccount('Участник ' + i, { login: 'pilot_member_' + i }),
  )
  const staff = [
    makeAccount('Сотрудник 1', { login: 'ops_lead_1', admin: true }),
    makeAccount('Сотрудник 2', { login: 'ops_lead_2', admin: true }),
  ]
  const testAccts = [
    makeAccount('Тест Аккаунт 1', { login: 'test_qa_alpha' }),
    makeAccount('QA Аккаунт 2', { login: 'qa_smoke_beta' }),
  ]
  const overridden = [
    makeAccount('Ручной Вкл', { login: 'manual_on_1' }),
    makeAccount('Ручной Выкл', { login: 'manual_off_2' }),
  ]

  s.users = [...eligible, ...staff, ...testAccts, ...overridden]
  setUserFeatureOverride(overridden[0].id, 'exp_social_onboarding', true, 'treatment')
  setUserFeatureOverride(overridden[1].id, 'exp_social_onboarding', false, 'control')

  // Record exposures via view() for every account (simulating non-demo session opens)
  const assigned = new Map<string, boolean>()
  for (const u of s.users) {
    const enabled = Boolean(view(s, u, undefined, baseNow + hour).features!.exp_social_onboarding)
    assigned.set(u.id, enabled)
  }

  const controlCohort = eligible.filter((u) => !assigned.get(u.id))
  const treatmentCohort = eligible.filter((u) => assigned.get(u.id))
  assert.ok(controlCohort.length >= 4 && treatmentCohort.length >= 5, 'Expected balanced 50/50 split')

  // Variant stability after changing rollout to 20%: existing exposures remain sticky
  setFeatureFlag('exp_social_onboarding', true, 20)
  for (const u of eligible) {
    assert.equal(
      Boolean(view(s, u, undefined, baseNow + 2 * hour).features!.exp_social_onboarding),
      assigned.get(u.id),
    )
  }
  setFeatureFlag('exp_social_onboarding', true, 50)

  // Activate commitments within 24h for 3 control & 5 treatment users, complete first goals, and late (>24h) for 1 control user
  for (const [idx, u] of controlCohort.slice(0, 3).entries()) {
    const gid = perform(
      s,
      u,
      'test',
      {
        action: 'activate',
        accept: true,
        terms: {
          title: 'Цель контроля ' + idx,
          result: 'Выполнено в срок',
          proof: 'text',
          category: 'Личное',
          due: baseNow + 12 * hour,
          shared: false,
          mode: 'free',
          zone: u.zone,
        },
      },
      u.created + 2 * hour,
    ) as string
    if (idx < 2) {
      perform(
        s,
        u,
        'test',
        { action: 'selfVerify', id: gid, version: 1, text: 'Готово' },
        u.created + 4 * hour,
      )
    }
  }
  // User outside 24h window counts as activated overall, NOT activated24h
  const lateUser = controlCohort[3]
  perform(
    s,
    lateUser,
    'test',
    {
      action: 'activate',
      accept: true,
      terms: {
        title: 'Поздняя цель контроля',
        result: 'Создана через 30 часов',
        proof: 'text',
        category: 'Личное',
        due: lateUser.created + 48 * hour,
        shared: false,
        mode: 'free',
        zone: lateUser.zone,
      },
    },
    lateUser.created + 30 * hour,
  )

  for (const [idx, u] of treatmentCohort.slice(0, 5).entries()) {
    const gid = perform(
      s,
      u,
      'test',
      {
        action: 'activate',
        accept: true,
        terms: {
          title: 'Цель эксперимента ' + idx,
          result: 'Выполнено в срок',
          proof: 'text',
          category: 'Спорт',
          due: baseNow + 12 * hour,
          shared: false,
          mode: 'free',
          zone: u.zone,
        },
      },
      u.created + 3 * hour,
    ) as string
    if (idx < 4) {
      perform(
        s,
        u,
        'test',
        { action: 'selfVerify', id: gid, version: 1, text: 'Готово' },
        u.created + 5 * hour,
      )
    }
  }

  // Party membership rate: 1 control user creates party & 2 treatment users create/join a party
  perform(s, controlCohort[0], 'test', { action: 'party', name: 'Контроль Пати' }, baseNow + 3 * hour)
  perform(
    s,
    treatmentCohort[0],
    'test',
    { action: 'party', name: 'Эксперимент Пати' },
    baseNow + 3 * hour,
  )
  const trCode = view(s, treatmentCohort[0], undefined, baseNow + 3 * hour).team!.code!
  perform(s, treatmentCohort[1], 'test', { action: 'enter', code: trCode }, baseNow + 3 * hour + 1000)

  const av = adminView(s, staff[0])
  const exp = av.experiments!.find((e) => e.key === 'exp_social_onboarding')!
  assert.ok(exp)
  assert.equal(exp.rolloutPct, 50)
  assert.equal(exp.preliminary, true)
  assert.equal(exp.excludedOverrides, 2)
  assert.equal(exp.excludedStaffOrTest, 4)
  assert.equal(exp.control.users + exp.treatment.users, eligible.length)

  assert.equal(exp.control.activated, 4)
  assert.equal(exp.control.activated24h, 3)
  assert.equal(exp.control.activation24hRate, Math.round(300 / controlCohort.length))
  assert.equal(exp.control.partyJoined, 1)
  assert.equal(exp.control.firstGoalCompleted, 2)
  assert.equal(exp.control.firstGoalCompletionRate, 50)

  assert.equal(exp.treatment.activated, 5)
  assert.equal(exp.treatment.activated24h, 5)
  assert.equal(exp.treatment.activation24hRate, Math.round(500 / treatmentCohort.length))
  assert.equal(exp.treatment.partyJoined, 2)
  assert.equal(exp.treatment.firstGoalCompleted, 4)
  assert.equal(exp.treatment.firstGoalCompletionRate, 80)
})

test('Конкурентные записи (20 пользователей), защита от потери обновлений (409), backup/restore и откат', async () => {
  // Seed pilot preset into httpDir BEFORE starting server
  const pilotOut = execFileSync(process.execPath, ['server/pilot.ts'], {
    env: { ...process.env, ANT_DATA: httpDir },
  }).toString()
  assert.ok(JSON.parse(pilotOut).enabled.includes('ff_challenges'))

  const allowlist = PILOT_READY_FLAGS.join(',')
  const { proc: server1, url: url1 } = await spawnServer(httpDir, {
    ANT_FLAGS: allowlist,
    TRUST_PROXY: '1',
  })

  const users: Array<{ cookie: string; login: string; xff: string; goalId?: string }> = []
  for (let i = 0; i < 20; i++) {
    const login = 'conc_user_' + i
    const xff = '198.18.10.' + (i + 10)
    const reg = await reqJson(
      url1,
      'auth',
      {
        action: 'register',
        login,
        name: 'User ' + i,
        password: 'password-123-' + i,
        zone: 'Asia/Almaty',
        preference: 'free',
        obstacle: '',
        accept: true,
      },
      '',
      xff,
    )
    assert.equal(reg.status, 200)
    users.push({ cookie: reg.cookie, login, xff })
  }

  // Confirm pilot config in live HTTP state
  const st0 = await reqJson(url1, 'state', undefined, users[0].cookie, users[0].xff)
  assert.equal(st0.status, 200)
  assert.equal(st0.body.features.ff_challenges, true)
  assert.equal(st0.body.features.ff_multi_party, false)

  // Fire 20 simultaneous POST /api/do goal activations
  const dueFuture = Date.now() + 3 * day
  const results = await Promise.all(
    users.map((u, idx) =>
      reqJson(
        url1,
        'do',
        {
          action: 'activate',
          accept: true,
          terms: {
            title: 'Конкурентная цель ' + idx,
            result: 'Сохранена без потери',
            proof: 'text',
            category: 'Работа',
            due: dueFuture,
            shared: false,
            mode: 'free',
            zone: 'Asia/Almaty',
          },
        },
        u.cookie,
        u.xff,
      ),
    ),
  )
  for (let i = 0; i < users.length; i++) {
    assert.equal(results[i].status, 200)
    assert.ok(results[i].body?.created)
    users[i].goalId = String(results[i].body.created)
  }

  // Optimistic concurrency guard: concurrent mutations with same stale version -> 409 on stale request
  const gId = users[0].goalId!
  const [m1, m2] = await Promise.all([
    reqJson(url1, 'do', { action: 'pause', id: gId, version: 1 }, users[0].cookie, users[0].xff),
    reqJson(url1, 'do', { action: 'cancel', id: gId, version: 1 }, users[0].cookie, users[0].xff),
  ])
  const statuses = [m1.status, m2.status].sort((a, b) => a - b)
  assert.deepEqual(statuses, [200, 409], `Expected [200, 409], got ${JSON.stringify(statuses)}`)

  // Run online backup while server1 is live
  const backupStdout = execFileSync(process.execPath, ['server/backup.ts'], {
    env: { ...process.env, ANT_DATA: httpDir },
  }).toString()
  assert.match(backupStdout, /Копия проверена/)
  const backupsDir = join(httpDir, 'backups')
  const backupFiles = readdirSync(backupsDir).filter((f) => f.endsWith('.sqlite'))
  assert.equal(backupFiles.length, 1)
  const backupFile = join(backupsDir, backupFiles[0])

  await stopServer(server1)

  // Verify persistence across clean restart
  const { proc: server2, url: url2 } = await spawnServer(httpDir, { ANT_FLAGS: allowlist })
  for (let i = 0; i < 20; i++) {
    const st = await reqJson(url2, 'state', undefined, users[i].cookie)
    assert.equal(st.status, 200)
    assert.equal(st.body.mine.length, 1, `Lost goal for user ${i}`)
    assert.equal(st.body.mine[0].id, users[i].goalId)
  }
  await stopServer(server2)

  // Simulate data loss on live ant.sqlite while keeping secret.key, restore from backup, verify full recovery via server
  const liveDbPath = join(httpDir, 'ant.sqlite')
  assert.ok(existsSync(join(httpDir, 'secret.key')))
  const corruptDb = new DatabaseSync(liveDbPath)
  corruptDb.exec('DELETE FROM spaces')
  corruptDb.close()

  for (const suffix of ['-wal', '-shm']) {
    rmSync(liveDbPath + suffix, { force: true })
  }
  copyFileSync(backupFile, liveDbPath)

  const { proc: server3, url: url3 } = await spawnServer(httpDir, { ANT_FLAGS: allowlist })
  for (let i = 0; i < 20; i++) {
    const st = await reqJson(url3, 'state', undefined, users[i].cookie)
    assert.equal(st.status, 200)
    assert.equal(st.body.mine.length, 1, `Restore missing goal for user ${i}`)
    assert.equal(st.body.mine[0].id, users[i].goalId)
  }
  await stopServer(server3)

  // Verify migration rollback to version 0 preserves base spaces table and re-migration restores v4
  const rollbackCopy = join(httpDir, 'rollback-check.sqlite')
  copyFileSync(liveDbPath, rollbackCopy)
  const rDb = new DatabaseSync(rollbackCopy)
  rollbackMigration(rDb, 0)
  const afterRollbackTables = new Set(
    (
      rDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{
        name: string
      }>
    ).map((r) => r.name),
  )
  assert.ok(afterRollbackTables.has('spaces'))
  assert.ok(rDb.prepare("SELECT id FROM spaces WHERE id='live'").get())
  assert.ok(!afterRollbackTables.has('feature_flags'))
  assert.ok(!afterRollbackTables.has('challenges'))

  runMigrations(rDb)
  const afterReapplyTables = new Set(
    (
      rDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as Array<{
        name: string
      }>
    ).map((r) => r.name),
  )
  assert.ok(afterReapplyTables.has('feature_flags'))
  assert.ok(afterReapplyTables.has('weekly_reports'))
  assert.ok(afterReapplyTables.has('experiment_exclusions'))
  rollbackMigration(rDb, 4)
  assert.ok(
    !rDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='experiment_exclusions'")
      .get(),
  )
  runMigrations(rDb)
  assert.ok(
    rDb
      .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='experiment_exclusions'")
      .get(),
  )
  rDb.close()
})

test('Настраиваемые исключения аналитики A/B по user_id (ENV и DB): ноль дополнительных прав и очистка при удалении', async () => {
  const prevExcludedEnv = process.env.ANT_EXPERIMENT_EXCLUDED_USER_IDS
  delete process.env.ANT_EXPERIMENT_EXCLUDED_USER_IDS

  const exclDir = mkdtempSync(join(tmpdir(), 'ant-pilot-excl-'))
  try {
    // 1. Default exclusion list is empty (no hardcoded/invented logins or IDs)
    assert.equal(getEnvExperimentExcludedUserIds().size, 0)
    assert.equal(listAdminExperimentExclusions(empty()).length, 0)

    applyPilotFlagPreset()
    const s = empty()
    const adm = makeAccount('Admin Excl', { login: 'ops_excl_admin', admin: true })
    const ordinaryEnv = makeAccount('Team Member 1', { login: 'ordinary_member_1' })
    const ordinaryDb = makeAccount('Team Member 2', { login: 'ordinary_member_2' })
    const regular3 = makeAccount('Regular User 3', { login: 'regular_member_3' })
    const regular4 = makeAccount('Regular User 4', { login: 'regular_member_4' })
    s.users = [adm, ordinaryEnv, ordinaryDb, regular3, regular4]

    for (const u of [ordinaryEnv, ordinaryDb, regular3, regular4]) {
      view(s, u, undefined, baseNow + hour)
    }

    process.env.ANT_EXPERIMENT_EXCLUDED_USER_IDS = ` ${ordinaryEnv.id} , `
    setExperimentExclusion(ordinaryDb.id, true, adm.id, baseNow + hour)

    const av1 = adminView(s, adm)
    const exp1 = av1.experiments!.find((e) => e.key === 'exp_social_onboarding')!
    assert.equal(exp1.excludedStaffOrTest, 2)
    assert.equal(exp1.control.users + exp1.treatment.users, 2)

    const listed1 = new Map(av1.experimentExclusions!.map((x) => [x.userId, x]))
    assert.equal(listed1.get(ordinaryEnv.id)?.source, 'env')
    assert.equal(listed1.get(ordinaryDb.id)?.source, 'db')

    // Removing DB exclusion restores ordinaryDb back into experiment cohorts
    setExperimentExclusion(ordinaryDb.id, false)
    // Adding ordinaryEnv to DB as well shows 'both'
    setExperimentExclusion(ordinaryEnv.id, true, adm.id, baseNow + hour)
    const av2 = adminView(s, adm)
    const exp2 = av2.experiments!.find((e) => e.key === 'exp_social_onboarding')!
    assert.equal(exp2.excludedStaffOrTest, 1)
    assert.equal(exp2.control.users + exp2.treatment.users, 3)
    assert.equal(av2.experimentExclusions!.find((x) => x.userId === ordinaryEnv.id)?.source, 'both')

    // deleteUserFoundationData cleans up experiment_exclusions row
    save('live', s)
    deleteUserFoundationData(ordinaryEnv.id)
    assert.equal(
      listAdminExperimentExclusions(s).find((x) => x.userId === ordinaryEnv.id)?.source,
      'env',
    )

    // 2. HTTP boundary check: exclusion grants ZERO admin/moderation privileges
    delete process.env.ANT_EXPERIMENT_EXCLUDED_USER_IDS
    execFileSync(process.execPath, ['server/pilot.ts'], {
      env: { ...process.env, ANT_DATA: exclDir },
    })
    const allowlist = PILOT_READY_FLAGS.join(',')
    const { proc: s1, url: u1 } = await spawnServer(exclDir, {
      ANT_FLAGS: allowlist,
      TRUST_PROXY: '1',
    })
    const admHttp = await reqJson(u1, 'auth', {
      action: 'register',
      login: 'excl_http_admin',
      name: 'Admin',
      password: 'password-admin-1',
      zone: 'Asia/Almaty',
      preference: 'free',
      obstacle: '',
      accept: true,
    })
    const regHttp = await reqJson(u1, 'auth', {
      action: 'register',
      login: 'ordinary_qa_user',
      name: 'Ordinary QA',
      password: 'password-user-2',
      zone: 'Asia/Almaty',
      preference: 'free',
      obstacle: '',
      accept: true,
    })
    assert.equal(admHttp.status, 200)
    assert.equal(regHttp.status, 200)
    const regStateBefore = await reqJson(u1, 'state', undefined, regHttp.cookie)
    const regularUserId = regStateBefore.body.me.id as string

    // Regular user cannot call experimentExclude (403)
    assert.equal(
      (
        await reqJson(
          u1,
          'do',
          { action: 'experimentExclude', user: regularUserId, excluded: true },
          regHttp.cookie,
        )
      ).status,
      403,
    )
    await stopServer(s1)

    // Promote admHttp and launch server with BOTH ENV and DB exclusion on regularUserId
    execFileSync(process.execPath, ['server/admin.ts', 'excl_http_admin'], {
      env: { ...process.env, ANT_DATA: exclDir },
    })
    const { proc: s2, url: u2 } = await spawnServer(exclDir, {
      ANT_FLAGS: allowlist,
      TRUST_PROXY: '1',
      ANT_EXPERIMENT_EXCLUDED_USER_IDS: regularUserId,
    })
    assert.equal(
      (
        await reqJson(
          u2,
          'do',
          { action: 'experimentExclude', user: regularUserId, excluded: true },
          admHttp.cookie,
        )
      ).status,
      200,
    )
    const admCheck = await reqJson(u2, 'admin', undefined, admHttp.cookie)
    assert.equal(admCheck.status, 200)
    const exEntry = admCheck.body.experimentExclusions.find((x: any) => x.userId === regularUserId)
    assert.equal(exEntry?.source, 'both')

    // Excluded ordinary user STILL has zero admin/mod/flag privileges
    const regStateAfter = await reqJson(u2, 'state', undefined, regHttp.cookie)
    assert.equal(Boolean(regStateAfter.body.me.admin), false)
    assert.equal((await reqJson(u2, 'admin', undefined, regHttp.cookie)).status, 403)
    assert.equal((await reqJson(u2, 'case/nonexistent', undefined, regHttp.cookie)).status, 403)
    assert.equal(
      (
        await reqJson(
          u2,
          'do',
          { action: 'featureFlag', key: 'exp_social_onboarding', enabled: false, rolloutPct: 0 },
          regHttp.cookie,
        )
      ).status,
      403,
    )
    assert.equal(
      (
        await reqJson(
          u2,
          'do',
          { action: 'experimentExclude', user: regularUserId, excluded: false },
          regHttp.cookie,
        )
      ).status,
      403,
    )
    assert.equal(
      (
        await reqJson(
          u2,
          'do',
          { action: 'reportReview', id: 'rep_1', decision: 'dismissed', reason: 'test' },
          regHttp.cookie,
        )
      ).status,
      403,
    )
    await stopServer(s2)
  } finally {
    if (prevExcludedEnv === undefined) delete process.env.ANT_EXPERIMENT_EXCLUDED_USER_IDS
    else process.env.ANT_EXPERIMENT_EXCLUDED_USER_IDS = prevExcludedEnv
    rmSync(exclDir, { recursive: true, force: true })
  }
})
