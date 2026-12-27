import { StreakProgress, MilestoneVisual } from './open-ui-patterns'
import { useState } from 'react'
import { Snowflake, Sparkles } from 'lucide-react'
import { AntStreak as Flame } from './ant-icons'
import { STREAK_MILESTONES } from '../shared'
import { Sheet, type Props } from './ui'
import { tr } from './language'

export function StreakCard({ props }: { props: Props }) {
  const { d, run } = props
  const s = d.streaks?.overall
  if (!s) return null

  const canFreezeToday = !s.activeToday && !s.frozenToday && s.weeklyFreezeAvailable && s.current > 0

  return (
    <section className="panel pad stack top">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <h2>{tr('Серия дней')}</h2>
        <span className="pill">
          <Flame size={14} />
          {s.current} · {tr('Лучшая')}: {s.best}
        </span>
      </div>
      <p>
        {s.activeToday
          ? tr('Сегодняшний день уже засчитан в серию.')
          : s.frozenToday
            ? tr('На сегодня включена еженедельная заморозка.')
            : s.canRescueYesterday
              ? tr('Вчерашний день можно сохранить еженедельной заморозкой (1 раз в неделю).')
              : tr(
                  'Подтвердите обязательство или отметьтесь в челлендже сегодня, чтобы продолжить серию.',
                )}
      </p>
      {s.nextMilestone != null && (
        <StreakProgress current={s.current} target={s.nextMilestone} label={tr('Следующая веха')} />
      )}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <small>
          <Snowflake size={14} />{' '}
          {s.weeklyFreezeAvailable
            ? tr('Доступна 1 заморозка на эту неделю')
            : tr('Заморозка на этой неделе уже использована')}
        </small>
      </div>
      <div className="row" style={{ flexWrap: 'wrap' }}>
        {STREAK_MILESTONES.map((m) => (
          <span
            key={m}
            className="pill"
            style={
              s.celebratedMilestones.includes(m) || s.best >= m
                ? { borderColor: 'var(--green)', color: 'var(--green)' }
                : undefined
            }
          >
            {m}d
          </span>
        ))}
      </div>
      {(s.canRescueYesterday || canFreezeToday) && (
        <button
          type="button"
          className="secondary"
          onClick={() => run({ action: 'streakFreeze' }, tr('Заморозка применена'), true)}
        >
          <Snowflake size={16} />
          {s.canRescueYesterday ? tr('Спасти вчерашний день') : tr('Заморозить день')}
        </button>
      )}
    </section>
  )
}

export function MilestoneCelebration({ props }: { props: Props }) {
  const { d, run } = props
  const [ackPending, setAckPending] = useState(false)
  const milestone = d.streaks?.overall.pendingMilestone
  if (!milestone) return null

  const dismiss = () => {
    if (ackPending) return
    setAckPending(true)
    void run({ action: 'streakAckMilestone', milestone }, tr('Отлично!'), true).finally(() =>
      setAckPending(false),
    )
  }

  return (
    <Sheet title={tr('Новая веха')} close={dismiss}>
      <div className="empty stack">
        <MilestoneVisual milestone={milestone} daysLabel={tr('дней подряд')} />
        <p>
          <Sparkles size={16} />{' '}
          {tr('Стабильные шаги формируют устойчивую привычку. Продолжайте в своём комфортном ритме.')}
        </p>
        <button type="button" className="primary wide" disabled={ackPending} onClick={dismiss}>
          {tr('Продолжить')}
        </button>
      </div>
    </Sheet>
  )
}
