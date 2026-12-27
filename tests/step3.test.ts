import {finishWithFriend} from './peer-fixture.ts'
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { day, hour } from '../shared.ts'

const unitDir = mkdtempSync(join(tmpdir(), 'ant-step3-unit-'))
const httpDir = mkdtempSync(join(tmpdir(), 'ant-step3-http-'))
process.env.ANT_DATA = unitDir
process.env.ANT_FLAGS = 'all,!ff_multi_party'

const { empty, db } = await import('../server/db.ts')
type Account = import('../server/db.ts').Account
const { perform, view, tick, adminView } = await import('../server/domain.ts')
const { setFeatureFlag, setUserFeatureOverride } = await import('../server/flags.ts')
const { runMigrations, rollbackMigration } = await import('../server/migrations.ts')
const { getGroupCommitmentById } = await import('../server/party.ts')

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
const baseNow = Date.UTC(2026, 11, 20, 12, 0)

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

test('Миграция v2 (002_party_group_partner) создаёт таблицы, откатывается к v1 и накатывается повторно', () => {
  const tmpMigDir = mkdtempSync(join(tmpdir(), 'ant-mig-'))
  try {
    const migDb = new DatabaseSync(join(tmpMigDir, 'test.sqlite'))
    migDb.exec(`
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, at INTEGER, name TEXT, uid TEXT, target TEXT, mode TEXT, category TEXT, source TEXT);
      CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, space TEXT, uid TEXT, at INTEGER, meta TEXT, digest TEXT, body BLOB, used INTEGER DEFAULT 0);
    `)
    runMigrations(migDb)
    const v2Tables = new Set(
      (
        migDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
      ).map((r) => r.name),
    )
    for (const t of [
      'parties',
      'party_members',
      'group_commitments',
      'group_commitment_participants',
      'group_nudges',
      'accountability_partnerships',
    ]) {
      assert.ok(v2Tables.has(t), 'Expected v2 table ' + t)
    }
    const versions = (
      migDb.prepare('SELECT version FROM schema_migrations ORDER BY version').all() as {
        version: number
      }[]
    ).map((r) => Number(r.version))
    assert.ok(versions.includes(1) && versions.includes(2))

    rollbackMigration(migDb, 1)
    const afterRollback = new Set(
      (
        migDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
      ).map((r) => r.name),
    )
    assert.equal(afterRollback.has('parties'), false)
    assert.equal(afterRollback.has('accountability_partnerships'), false)
    assert.ok(afterRollback.has('friendships'))

    runMigrations(migDb)
    const afterReapply = new Set(
      (
        migDb.prepare("SELECT name FROM sqlite_master WHERE type='table'").all() as { name: string }[]
      ).map((r) => r.name),
    )
    assert.ok(afterReapply.has('group_commitments'))
    migDb.close()
  } finally {
    rmSync(tmpMigDir, { recursive: true, force: true })
  }
})

