import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, existsSync, statSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hour, day, stats, week, type Alert } from '../shared.ts'
const root = mkdtempSync(join(tmpdir(), 'ant-rules-'))
process.env.ANT_DATA = root
const { empty, db } = await import('../server/db.ts')
const { perform, view, tick, adminView } = await import('../server/domain.ts')
after(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})
const t = Date.UTC(2026, 11, 20, 18, 0)
function fixture() {
  const s = empty()
  const [author, peer, admin] = ['author', 'peer', 'admin'].map((id) => ({
    id,
    admin: id === 'admin',
    name: id,
    login: id,
    created: t,
    alerts: [],
    zone: 'Asia/Almaty',
    reporting: 'Asia/Almaty',
    quiet: '22:00',
    endQuiet: '09:00',
    reminders: true,
  }))
  s.users = [author, peer, admin]
  const terms = {
    title: 'Тест',
    result: 'Написать план',
    proof: 'text',
    category: 'Учёба',
    due: t + hour,
    shared: false,
    mode: 'social',
    zone: author.zone,
  }
  const start = () => perform(s, author, 'test', { action: 'activate', terms, accept: true }, t)
  start()
  const g = s.goals[0]
  const act = (action: string, data = {}, user = author, time = t) =>
    perform(s, user, 'test', { action, id: g.id, version: g.version, ...data }, time)
  const assign = () => {
    act('enter', { code: g.invite }, peer)
    act('assign')
  }
  const report = { text: 'Готовый план', files: [], links: [] }
  return { g, s, author, admin, peer, act, report, assign, start }
}
test('Пауза не редактирует исходный срок и не может повторяться', () => {
  const { g, s, act } = fixture()
  act('pause')
  assert.equal(g.due, t + hour + day)
  assert.equal(g.original, t + hour)
  tick(s, t + day)
  assert.equal(g.status, 'active')
  assert.throws(() => act('pause'))
  tick(s, g.due)
  assert.equal(g.status, 'active')
  tick(s, g.due + 1)
  assert.equal(g.outcome, 'missed')
})
test('Срок включителен, при молчании можно назначить нового друга. Зачёт в исходной неделе', () => {
  const { g, s, act, report, peer, author, admin, assign } = fixture()
  assign()
  act('submit', { report }, author, g.due)
  tick(s, g.due + day)
  assert.equal(g.status, 'submitted')
  assert.equal(view(s, peer).reviews.length, 0)
  assert.throws(() => act('review', { decision: 'yes' }, peer))
  assert.throws(()=>act('review',{decision:'yes'},admin,g.due+day))
  const next={...peer,id:'next-peer',alerts:[]}
  s.users.push(next)
  act('requestReviewer',{},author,g.due+day+1)
  act('enter',{code:g.invite},next,g.due+day+2)
  act('assign',{},author,g.due+day+3)
  tick(s,g.due+day+4)
  act('review',{decision:'yes'},next,g.due+day+5)
  assert.equal(g.verified,'peer')
  assert.equal(g.acceptedAt, g.due)
  assert.equal(stats([g], author.zone, g.due + day).rate, 100)
  assert.equal(week(g.acceptedAt!), week(g.due))
})
test('Самопроверка, чужая проверка, старые версии и двойное решение заблокированы', () => {
  const { g, act, report, peer, admin, assign } = fixture()
  assert.throws(() => act('enter', { code: g.invite }))
  assign()
  act('submit', { report })
  const stale = g.version
  act('submit', { report })
  for (const actor of [undefined, admin]) assert.throws(() => act('review', { decision: 'yes' }, actor))
  assert.throws(() => act('review', { decision: 'yes', version: stale }, peer))
  act('review', { decision: 'yes' }, peer)
  assert.throws(() => act('review', { decision: 'yes' }, peer))
})
test('Нет заднего числа для пропуска и нет повторной апелляции', () => {
  const { g, s, act, report, admin, peer, assign } = fixture()
  assign()
  tick(s, g.due + 1)
  assert.throws(() => act('appeal', { report }, undefined, g.failedAt! + 2 * day))
  act('appeal', { report }, undefined, g.due + hour)
  assert.throws(() => act('resolve', { reason: 'Принято', decision: 'yes' }, admin, g.due + hour))
  assert.throws(()=>act('resolve',{reason:'Нет отчёта',decision:'no'},admin,g.due+hour))
  act('resolve', { reason: 'Нет отчёта', decision: 'no' }, peer, g.due + hour)
  assert.throws(() => act('appeal', { report }, undefined, g.due + hour))
})
test('Лимит открытых обязательств и продление при отмене', () => {
  const { act, start } = fixture()
  start()
  start()
  assert.throws(start)
  act('cancel')
  assert.doesNotThrow(start)
})
test('Напоминания однократны, пропускаются ночью и после подачи', () => {
  const { s, g, author, act, report } = fixture()
  tick(s, g.due - 14 * 60000)
  assert.equal(author.alerts.length, 0)
  author.quiet = '00:00'
  author.endQuiet = '00:00'
  tick(s, g.due - 14 * 60000)
  tick(s, g.due - 12 * 60000)
  assert.equal(author.alerts.length, 1)
  act('submit', { report })
  tick(s, g.due - 60000)
  assert.equal(s.users[0].alerts.filter((a) => a.body.startsWith('Напоминание')).length, 1)
})

