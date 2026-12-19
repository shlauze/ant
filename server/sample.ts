import { id as randomId, sha, empty } from './db.ts'
import { day, hour, type Goal, type State } from '../shared.ts'
export function sample(t: number, seed?: string) {
  let seq = 0
  const nextId = (fixed?: string) =>
    fixed ||
    (seed
      ? Buffer.from(sha(seed + ':' + seq++), 'hex')
          .subarray(0, 18)
          .toString('base64url')
      : randomId())
  const s = empty()
  s.users = ['Бауыржан', 'Аблай', 'Алина', 'Данияр', 'Айша'].map((name, avatar) => ({
    id: avatar === 0 && seed ? seed : nextId(),
    avatar,
    name,
    demo: true,
    login: '',
    zone: 'Asia/Almaty',
    reporting: 'Asia/Almaty',
    quiet: '22:00',
    endQuiet: '09:00',
    reminders: true,
    created: t - 20 * day,
    alerts: [],
  }))
  const [me, peer] = s.users
  const team = {
    name: 'Делаем вместе',
    id: nextId(),
    members: s.users.map((u) => u.id),
    owner: me.id,
    code: nextId(),
    expires: t + 7 * day,
    likes: {},
  }
  s.parties.push(team)
  function goal(
    i: number,
    title: string,
    due: number,
    status: State,
    category: string,
    friend?: string,
  ): Goal {
    const created = due - 8 * hour,
      at = due - hour,
      submitted = status === 'submitted' || status === 'confirmed'
    const owner = s.users[i].id
    const g: Goal = {
      id: nextId(),
      owner,
      title,
      result: title,
      proof: 'text',
      category,
      zone: me.zone,
      status,
      due,
      original: due,
      created,
      changed: submitted ? at : created,
      version: 1,
      policy: 'v1',
      mode: friend ? 'social' : 'free',
      friend,
      shared: false,
      audit: [{ by: owner, what: 'Обязательство начато', at: created }],
      submissions: submitted
        ? [{ sample: true, at, text: 'Работа выполнена по условиям.', links: [], files: [] }]
        : [],
    }
    if (status === 'confirmed') {
      g.acceptedAt = at
      g.verified = 'moderator'
    }
    if (status === 'failed') {
      g.outcome = 'missed'
      g.failedAt = due
      g.changed = due
      g.reason = 'Пропущен срок'
    }
    s.goals.push(g)
    return g
  }
  const a = goal(0, 'Закончить отчёт', t + 9300_000, 'active', 'Работа', peer.id)
  a.proof = 'pdf'
  a.result = 'Подготовить отчёт в формате PDF, минимум 5 страниц.'
  goal(0, 'Пробежать 5 км', t + 14 * hour, 'active', 'Спорт').proof = 'photo'
  goal(0, 'Разобрать конспекты', t + 29 * hour, 'active', 'Учёба', peer.id)
  const names = [
    'Разобрать почту',
    'Закрыть спринт',
    'Сделать растяжку',
    'Прочитать главу',
    'Составить план',
    'Подготовить презентацию',
    'Пройти урок',
    'Отправить резюме',
    'Провести тренировку',
    'Написать эссе',
    'Заполнить анкету',
    'Сдать практику',
    'Сделать зарядку',
    'Прочитать статью',
  ]
  names.forEach((title, i) =>
    goal(
      0,
      title,
      t - (i + 1) * day,
      i === 7 || i === 10 ? 'failed' : 'confirmed',
      ['Личное', 'Работа', 'Спорт', 'Учёба'][i % 4],
    ),
  )
  const check = goal(1, 'Подготовить план проекта', t + hour - 5 * 60000, 'submitted', 'Работа', me.id)
  check.result = 'Описать 3 этапа запуска проекта.'
  check.submissions[0].text =
    '1. Интервью с участниками. 2. Разработка и проверка прототипа. 3. Пилот и сбор обратной связи.'
  const items = [
    check,
    goal(2, 'Английский', t - 45 * 60000, 'confirmed', 'Учёба'),
    goal(3, 'Утренняя пробежка', t - 2 * hour, 'confirmed', 'Спорт'),
    goal(4, 'Практика по дизайну', t + 6 * hour, 'active', 'Учёба'),
  ]
  for (let i = 0; i < 8; i++)
    items.push(goal((i % 4) + 1, names[i], t - (i + 1) * day, i < 6 ? 'confirmed' : 'failed', 'Личное'))
  for (const g of items) {
    g.group = team.id
    g.shared = true
  }
  me.alerts.push(
    { id: nextId(), at: check.changed, body: 'Аблай отправил отчёт на проверку', target: check.id },
    { id: nextId(), at: t - hour, body: 'Вы держите слово 7 дней подряд!' },
  )
  return s
}