test('Party v2: лимит 2–8 участников, MAX_ACTIVE_PARTIES_PER_USER=1, multi-party M:N и закрытие пати', () => {
  const s = empty()
  const members = makeUsers(Array.from({ length: 9 }, (_, i) => 'U' + i))
  s.users = [...members]

  perform(s, members[0], 'test', { action: 'party', name: 'Восьмёрка' }, baseNow)
  const code = view(s, members[0], undefined, baseNow).team?.code
  assert.ok(code, 'Party owner should see the active invitation')
  assert.equal(view(s, members[0], undefined, baseNow + 7 * day).team?.code, undefined)
  for (let i = 1; i <= 7; i++) {
    perform(s, members[i], 'test', { action: 'enter', code }, baseNow)
  }
  assert.equal(s.parties[0].members.length, 8)
  assert.equal(view(s, members[0]).team?.maxMembers, 8)

  // 9th user exceeds PARTY_MAX_MEMBERS=8
  assert.throws(() => perform(s, members[8], 'test', { action: 'enter', code }, baseNow), {
    statusCode: 400,
  })

  // Creating a second party while active fails when ff_multi_party=false
  assert.throws(
    () => perform(s, members[0], 'test', { action: 'party', name: 'Вторая пати' }, baseNow),
    { statusCode: 400 },
  )

  // With ff_multi_party globally armed (rollout=0) and enabled via per-user override for extra user, M:N works
  const extra = makeUsers(['Extra1', 'Extra2'])
  s.users.push(...extra)
  const prevFlags = process.env.ANT_FLAGS
  process.env.ANT_FLAGS = 'all'
  setFeatureFlag('ff_multi_party', true, 0)
  try {
    setUserFeatureOverride(extra[0].id, 'ff_multi_party', true)
    perform(s, extra[0], 'test', { action: 'party', name: 'Учёба' }, baseNow)
    perform(s, extra[0], 'test', { action: 'party', name: 'Спорт' }, baseNow)
    assert.equal(s.parties.filter((p) => p.members.includes(extra[0].id)).length, 2)
  } finally {
    setFeatureFlag('ff_multi_party', false, 0)
    process.env.ANT_FLAGS = prevFlags
  }

  // Verify SQLite parties & party_members rows
  const pmCount = Number(
    (
      db
        .prepare('SELECT COUNT(*) AS n FROM party_members WHERE user_id=? AND left_at IS NULL')
        .get(extra[0].id) as { n: number }
    ).n,
  )
  assert.equal(pmCount, 2)

  // Owner closes party -> cancels open group commitments & closes party_members
  perform(
    s,
    members[0],
    'test',
    {
      action: 'groupCommitmentCreate',
      title: 'Пробежать 5 км',
      criteria: 'Фото или отметка выполнения за 3 дня',
      proofType: 'text',
      category: 'Спорт',
      dueAt: baseNow + 3 * day,
      zone: 'Asia/Almaty',
      successMode: 'individual',
    },
    baseNow,
  )
  perform(s, members[0], 'test', { action: 'partyClose' }, baseNow + 1000)
  assert.equal(view(s, members[0]).team, undefined)
  assert.equal(
    s.goals.every((g) => g.status === 'cancelled'),
    true,
  )
  assert.ok(members[1].alerts.some((a) => a.body.includes('закрыл(а) пати')))
})