test('Удаление аккаунта с коротким именем не удаляет чужие уведомления и сохраняет историю peer-проверок', () => {
  const { g, s, act, report, author, peer, assign } = fixture()
  author.name = 'А'
  assign()
  act('submit', { report })
  act('review', { decision: 'yes' }, peer)
  const third = { ...author, id: 'third', login: 'third', name: 'Анна', alerts: [] as Alert[] }
  s.users.push(third)
  third.alerts.push({ id: 'keep1', at: t, body: 'Анна теперь в пати' })
  third.alerts.push({ id: 'keep2', at: t, body: 'Напоминание · Пробежать 5 км' })
  const closedPeerGoal = g
  const { g: openPeerGoal } = (() => {
    const start = () =>
      perform(
        s,
        third,
        'test',
        {
          action: 'activate',
          accept: true,
          terms: {
            title: 'Вторая цель',
            result: 'Описание результата',
            proof: 'text',
            category: 'Личное',
            due: t + 2 * hour,
            shared: false,
            mode: 'social',
            zone: third.zone,
          },
        },
        t,
      )
    start()
    const g2 = s.goals[0]
    perform(s, author, 'test', { action: 'enter', code: g2.invite }, t)
    perform(s, third, 'test', { action: 'assign', id: g2.id, version: g2.version }, t)
    return { g: g2 }
  })()
  perform(s, author, 'test', { action: 'delete', accept: true }, t)
  assert(third.alerts.some((a) => a.id === 'keep1'))
  assert(third.alerts.some((a) => a.id === 'keep2'))
  assert.equal(third.alerts.length, 3)
  assert.equal(openPeerGoal.friend, undefined)
  assert.equal(openPeerGoal.fallback, 'Проверяющий удалил аккаунт')
  assert.equal(
    s.goals.some((x) => x.id === closedPeerGoal.id),
    false,
  )
  assert.equal(
    s.users.some((u) => u.id === 'author'),
    false,
  )
})
test('Закрытый peer-контракт сохраняет отметку удалённого проверяющего при удалении друга', () => {
  const { g, s, act, report, peer, assign } = fixture()
  assign()
  act('submit', { report })
  act('review', { decision: 'yes' }, peer)
  perform(s, peer, 'test', { action: 'delete', accept: true }, t)
  assert.equal(g.verified, 'peer')
  assert.equal(g.friend, peer.id)
  const visible = view(s, s.users[0]).mine.find((x) => x.id === g.id)!
  assert.equal(visible.reviewer?.name, 'Участник удалён')
})
test('Только друг уточняет, отклоняет и пересматривает отчёт',()=>{
  const {g,s,act,report,peer,admin,assign}=fixture()
  assign()
  act('submit',{report})
  assert.throws(()=>act('review',{decision:'update',reason:'Больше данных'},admin))
  act('review',{decision:'update',reason:'Укажите дату'},peer)
  assert.equal(g.requested,true)
  act('submit',{report:{...report,text:'План и дата'}})
  assert.equal(g.requested,false)
  act('review',{decision:'no',reason:'Нет раздела'},peer)
  act('appeal',{report})
  assert.equal(view(s,peer).reviews[0].appeal?.text, report.text)
  assert.throws(()=>act('resolve',{decision:'yes',reason:'Принимаю'},admin))
  act('resolve',{decision:'yes',reason:'Раздел найден'},peer)
  assert.equal(g.status,'confirmed')
  assert.equal(g.outcome,undefined)
  assert.throws(()=>act('fraud',{reason:'Нарушение'},admin))
  assert.throws(()=>act('void',{reason:'Ошибка'},admin))
})
test('Приоритет напоминаний сортирует проверки друга по сроку проверки, а не по due цели', () => {
  const s = empty()
  const baseUser = {
    name: 'U',
    login: 'u',
    created: t - 5 * day,
    alerts: [],
    zone: 'Asia/Almaty',
    reporting: 'Asia/Almaty',
    quiet: '00:00',
    endQuiet: '00:00',
    reminders: true,
  }
  const u1 = { ...baseUser, id: 'u1', login: 'u1', alerts: [] as Alert[] }
  const u2 = { ...baseUser, id: 'u2', login: 'u2', alerts: [] as Alert[] }
  s.users = [u1, u2]
  // 3 personal active goals due in 3 days (none within reminder window yet, or 1 due in 23h)
  for (let i = 0; i < 3; i++) {
    perform(
      s,
      u1,
      'test',
      {
        action: 'activate',
        accept: true,
        terms: {
          title: 'Личная ' + i,
          result: 'Результат',
          proof: 'text',
          category: 'Личное',
          due: t + (22 + i) * hour,
          shared: false,
          mode: 'free',
          zone: u1.zone,
        },
      },
      t - 2 * day,
    )
  }
  // Friend goal submitted at t, due in 5 days -> review deadline is t + 24h (sooner than 23h? Let's make review submitted at t - 12h so review deadline is t + 12h!)
  perform(
    s,
    u2,
    'test',
    {
      action: 'activate',
      accept: true,
      terms: {
        title: 'Цель друга',
        result: 'Результат друга',
        proof: 'text',
        category: 'Работа',
        due: t + 5 * day,
        shared: false,
        mode: 'social',
        zone: u2.zone,
      },
    },
    t - 15 * hour,
  )
  const fg = s.goals[0]
  perform(s, u1, 'test', { action: 'enter', code: fg.invite }, t - 14 * hour)
  perform(s, u2, 'test', { action: 'assign', id: fg.id, version: fg.version }, t - 14 * hour)
  perform(
    s,
    u2,
    'test',
    {
      action: 'submit',
      id: fg.id,
      version: fg.version,
      report: { text: 'Готово', files: [], links: [] },
    },
    t - 12 * hour,
  )
  // At t: friend review due is t + 12h (trigger 12h hit!). Personal goals due are t + 22h, 23h, 24h (trigger 24h hit!).
  // Total 4 candidates, daily quota is 3 -> friend review MUST be included!
  tick(s, t)
  const reminders = u1.alerts.filter((a) => a.body.startsWith('Напоминание'))
  assert.equal(reminders.length, 3)
  assert(reminders.some((a) => a.target === fg.id))
})
test('ANT Score, pending streak и пати: лимиты, реакции и метрики adminView', () => {
  const { s, author, peer, admin } = fixture()
  const baseNow = Date.now()
  s.goals = []
  for (let i = 0; i < 5; i++) {
    const due = baseNow - (5 - i) * day
    perform(
      s,
      author,
      'test',
      {
        action: 'activate',
        accept: true,
        terms: {
          title: 'Цель ' + i,
          result: 'План работы',
          proof: 'text',
          category: 'Учёба',
          due,
          shared: false,
          mode: 'free',
          zone: author.zone,
        },
      },
      due - 2 * hour,
    )
    const goal = s.goals[0]
    perform(s,peer,'test',{action:'enter',code:goal.invite},due-2*hour+1)
    perform(s,author,'test',{action:'assign',id:goal.id,version:goal.version},due-2*hour+2)
    perform(
      s,
      author,
      'test',
      {
        action: 'submit',
        id: goal.id,
        version: goal.version,
        report: { text: 'OK', files: [], links: [] },
      },
      due - hour,
    )
    perform(
      s,
      peer,
      'test',
      { action: 'review', id: goal.id, version: goal.version, decision: 'yes' },
      due,
    )
  }
  const st = stats(s.goals, author.zone, baseNow)
  assert.equal(st.score, 100)
  assert.equal(st.streak, 5)
  assert.equal(st.bestStreak, 5)
  const av = adminView(s, admin)
  assert.equal(av.metrics['С другом · в срок'], '5 / 5 · 100%')
  assert.equal(av.metrics['Резервная проверка · в срок'], 'Нет данных')
  // Party creation, join, support, leave
  perform(s, author, 'test', { action: 'party', name: 'Команда' }, baseNow)
  const code = view(s, author).team!.code!
  perform(s, peer, 'test', { action: 'enter', code }, baseNow)
  const gid = s.goals[0].id
  perform(s, author, 'test', { action: 'visibility', id: gid, version: s.goals[0].version }, baseNow)
  perform(s, peer, 'test', { action: 'support', id: gid }, baseNow)
  assert.equal(view(s, peer).team!.feed[0].count, 1)
  perform(s, author, 'test', { action: 'visibility', id: gid, version: s.goals[0].version }, baseNow)
  assert.equal(s.parties[0].likes[gid], undefined)
})
test('stats() tracks bestStreak accurately when an older streak exceeds current streak', () => {
  const tz = 'Asia/Almaty'
  const base = Date.UTC(2026, 11, 10, 12)
  const mk = (daysAgo: number, status: 'confirmed' | 'failed') => {
    const due = base - daysAgo * day
    return {
      id: 'g-' + daysAgo,
      owner: 'u1',
      title: 'T',
      result: 'R',
      proof: 'text' as const,
      category: 'Личное',
      zone: tz,
      status,
      due,
      original: due,
      created: due - 4 * hour,
      changed: due - hour,
      version: 1,
      policy: 'v1',
      mode: 'free' as const,
      shared: false,
      audit: [],
      submissions: [],
      ...(status === 'confirmed' ? { acceptedAt: due - hour } : { failedAt: due, resolved: due }),
    }
  }
  const list = [
    mk(5, 'confirmed'),
    mk(4, 'confirmed'),
    mk(3, 'confirmed'),
    mk(2, 'failed'),
    mk(1, 'confirmed'),
  ]
  const st = stats(list, tz, base)
  assert.equal(st.streak, 1)
  assert.equal(st.bestStreak, 3)
})
test('ANT_KEY_FILE размещает secret.key отдельно от ANT_DATA и сохраняет подпись токенов', () => {
  const dataDir = mkdtempSync(join(tmpdir(), 'ant-key-data-'))
  const keyDir = mkdtempSync(join(tmpdir(), 'ant-key-secret-'))
  const keyFile = join(keyDir, 'nested', 'custom.key')
  try {
    execFileSync(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `import assert from 'node:assert/strict';
const { signToken, verifyToken, db } = await import('./server/db.ts');
const tok = signToken('probe-123');
assert.equal(verifyToken('probe-123', tok), true);
assert.equal(verifyToken('probe-124', tok), false);
db.close();`,
      ],
      {
        env: { ...process.env, ANT_DATA: dataDir, ANT_KEY_FILE: keyFile },
      },
    )
    assert.equal(existsSync(keyFile), true)
    assert.equal(statSync(keyFile).size, 32)
    assert.equal(existsSync(join(dataDir, 'secret.key')), false)
  } finally {
    rmSync(dataDir, { recursive: true, force: true })
    rmSync(keyDir, { recursive: true, force: true })
  }
})
