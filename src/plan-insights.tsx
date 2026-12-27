import { useState } from 'react'
import { Sparkles } from 'lucide-react'
import { AntArrowUpRight as ArrowUpRight } from './ant-icons'
import { tr } from './language'
import type { Props } from './ui'
import type { Performance } from '../shared'

const total = (v: Performance) => v.done + v.failed
const rate = (v: Performance) => (total(v) ? Math.round((100 * v.done) / total(v)) : null)
function Metric({ label, v }: { label: string; v: Performance }) {
  const n = rate(v)
  return (
    <div className="rateLine">
      <div>
        <span>{label}</span>
        <strong>{n === null ? '—' : v.done + ' / ' + total(v) + ' · ' + n + '%'}</strong>
      </div>
      <div className="bar">
        <i style={{ width: (n ?? 0) + '%' }} />
      </div>
    </div>
  )
}

// A small on-device nearest-example classifier. Questions and reports never leave the app.
const examples = {
  start: [
    'как начать задачу',
    'что делать сейчас',
    'прокрастинация',
    'не знаю с чего начать',
    'how do i start',
    'what should i do',
    'қалай бастаймын',
    'неден бастау',
  ],
  deadline: [
    'когда дедлайн',
    'успеть в срок',
    'скоро срок',
    'опаздываю',
    'не успеваю',
    'deadline',
    'how much time',
    'мерзім',
    'үлгермеймін',
  ],
  habit: [
    'моя статистика',
    'почему я срываю цели',
    'прогресс',
    'мои слабые места',
    'как улучшить результат',
    'progress',
    'improve results',
    'my habits',
    'әдет',
    'нәтиже',
  ],
}
function chunks(q: string) {
  const s =
    ' ' +
    q
      .toLowerCase()
      .replace(/[^\p{L}\p{N}]+/gu, ' ')
      .trim() +
    ' '
  return new Set(Array.from({ length: Math.max(0, s.length - 2) }, (_, i) => s.slice(i, i + 3)))
}
type Intent = keyof typeof examples
const samples = (Object.keys(examples) as Intent[]).flatMap((k) =>
  examples[k].map((e) => ({ intent: k, set: chunks(e) })),
)
export function classify(q: string): Intent | 'unknown' {
  const query = chunks(q)
  let score = 0.15,
    chosen: Intent | 'unknown' = 'unknown'
  for (const { intent, set } of samples) {
    const sim = [...set].filter((x) => query.has(x)).length / Math.sqrt(query.size * set.size)
    if (sim > score) {
      score = sim
      chosen = intent
    }
  }
  return chosen
}
export function Insights({ props, team }: { props: Props; team: boolean }) {
  const { d, run, now, open } = props
  const [name, setName] = useState(d.team?.name ?? '')
  const [question, ask] = useState('')
  const [intent, pick] = useState<Intent | 'unknown'>('start')
  const v = d.insights
  const plans = (
    <button
      type="button"
      className="secondary wide"
      onClick={() => open('plans', team ? 'party' : 'pro')}
    >
      {tr('Тарифы ANT')}
    </button>
  )
  if (!v || (team && d.access?.plan !== 'party')) return plans
  if (team) {
    const p = v.team
    if (!d.team || !p)
      return (
        <div className="stack">
          <p>{tr('Создайте пати, чтобы увидеть командную аналитику.')}</p>
          <button className="primary" type="button" onClick={() => open('partyCreate')}>
            {tr('Создать пати')}
          </button>
          {plans}
        </div>
      )
    return (
      <div className="stack plans" data-testid="team-insights">
        <h3>{d.team.name}</h3>
        <small>{tr('За 30 дней. Только видимые вам публикации и групповые цели.')}</small>
        <Metric label={tr('Закрытые цели')} v={p} />
        <div className="planStats">
          {[
            [tr('Активные авторы'), p.contributors + ' / ' + p.members],
            [tr('В работе'), p.active],
            [tr('Успешные групповые цели'), p.groupDone + ' / ' + p.groupTotal],
            [tr('Активные челленджи'), p.challenges],
          ].map(([k, val]) => (
            <div key={k}>
              <small>{k}</small>
              <b>{val}</b>
            </div>
          ))}
        </div>
        {d.team.owner === d.me.id && (
          <>
            <form
              className="stack"
              onSubmit={async (e) => {
                e.preventDefault()
                await run(
                  { action: 'partyRename', id: d.team!.id, name: name.trim() },
                  tr('Изменения сохранены'),
                  true,
                )
              }}
            >
              <label>
                {tr('Название пати')}
                <input value={name} maxLength={48} required onChange={(e) => setName(e.target.value)} />
              </label>
              <button
                type="submit"
                className="secondary"
                disabled={!name.trim() || name.trim() === d.team.name}
              >
                {tr('Переименовать пати')}
              </button>
            </form>
            {d.features?.ff_challenges && (
              <button type="button" className="primary" onClick={() => open('challengeNew', 'party')}>
                {tr('Командный челлендж')} · 2–90 {tr('дней')}
              </button>
            )}
            <button type="button" className="secondary" onClick={() => open('members')}>
              {tr('Участники')}
            </button>
          </>
        )}
        {plans}
      </div>
    )
  }
  const next = v.next,
    g = d.mine.find((x) => x.id === next?.id)
  const weak = v.categories.filter((x) => x.failed > 0).sort((a, b) => b.failed - a.failed)[0]
  const similar = next?.similar
  const minutes = g ? Math.max(0, Math.ceil((g.due - now) / 60000)) : 0
  const advice =
    intent === 'unknown'
      ? tr('Я помогаю с первым шагом, дедлайном и привычками. Выберите тему ниже.')
      : intent === 'habit'
        ? weak
          ? tr(weak.label) +
            ' · ' +
            weak.failed +
            ' ' +
            tr('срывов за 30 дней. Попробуйте вдвое уменьшить следующую задачу в этой категории.')
          : tr('Закройте ещё одну цель в привычное время, чтобы сохранить ритм.')
        : !g
          ? tr('Начните с одной небольшой цели. Укажите результат, который можно показать другу.')
          : intent === 'deadline'
            ? minutes +
              ' ' +
              tr('мин') +
              ' · ' +
              (minutes <= 60
                ? tr('Соберите доказательство сейчас и проверьте формат отчёта.')
                : tr('Зарезервируйте последние 15 минут на отправку отчёта.'))
            : similar && total(similar) >= 3 && rate(similar)! < 60
              ? tr('У похожих целей часто срывался срок. Выделите 10 минут на черновик прямо сейчас.')
              : tr('Начните с 10 минут работы. Что можно подготовить для отчёта за это время?')
  return (
    <div className="stack plans" data-testid="plan-insights">
      <section className="tierCard stack">
        <div className="planName">
          <Sparkles size={18} /> {tr('ИИ-партнёр')}
        </div>
        {g && <b>{g.title}</b>}
        {similar && total(similar) > 0 && (
          <small>
            {tr('Похожие завершённые цели')} · {similar.done} / {total(similar)}
          </small>
        )}
        <p aria-live="polite">{advice}</p>
        <div className="planTopics">
          {(['start', 'deadline', 'habit'] as const).map((key, i) => (
            <button
              type="button"
              key={key}
              className="secondary"
              aria-pressed={intent === key}
              onClick={() => pick(key)}
            >
              {tr(['Первый шаг', 'Срок', 'Привычки'][i])}
            </button>
          ))}
        </div>
        <form
          className="planAsk"
          onSubmit={(e) => {
            e.preventDefault()
            pick(classify(question))
            ask('')
          }}
        >
          <input
            value={question}
            maxLength={240}
            aria-label={tr('Вопрос партнёру')}
            placeholder={tr('Как успеть в срок?')}
            onChange={(e) => ask(e.target.value)}
          />
          <button
            type="submit"
            className="primary"
            disabled={!question.trim()}
            aria-label={tr('Спросить')}
          >
            <ArrowUpRight size={16} />
          </button>
        </form>
        <small>
          {tr(
            'Локальная модель подбирает советы по теме вопроса и похожим целям. Текст вопроса остаётся на устройстве.',
          )}
        </small>
        <button
          className="secondary"
          type="button"
          onClick={() => (g ? open('detail', g.id) : open('new'))}
        >
          {g ? tr('Открыть цель') : tr('Новое обязательство')}
        </button>
      </section>
      <h3>{tr('Доля выполненных целей')}</h3>
      <small>{tr('Из закрытых за период. Цели на проверке и открытые споры исключены.')}</small>
      <Metric label={tr('Последние 30 дней')} v={v.recent} />
      <Metric label={tr('Предыдущие 30 дней')} v={v.previous} />
      <Metric label={tr('Без ставки')} v={v.personal} />
      <Metric label={tr('Цена слова')} v={v.pledged} />
      {v.categories.filter(total).map((c) => (
        <Metric label={tr(c.label)} key={c.label} v={c} />
      ))}
      {v.leadMinutes !== null && (
        <p>
          {tr('Медианный запас до срока')} ·{' '}
          <b>
            {v.leadMinutes} {tr('мин')}
          </b>
        </p>
      )}
      {d.access?.plan === 'party' && (
        <button className="secondary" type="button" onClick={() => open('teamInsights')}>
          {tr('Командная аналитика')}
        </button>
      )}
      {plans}
    </div>
  )
}