test('Групповые обязательства: режимы individual (пример с 5 участниками), min_n и all_or_nothing', () => {
  // 1) Individual: 5 members, 4 completed, 1 left -> 100% remaining, 80% original, 20% dropout, succeeded
  const s1 = empty()
  const u = makeUsers(['M1', 'M2', 'M3', 'M4', 'M5'])
  s1.users = [...u]
  perform(s1, u[0], 'test', { action: 'party', name: 'Пятёрка' }, baseNow)
  const pCode = view(s1, u[0], undefined, baseNow).team?.code
  assert.ok(pCode, 'Party owner should see the active invitation')
  for (let i = 1; i < 5; i++) perform(s1, u[i], 'test', { action: 'enter', code: pCode }, baseNow)

  const gcId1 = perform(
    s1,
    u[0],
    'test',
    {
      action: 'groupCommitmentCreate',
      title: 'Сдать отчёт недели',
      criteria: 'Зафиксировать итог до дедлайна',
      proofType: 'text',
      category: 'Работа',
      dueAt: baseNow + 2 * day,
      zone: 'Asia/Almaty',
      successPolicy: 'flexible',
      successMode: 'individual',
    },
    baseNow,
  ) as string

  for (let i = 0; i < 4; i++) {
    const g = view(s1, u[i]).mine[0]
    finishWithFriend(perform,s1,u[i],g.id,baseNow + hour)
  }
  // M5 exits before finishing
  perform(s1, u[4], 'test', { action: 'leave' }, baseNow + 2 * hour)

  const gcView = view(s1, u[0]).groupCommitments!.find((x) => x.id === gcId1)!
  assert.equal(gcView.status, 'succeeded')
  assert.equal(gcView.initialCount, 5)
  assert.equal(gcView.remainingCount, 4)
  assert.equal(gcView.completedCount, 4)
  assert.equal(gcView.leftCount, 1)
  assert.equal(gcView.remainingRate, 100)
  assert.equal(gcView.originalRate, 80)
  assert.equal(gcView.dropoutRate, 20)

  // 2) min_n (minRequired = 3): fails if only 2/4 complete by deadline
  const s2 = empty()
  const v = makeUsers(['N1', 'N2', 'N3', 'N4'])
  s2.users = [...v]
  perform(s2, v[0], 'test', { action: 'party', name: 'Минимум 3' }, baseNow)
  const vCode = view(s2, v[0], undefined, baseNow).team?.code
  assert.ok(vCode, 'Party owner should see the active invitation')
  for (let i = 1; i < 4; i++) perform(s2, v[i], 'test', { action: 'enter', code: vCode }, baseNow)
  const gcMinFail = perform(
    s2,
    v[0],
    'test',
    {
      action: 'groupCommitmentCreate',
      title: 'Чтение 30 мин',
      criteria: 'Отметиться к сроку',
      proofType: 'text',
      category: 'Учёба',
      dueAt: baseNow + 2 * day,
      zone: 'Asia/Almaty',
      successMode: 'min_n',
      minRequired: 3,
    },
    baseNow,
  ) as string
  for (let i = 0; i < 2; i++) {
    const g = view(s2, v[i]).mine[0]
    finishWithFriend(perform,s2,v[i],g.id,baseNow + hour)
  }
  tick(s2, baseNow + 2 * day + 1)
  assert.equal(view(s2, v[0]).groupCommitments!.find((x) => x.id === gcMinFail)!.status, 'failed')

  // min_n succeeds when 3/4 complete
  const gcMinOk = perform(
    s2,
    v[0],
    'test',
    {
      action: 'groupCommitmentCreate',
      title: 'Зарядка',
      criteria: 'Отметиться до срока',
      proofType: 'text',
      category: 'Спорт',
      dueAt: baseNow + 5 * day,
      zone: 'Asia/Almaty',
      successMode: 'min_n',
      minRequired: 3,
    },
    baseNow + 2 * day + 1000,
  ) as string
  for (let i = 0; i < 3; i++) {
    const g = view(s2, v[i]).mine[0]
    finishWithFriend(perform,s2,v[i],g.id,baseNow + 2 * day + 2000)
  }
  tick(s2, baseNow + 5 * day + 1)
  assert.equal(view(s2, v[0]).groupCommitments!.find((x) => x.id === gcMinOk)!.status, 'succeeded')

  // 3) all_or_nothing succeeds only when all complete
  const s3 = empty()
  const w = makeUsers(['A1', 'A2', 'A3'])
  s3.users = [...w]
  perform(s3, w[0], 'test', { action: 'party', name: 'Строгая' }, baseNow)
  const wCode = view(s3, w[0], undefined, baseNow).team?.code
  assert.ok(wCode, 'Party owner should see the active invitation')
  perform(s3, w[1], 'test', { action: 'enter', code: wCode }, baseNow)
  perform(s3, w[2], 'test', { action: 'enter', code: wCode }, baseNow)
  const gcStrictOk = perform(
    s3,
    w[0],
    'test',
    {
      action: 'groupCommitmentCreate',
      title: 'Все вместе',
      criteria: 'Завершить этап',
      proofType: 'text',
      category: 'Личное',
      dueAt: baseNow + day,
      zone: 'Asia/Almaty',
      successPolicy: 'all_or_nothing',
    },
    baseNow,
  ) as string
  for (let i = 0; i < 3; i++) {
    const g = view(s3, w[i]).mine[0]
    finishWithFriend(perform,s3,w[i],g.id,baseNow + hour)
  }
  assert.equal(view(s3, w[0]).groupCommitments!.find((x) => x.id === gcStrictOk)!.status, 'succeeded')
})

