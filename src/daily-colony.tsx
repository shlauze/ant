import { memo, useMemo, useState } from 'react'
import { Check, Sparkles } from 'lucide-react'
import { dateKey, shiftDateKey, type Data } from '../shared'
import { dayName, tr, useLanguage } from './language'
import { pickMotivationalPhrase } from './push'

const FOCUS_OPTIONS = [
  'Начать с главного шага',
  '15 минут без отвлечений',
  'Поддержать участника пати',
] as const

const MILESTONES = [3, 7, 14, 30, 100] as const

function loadFocus(uid: string, todayKey: string): string {
  try {
    return localStorage.getItem(`ant.focus.${uid}.${todayKey}`) || ''
  } catch {
    return ''
  }
}

function saveFocus(uid: string, todayKey: string, value: string) {
  try {
    const key = `ant.focus.${uid}.${todayKey}`
    if (value) localStorage.setItem(key, value)
    else localStorage.removeItem(key)
  } catch {}
}

export const DailyColony = memo(function DailyColony({
  d,
  now,
  streak,
}: {
  d: Data
  now: number
  streak: number
}) {
  const language = useLanguage()
  const todayKey = dateKey(now, d.me.reporting)
  const [focus, setFocus] = useState(() => loadFocus(d.me.id, todayKey))
  const [justLit, setJustLit] = useState(false)

  const { cells, litCount, nextMilestone, daysToMilestone } = useMemo(() => {
    const isoDay = new Date(todayKey).getUTCDay() || 7
    const mondayKey = shiftDateKey(todayKey, -(isoDay - 1))
    const doneDays = new Set<string>()
    for (const g of d.mine) {
      if (g.status === 'confirmed') doneDays.add(dateKey(g.acceptedAt ?? g.due, d.me.reporting))
    }
    const list = Array.from({ length: 7 }, (_, i) => {
      const k = shiftDateKey(mondayKey, i)
      const isToday = k === todayKey
      const hasGoal = doneDays.has(k)
      const hasFocus = isToday && Boolean(focus)
      return {
        key: k,
        label: dayName(i + 1),
        lit: hasGoal || hasFocus,
        isToday,
        hasGoal,
      }
    })
    const target = MILESTONES.find((m) => m > streak) ?? 100
    return {
      cells: list,
      litCount: list.filter((c) => c.lit).length,
      nextMilestone: target,
      daysToMilestone: Math.max(0, target - streak),
    }
  }, [d.mine, d.me.reporting, todayKey, focus, streak])

  const phrase = useMemo(() => pickMotivationalPhrase(language), [language])
  const todayDone = cells.some((c) => c.isToday && c.hasGoal)

  function toggleFocus(option: string) {
    const next = focus === option ? '' : option
    setFocus(next)
    saveFocus(d.me.id, todayKey, next)
    if (next) {
      setJustLit(true)
      setTimeout(() => setJustLit(false), 600)
    }
  }

  return (
    <section className="colonyBand" aria-label={tr('Ячейка дня')}>
      <div className="colonyHead">
        <div className="colonyTitle">
          <Sparkles size={15} className="accent" aria-hidden="true" />
          <b>{tr('Ячейка дня')}</b>
          <span className="colonyCounter">
            {litCount}/7 · {tr('до вехи')} {nextMilestone} {tr('дн.')}: {daysToMilestone}
          </span>
        </div>
        <div className="colonyHexRow" aria-hidden="true">
          {cells.map((c) => (
            <span
              key={c.key}
              className={
                'hexSlot' +
                (c.lit ? ' lit' : '') +
                (c.isToday ? ' today' : '') +
                (c.isToday && justLit ? ' pop' : '')
              }
              title={c.label}
            >
              <svg viewBox="0 0 28 32" width="24" height="28">
                <path
                  d="M14 1.5 26 8.5v15L14 30.5 2 23.5v-15L14 1.5Z"
                  className="hexShape"
                  strokeWidth="1.6"
                  strokeLinejoin="round"
                />
              </svg>
              <b>{c.label}</b>
            </span>
          ))}
        </div>
      </div>

      <p className="colonyPhrase">
        {todayDone
          ? tr('Сегодняшний шаг подтверждён — ячейка горит.')
          : focus
            ? `${tr('Фокус на сегодня')}: ${tr(focus)}`
            : phrase}
      </p>

      <div className="colonyChips" role="group" aria-label={tr('Выберите фокус на сегодня')}>
        {FOCUS_OPTIONS.map((option) => {
          const active = focus === option
          return (
            <button
              key={option}
              type="button"
              className={'colonyChip' + (active ? ' active' : '')}
              aria-pressed={active}
              onClick={() => toggleFocus(option)}
            >
              {active && <Check size={14} aria-hidden="true" />}
              {tr(option)}
            </button>
          )
        })}
      </div>
    </section>
  )
})