test('Сценарии выхода из пати: до запуска, до/после выполнения, повторный вход, <2 активных и all_or_nothing', () => {
  // Scenarios 1, 2, 3, 4: Draft exit, active pre-complete exit, rejoin guard, post-complete exit
  const s = empty()
  const u = makeUsers(['Owner', 'Early', 'Drop', 'Finisher'])
  s.users = [...u]
  perform(s, u[0], 'test', { action: 'party', name: 'Выходы' }, baseNow)
  const code = view(s, u[0], undefined, baseNow).team?.code
  assert.ok(code, 'Party owner should see the active invitation')
  perform(s, u[1], 'test', { action: 'enter', code }, baseNow)
  perform(s, u[2], 'test', { action: 'enter', code }, baseNow)
  perform(s, u[3], 'test', { action: 'enter', code }, baseNow)

  // Create draft (activateNow: false)
  const gcId = perform(
    s,
    u[0],
    'test',
    {
      action: 'groupCommitmentCreate',
      title: 'Неделя фокуса',
      criteria: '3 часа без отвлечений',
      proofType: 'text',
      category: 'Работа',
      dueAt: baseNow + 3 * day,
      zone: 'Asia/Almaty',
      successMode: 'individual',
      activateNow: false,
    },
    baseNow,
  ) as string

  // 1) Exit BEFORE activation -> removed cleanly, zero failed personal commitment
  perform(s, u[1], 'test', { action: 'leave' }, baseNow + 1000)
  assert.equal(view(s, u[1]).mine.length, 0)

  // Activate with Owner, Drop, Finisher (3 members)
  perform(s, u[0], 'test', { action: 'groupCommitmentActivate', id: gcId }, baseNow + 2000)
  assert.equal(view(s, u[0]).groupCommitments![0].initialCount, 3)

  // Finisher completes personal part first
  const finisherGoal = view(s, u[3]).mine[0]
  finishWithFriend(perform,s,u[3],finisherGoal.id,baseNow + 3000)

  // 3) Finisher exits AFTER completing personal part -> personal result stays confirmed!
  perform(s, u[3], 'test', { action: 'leave' }, baseNow + 4000)
  assert.equal(s.goals.find((g) => g.id === finisherGoal.id)!.status, 'confirmed')

  // 2) Drop exits AFTER activation BEFORE completing personal part -> personal failed + participant status 'left'
  const dropGoal = view(s, u[2]).mine[0]
  perform(s, u[2], 'test', { action: 'leave' }, baseNow + 5000)
  const dropAfter = s.goals.find((g) => g.id === dropGoal.id)!
  assert.equal(dropAfter.status, 'failed')
  assert.ok(dropAfter.leftAt)
  assert.ok(
    s.logs.some((l) => l.action === 'Выход участника из группового обязательства' && l.target === gcId),
  )

  // 4) Rejoining Party does NOT restore participation in already-active commitment
  perform(s, u[2], 'test', { action: 'enter', code }, baseNow + 6000)
  assert.equal(s.goals.filter((g) => g.owner === u[2].id && g.groupCommitmentId === gcId).length, 1)
  assert.equal(s.goals.find((g) => g.id === dropGoal.id)!.status, 'failed')

  // 5) Fewer than 2 active participants remaining in flexible group commitment -> cancelled, personal results preserved
  const sTwo = empty()
  const [p1, p2] = makeUsers(['One', 'Two'])
  sTwo.users = [p1, p2]
  perform(sTwo, p1, 'test', { action: 'party', name: 'Двое' }, baseNow)
  const codeTwo = view(sTwo, p1, undefined, baseNow).team?.code
  assert.ok(codeTwo, 'Party owner should see the active invitation')
  perform(sTwo, p2, 'test', { action: 'enter', code: codeTwo }, baseNow)
  const gcTwo = perform(
    sTwo,
    p1,
    'test',
    {
      action: 'groupCommitmentCreate',
      title: 'Два участника',
      criteria: 'Сделать задачу',
      proofType: 'text',
      category: 'Личное',
      dueAt: baseNow + 2 * day,
      zone: 'Asia/Almaty',
      successMode: 'individual',
    },
    baseNow,
  ) as string
  const g1 = view(sTwo, p1).mine[0]
  finishWithFriend(perform,sTwo,p1,g1.id,baseNow + 1000)
  // p1 completed, p2 leaves -> only 1 member remains in party, so active group commitment is cancelled!
  perform(sTwo, p2, 'test', { action: 'leave' }, baseNow + 2000)
  assert.equal(getGroupCommitmentById(gcTwo)?.status, 'cancelled')
  assert.equal(sTwo.goals.find((g) => g.id === g1.id)!.status, 'confirmed')

  // 6) all_or_nothing: exit before completing personal part fails the group commitment immediately
  const sStrict = empty()
  const [sa, sb, sc] = makeUsers(['SA', 'SB', 'SC'])
  sStrict.users = [sa, sb, sc]
  perform(sStrict, sa, 'test', { action: 'party', name: 'AllOrNothingExit' }, baseNow)
  const codeStrict = view(sStrict, sa, undefined, baseNow).team?.code
  assert.ok(codeStrict, 'Party owner should see the active invitation')
  perform(sStrict, sb, 'test', { action: 'enter', code: codeStrict }, baseNow)
  perform(sStrict, sc, 'test', { action: 'enter', code: codeStrict }, baseNow)
  const gcStrict = perform(
    sStrict,
    sa,
    'test',
    {
      action: 'groupCommitmentCreate',
      title: 'Ни шагу назад',
      criteria: 'Выполнить всем',
      proofType: 'text',
      category: 'Работа',
      dueAt: baseNow + 2 * day,
      zone: 'Asia/Almaty',
      successPolicy: 'all_or_nothing',
    },
    baseNow,
  ) as string
  const gSa = view(sStrict, sa).mine[0]
  finishWithFriend(perform,sStrict,sa,gSa.id,baseNow + 1000)
  perform(sStrict, sb, 'test', { action: 'leave' }, baseNow + 2000)
  assert.equal(getGroupCommitmentById(gcStrict)?.status, 'failed')
  assert.equal(sStrict.goals.find((g) => g.id === gSa.id)!.status, 'confirmed')
})

test('Напоминание отстающим в пати ограничено 1 разом в сутки на человека', () => {
  const s = empty()
  const todayNow = Date.now()
  const [a, b, c] = makeUsers(['NA', 'NB', 'NC'], todayNow)
  s.users = [a, b, c]
  perform(s, a, 'test', { action: 'party', name: 'NudgeParty' }, todayNow)
  const code = view(s, a, undefined, todayNow).team?.code
  assert.ok(code, 'Party owner should see the active invitation')
  perform(s, b, 'test', { action: 'enter', code }, todayNow)
  perform(s, c, 'test', { action: 'enter', code }, todayNow)
  const gcId = perform(
    s,
    a,
    'test',
    {
      action: 'groupCommitmentCreate',
      title: 'Ежедневный шаг',
      criteria: 'Выполнить в срок',
      proofType: 'text',
      category: 'Личное',
      dueAt: todayNow + 4 * day,
      zone: 'Asia/Almaty',
    },
    todayNow,
  ) as string

  perform(s, a, 'test', { action: 'groupNudge', id: gcId, user: b.id }, todayNow)
  assert.ok(b.alerts.some((al) => al.body.includes('напоминает о совместном обязательстве')))
  assert.equal(
    view(s, c).groupCommitments![0].participants.find((p) => p.user.id === b.id)?.nudgedToday,
    true,
  )
  // Second nudge same day (even by another member C) is blocked
  assert.throws(
    () => perform(s, c, 'test', { action: 'groupNudge', id: gcId, user: b.id }, todayNow + 60_000),
    {
      statusCode: 400,
    },
  )
  // Next day succeeds
  assert.doesNotThrow(() =>
    perform(s, c, 'test', { action: 'groupNudge', id: gcId, user: b.id }, todayNow + day),
  )
})

test('Self Verify (ff_self_verify): флаг, дедлайн, опциональное доказательство, запрет отмены и только free', () => {
  const s = empty()
  const [u] = makeUsers(['SelfUser'])
  s.users = [u]

  // Legacy self-verified contracts keep their original terms.
  const createFree = (dueOffset: number, time = baseNow) => {
    const id=perform(
      s,
      u,
      'test',
      {
        action: 'activate',
        accept: true,
        terms: {
          title: 'Личная цель',
          result: 'Сделать план',
          proof: 'text',
          category: 'Личное',
          due: time + dueOffset,
          shared: false,
          mode: 'free',
          zone: u.zone,
        },
      },
      time,
    ) as string

    const old=s.goals.find(g=>g.id===id)!
    assert.equal(old.mode,'social')
    old.mode='free'
    old.verificationMethod='self'
    delete old.invite
    return id
  }
  // Disabled when ff_self_verify is OFF for user
  setUserFeatureOverride(u.id, 'ff_self_verify', false)
  const gOffId = createFree(2 * hour)
  const gOff = view(s, u).mine.find((g) => g.id === gOffId)!
  assert.throws(
    () => perform(s, u, 'test', { action: 'selfVerify', id: gOff.id, version: gOff.version }, baseNow),
    {
      statusCode: 403,
    },
  )

  // Enable ff_self_verify
  setUserFeatureOverride(u.id, 'ff_self_verify', true)

  // Reject after deadline
  assert.throws(
    () =>
      perform(s, u, 'test', { action: 'selfVerify', id: gOff.id, version: gOff.version }, gOff.due + 1),
    { statusCode: 400 },
  )

  // Succeed without proof before deadline, irreversible once confirmed
  perform(
    s,
    u,
    'test',
    { action: 'selfVerify', id: gOff.id, version: gOff.version, note: 'Готово в блокноте' },
    baseNow + 1000,
  )
  const confirmed = s.goals.find((g) => g.id === gOff.id)!
  assert.equal(confirmed.status, 'confirmed')
  assert.equal(confirmed.verified, 'self')
  assert.equal(confirmed.verificationMethod, 'self')
  assert.equal(confirmed.submissions.length, 0)
  assert.throws(() =>
    perform(
      s,
      u,
      'test',
      { action: 'cancel', id: confirmed.id, version: confirmed.version },
      baseNow + 2000,
    ),
  )

  // Succeed with optional proof
  const gOptId = createFree(3 * hour, baseNow + 2000)
  const gOpt = s.goals.find((g) => g.id === gOptId)!
  perform(
    s,
    u,
    'test',
    {
      action: 'selfVerify',
      id: gOpt.id,
      version: gOpt.version,
      report: { text: 'Краткий итог', links: [], files: [] },
    },
    baseNow + 3000,
  )
  assert.equal(gOpt.submissions.length, 1)

  // Reject on financial commitmentMode
  const gFinId = createFree(4 * hour, baseNow + 4000)
  const gFin = s.goals.find((g) => g.id === gFinId)!
  gFin.commitmentMode = 'financial'
  assert.throws(
    () =>
      perform(
        s,
        u,
        'test',
        { action: 'selfVerify', id: gFin.id, version: gFin.version },
        baseNow + 4500,
      ),
    { statusCode: 400 },
  )
})

test('Accountability Partner: назначение, видимость, комментарий, конфликт интересов, выход и блокировка', () => {
  const s = empty()
  const [alice, bob, carol] = makeUsers(['AliceP', 'BobP', 'CarolP'])
  s.users = [alice, bob, carol]

  // Request & accept partnership; pending secondary request is auto-cleared on activation
  perform(s, alice, 'test', { action: 'partnerRequest', user: bob.id }, baseNow)
  perform(s, carol, 'test', { action: 'partnerRequest', user: alice.id }, baseNow + 100)
  const alicePending = view(s, bob).partner!.pending[0]
  perform(
    s,
    bob,
    'test',
    { action: 'partnerRespond', id: alicePending.id, decision: 'accept' },
    baseNow + 1000,
  )
  assert.equal(view(s, carol).partner!.pending.length, 0)
  assert.throws(
    () => perform(s, carol, 'test', { action: 'partnerRequest', user: alice.id }, baseNow + 1500),
    { statusCode: 400 },
  )

  // Active partner visible
  assert.equal(view(s, alice).partner?.active?.partner.id, bob.id)

  // Partner sees visibility='partner' goal, does NOT see 'private' goal
  perform(
    s,
    alice,
    'test',
    {
      action: 'activate',
      accept: true,
      terms: {
        title: 'Секретная',
        result: 'Только мне',
        proof: 'text',
        category: 'Личное',
        due: baseNow + 3 * hour,
        shared: false,
        mode: 'free',
        zone: alice.zone,
        visibility: 'private',
      },
    },
    baseNow + 2000,
  )
  const partnerGoalId = perform(
    s,
    alice,
    'test',
    {
      action: 'activate',
      accept: true,
      assignPartner: true,
      terms: {
        title: 'Совместная дисциплина',
        result: 'Скрипт отчёта',
        proof: 'text',
        category: 'Работа',
        due: baseNow + 4 * hour,
        shared: false,
        mode: 'social',
        zone: alice.zone,
        visibility: 'partner',
      },
    },
    baseNow + 3000,
  ) as string

  const bobPartnerState = view(s, bob).partner!.active!
  assert.equal(bobPartnerState.sharedCommitments.length, 1)
  assert.equal(bobPartnerState.sharedCommitments[0].id, partnerGoalId)

  // Submit & partner confirms within <10s with comment -> CoI flag audited, verified='partner', comment saved
  const pg = s.goals.find((g) => g.id === partnerGoalId)!
  perform(
    s,
    alice,
    'test',
    {
      action: 'submit',
      id: pg.id,
      version: pg.version,
      report: { text: 'Сделано', links: [], files: [] },
    },
    baseNow + 4000,
  )
  perform(
    s,
    bob,
    'test',
    { action: 'review', id: pg.id, version: pg.version, decision: 'yes', comment: 'Отличный темп!' },
    baseNow + 6000,
  )
  assert.equal(pg.verified, 'partner')
  assert.equal(pg.verifiedComment, 'Отличный темп!')
  assert.ok(s.logs.some((l) => l.action === 'Сигнал конфликта интересов' && l.target === pg.id))

  // Another partner-assigned goal is still open when partner exits -> fallback + neutral notification
  const openPartnerGoalId = perform(
    s,
    alice,
    'test',
    {
      action: 'activate',
      accept: true,
      assignPartner: true,
      terms: {
        title: 'Вторая для партнёра',
        result: 'Отчёт о пробежке',
        proof: 'text',
        category: 'Спорт',
        due: baseNow + 5 * hour,
        shared: false,
        mode: 'social',
        zone: alice.zone,
      },
    },
    baseNow + 7000,
  ) as string
  perform(s, bob, 'test', { action: 'partnerEnd' }, baseNow + 8000)
  assert.equal(view(s, alice).partner?.active, undefined)
  assert.ok(alice.alerts.some((a) => a.body.includes('завершил(а) режим партнёра')))
  const openG = s.goals.find((g) => g.id === openPartnerGoalId)!
  assert.equal(openG.friend, undefined)
  assert.equal(openG.fallback, 'Партнёрство завершено')

  // Partner invite + userBlock teardown
  const inv = perform(
    s,
    alice,
    'test',
    { action: 'inviteCreate', kind: 'partner', maxUses: 1 },
    baseNow + 9000,
  ) as { code: string }
  perform(s, carol, 'test', { action: 'inviteAccept', code: inv.code }, baseNow + 10000)
  assert.equal(view(s, alice).partner?.active?.partner.id, carol.id)
  perform(s, alice, 'test', { action: 'userBlock', user: carol.id }, baseNow + 11000)
  assert.equal(view(s, alice).partner?.active, undefined)

  // Admin metrics include Step 3 cohorts cleanly
  const adminUser = { ...alice, admin: true }
  const av = adminView(s, adminUser)
  assert.ok('Пати · в срок' in av.metrics)
  assert.ok('Самопроверка (self)' in av.metrics)
  assert.ok('Активные партнёрства' in av.metrics)
})

test('HTTP E2E: диплинки в контекст группового обязательства, hideFailures в пати и аналитика в SQLite', async () => {
  await startServer()
  const a = await registerHttpUser('step3_a', 'Алия')
  const b = await registerHttpUser('step3_b', 'Болат')
  const c = await registerHttpUser('step3_c', 'Санат')

  // C enables hideFailures in privacy
  assert.equal(
    (
      await httpReq(
        'do',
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
        c.cookie,
      )
    ).status,
    200,
  )

  // A creates party + draft group commitment + contextual invite link
  assert.equal((await httpReq('do', { action: 'party', name: 'E2E Пати' }, a.cookie)).status, 200)
  const gcCreate = await httpReq(
    'do',
    {
      action: 'groupCommitmentCreate',
      title: 'Недельный спринт',
      criteria: 'Сделать 5 упражнений и отметить выполнение',
      proofType: 'text',
      category: 'Спорт',
      dueAt: Date.now() + 7200000,
      zone: 'Asia/Almaty',
      successMode: 'individual',
      activateNow: false,
    },
    a.cookie,
  )
  assert.equal(gcCreate.status, 200)
  const gcId = gcCreate.body.created as string

  const invRes = await httpReq(
    'do',
    { action: 'inviteCreate', kind: 'group_commitment', targetId: gcId, maxUses: 4 },
    a.cookie,
  )
  assert.equal(invRes.status, 200)
  const code = invRes.body.created.code

  // B opens deep link -> preview directly points to group_commitment & partyId
  const bPreview = await httpReq('state?join=' + code, undefined, b.cookie)
  assert.equal(bPreview.body.pending.kind, 'group_commitment')
  assert.equal(bPreview.body.pending.targetId, gcId)
  assert.ok(bPreview.body.pending.partyId)

  // B accepts invite -> immediately joins party & sees group commitment; C also joins via invite
  assert.equal((await httpReq('do', { action: 'inviteAccept', code }, b.cookie)).status, 200)
  assert.equal((await httpReq('do', { action: 'inviteAccept', code }, c.cookie)).status, 200)

  const bAfterJoin = (await httpReq('state', undefined, b.cookie)).body
  assert.equal(bAfterJoin.groupCommitments.length, 1)
  assert.equal(bAfterJoin.groupCommitments[0].participants.length, 3)

  // Activate group commitment
  assert.equal(
    (await httpReq('do', { action: 'groupCommitmentActivate', id: gcId }, a.cookie)).status,
    200,
  )

  // B reviews A's proof, C cancels personal goal (mapped to failed/hidden)
  const aGoal = (await httpReq('state', undefined, a.cookie)).body.mine.find(
    (g: any) => g.groupCommitmentId === gcId,
  )
  assert.equal((await httpReq('do',{action:'selfVerify',id:aGoal.id,version:aGoal.version},a.cookie)).status,400)
  assert.equal((await httpReq('do',{action:'enter',code:aGoal.invite},b.cookie)).status,200)
  const current=async()=> (await httpReq('state',undefined,a.cookie)).body.mine.find((g:any)=>g.id===aGoal.id)
  for (const [cookie,body] of [[a.cookie,{action:'assign'}],[a.cookie,{action:'submit',report:{text:'Отчёт участника',files:[],links:[]}}],[b.cookie,{action:'review',decision:'yes'}]] as const) {
    assert.equal((await httpReq('do',{...body,id:aGoal.id,version:(await current()).version},cookie)).status,200)
  }
  const cGoal = (await httpReq('state', undefined, c.cookie)).body.mine.find(
    (g: any) => g.groupCommitmentId === gcId,
  )
  assert.equal(
    (await httpReq('do', { action: 'cancel', id: cGoal.id, version: cGoal.version }, c.cookie)).status,
    200,
  )

  // A views group commitment -> C's failed status is masked as 'unmarked' by Policy hideFailures
  const aPartyAfter = (await httpReq('state', undefined, a.cookie)).body
  const cPartForA = aPartyAfter.groupCommitments[0].participants.find(
    (p: any) => p.user.id === c.state.me.id,
  )
  assert.equal(cPartForA.status, 'unmarked')

  // Verify analytics separation in SQLite events
  const ro = new DatabaseSync(join(httpDir, 'ant.sqlite'), { readOnly: true })
  try {
    const completedRows = ro
      .prepare("SELECT props FROM events WHERE name='contract_completed'")
      .all() as { props: string }[]
    assert.ok(completedRows.length >= 1)
    const parsed = JSON.parse(completedRows[0].props)
    assert.equal(parsed.verificationMethod, 'friend')
    assert.equal(parsed.independentVerification, true)
    assert.equal(parsed.hasEvidence, true)
    const proofFileCheck = readFileSync('shared.ts', 'utf8')
    assert.ok(proofFileCheck.includes('GroupCommitmentView'))
  } finally {
    ro.close()
  }
})
