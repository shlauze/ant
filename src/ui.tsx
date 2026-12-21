import { nextActions, type NextAction } from './attention'
import './attention.css'
import { PledgeHomeBanner, formatKzt } from './pledge'
import { tr, calendarText, dayName, scheduleLabel } from './language'
import { DailyColony } from './daily-colony'
import {
  Suspense,
  lazy,
  memo,
  useEffect,
  useMemo,
  useRef,
  useState,
  useSyncExternalStore,
  type ReactNode,
} from 'react'
import {
  ArrowUpRight,
  CalendarDays,
  ChevronRight,
  Flag,
  Users,
  Plus,
  ArrowRight,
  ChevronLeft,
  X,
  UserRoundPlus,
  ThumbsUp,
  Repeat2,
  CheckCheck,
} from 'lucide-react'
import {
  dateKey,
  localTime,
  rangeDays,
  shiftDateKey,
  zonedEpoch,
  states,
  stats,
  isOpen,
  type Person,
  type VisibleGoal,
  type Data,
  type Team,
  type Post,
} from '../shared'
export type Page = 'home' | 'goals' | 'party' | 'stats' | 'admin'
export type Open = (name: string, id?: string) => void
export type Run = (b: Record<string, unknown>, success?: string, stay?: boolean) => Promise<any>
export interface Props {
  d: Data
  now: number
  open: Open
  go: (p: Page) => void
  run: Run
}
const GroupCommitmentList = lazy(() =>
  import('./party-v2').then((m) => ({ default: m.GroupCommitmentList })),
)
const PartnerCard = lazy(() => import('./partner').then((m) => ({ default: m.PartnerCard })))
const ChallengesSection = lazy(() =>
  import('./challenges').then((m) => ({ default: m.ChallengesSection })),
)
const StreakCard = lazy(() => import('./streaks').then((m) => ({ default: m.StreakCard })))
const ReactionBar = lazy(() => import('./reactions').then((m) => ({ default: m.ReactionBar })))
const WeeklyReportSection = lazy(() =>
  import('./weekly-report').then((m) => ({ default: m.WeeklyReportSection })),
)
function avatarTone(key: string) {
  let hash = 0
  for (let i = 0; i < key.length; i++) hash = (hash * 31 + key.charCodeAt(i)) | 0
  return Math.abs(hash) % 6
}
function initials(name: string) {
  const parts = name.trim().split(/\s+/).filter(Boolean)
  if (!parts.length) return 'A'
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase()
  return (parts[0][0] + parts[1][0]).toUpperCase()
}
export function Avatar({ a, size = 40 }: { a: Person; size?: number }) {
  const isAntAvatar = a.avatar != null && a.avatar >= 10 && a.avatar <= 15
  const isPortrait = a.avatar != null && a.avatar >= 0 && a.avatar <= 4
  const cls = isAntAvatar
    ? 'avatar antAv' + (a.avatar! - 10)
    : isPortrait
      ? 'avatar av' + a.avatar
      : 'avatar avTone' + avatarTone(a.id || a.name)
  return (
    <span
      aria-hidden
      className={cls}
      style={{
        width: size,
        height: size,
        fontSize: Math.round(size * (isPortrait || isAntAvatar ? 0.39 : 0.36)),
      }}
    >
      {isPortrait || isAntAvatar ? '' : initials(a.name)}
    </span>
  )
}
export function fmt(t: number, zone: string, now = Date.now()) {
  const delta = rangeDays(dateKey(now, zone), dateKey(t, zone))
  return (
    (delta === 0
      ? tr('Сегодня')
      : delta === 1
        ? tr('Завтра')
        : delta === -1
          ? tr('Вчера')
          : calendarText(t, zone, 'short')) +
    ', ' +
    localTime(t, zone)
  )
}
export function TimerText({ t }: { t: number }) {
  const n = Math.max(0, Math.ceil(t / 1000))
  return (
    <span className="digits">
      {[Math.floor(n / 3600), Math.floor(n / 60) % 60, n % 60]
        .map((k) => String(k).padStart(2, '0'))
        .join(':')}
    </span>
  )
}
export function Sheet({
  custom,
  className,
  title,
  children,
  close,
  back,
}: {
  custom?: boolean
  className?: string
  title: string
  children: ReactNode
  close: () => void
  back?: () => void
}) {
  const ref = useRef<HTMLDialogElement>(null)
  useEffect(() => {
    const el = ref.current!
    const prev = document.activeElement as HTMLElement | null
    if (typeof el.showModal === 'function') {
      if (!el.open) el.showModal()
    } else {
      el.setAttribute('open', '')
    }
    if (!el.contains(document.activeElement)) el.focus({ preventScroll: true })
    document.body.style.overflow = 'hidden'
    document.body.classList.add('dialogOpen')
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key !== 'Tab') return
      const focusable = Array.from(
        el.querySelectorAll<HTMLElement>(
          'a[href],button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),summary,[tabindex]:not([tabindex="-1"])',
        ),
      ).filter((node) => node.offsetParent !== null || node === document.activeElement)
      if (!focusable.length) {
        e.preventDefault()
        el.focus({ preventScroll: true })
        return
      }
      const first = focusable[0]
      const last = focusable[focusable.length - 1]
      if (e.shiftKey) {
        if (document.activeElement === first || !el.contains(document.activeElement)) {
          e.preventDefault()
          last.focus()
        }
      } else if (document.activeElement === last || !el.contains(document.activeElement)) {
        e.preventDefault()
        first.focus()
      }
    }
    el.addEventListener('keydown', onKeyDown)
    return () => {
      el.removeEventListener('keydown', onKeyDown)
      if (el.open && typeof el.close === 'function') el.close()
      else el.removeAttribute('open')
      document.body.style.overflow = ''
      if (!document.querySelector('dialog[open]')) document.body.classList.remove('dialogOpen')
      if (prev && document.contains(prev) && !document.querySelector('dialog[open]')) {
        prev.focus({ preventScroll: true })
      }
    }
  }, [])
  const dialogClass =
    [custom ? 'composerDialog' : '', className || ''].filter(Boolean).join(' ') || undefined
  return (
    <dialog
      tabIndex={-1}
      className={dialogClass}
      ref={ref}
      aria-label={title}
      onCancel={(e) => {
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      {custom ? (
        children
      ) : (
        <section>
          <div className="sheetHead">
            {back && (
              <button className="icon" aria-label={tr('Назад')} onClick={back}>
                <ChevronLeft />
              </button>
            )}
            <h2>{title}</h2>
            <button className="icon" aria-label={tr('Закрыть')} onClick={close}>
              <X />
            </button>
          </div>
          <div className="sheetBody stack">{children}</div>
        </section>
      )}
    </dialog>
  )
}
function EmptyMark({ variant = 'promise' }: { variant?: 'promise' | 'party' | 'goals' }) {
  return (
    <svg className="emptyMark" viewBox="0 0 56 56" fill="none" aria-hidden="true" focusable="false">
      {variant === 'party' ? (
        <>
          <circle cx="22" cy="28" r="11" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" />
          <circle cx="34" cy="28" r="11" stroke="currentColor" strokeOpacity="0.45" strokeWidth="1.5" />
          <circle cx="28" cy="20" r="8.5" stroke="currentColor" strokeOpacity="0.85" strokeWidth="1.5" />
          <circle cx="28" cy="20" r="2.5" fill="var(--green)" />
        </>
      ) : variant === 'goals' ? (
        <>
          <rect
            x="9"
            y="9"
            width="38"
            height="38"
            rx="12"
            stroke="currentColor"
            strokeOpacity="0.28"
            strokeWidth="1.5"
          />
          <circle cx="28" cy="28" r="11" stroke="currentColor" strokeOpacity="0.7" strokeWidth="1.5" />
          <path
            d="M28 13v6M28 37v6M13 28h6M37 28h6"
            stroke="currentColor"
            strokeOpacity="0.55"
            strokeWidth="1.5"
            strokeLinecap="round"
          />
          <circle cx="28" cy="28" r="3" fill="var(--green)" />
        </>
      ) : (
        <>
          <path
            d="M28 8 44 17v18L28 48 12 35V17L28 8Z"
            stroke="currentColor"
            strokeOpacity="0.32"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <path
            d="M28 15 38 21v12L28 39 18 33V21l10-6Z"
            stroke="currentColor"
            strokeOpacity="0.8"
            strokeWidth="1.5"
            strokeLinejoin="round"
          />
          <circle cx="28" cy="27" r="3" fill="var(--green)" />
        </>
      )}
    </svg>
  )
}
export function Empty({
  title,
  sub,
  variant = 'promise',
  children,
}: {
  title: string
  sub?: string
  variant?: 'promise' | 'party' | 'goals'
  children?: ReactNode
}) {
  return (
    <div className="empty stack">
      <EmptyMark variant={variant} />
      <h3>{title}</h3>
      {sub && <p>{sub}</p>}
      {children}
    </div>
  )
}
export function Mode({ g }: { g: VisibleGoal }) {
  return (
    <span className="pill">
      {g.autoWords ? tr('Автопроверка') : g.mode === 'social' ? (
        <>
          <Users />
          {tr('С другом')}
        </>
      ) : (
        <>
          <Flag />
          {tr('Самостоятельно')}
        </>
      )}
    </span>
  )
}
let clockOffset = 0
let clockNow = Date.now()
const clockListeners = new Set<() => void>()
let clockTimer: ReturnType<typeof setInterval> | null = null
let visibilityBound = false
function tickClock() {
  clockNow = Date.now() + clockOffset
  for (const cb of clockListeners) cb()
}
function syncClockTimer() {
  if (clockListeners.size > 0 && !document.hidden) {
    if (!clockTimer) {
      tickClock()
      clockTimer = setInterval(tickClock, 1000)
    }
  } else if (clockTimer) {
    clearInterval(clockTimer)
    clockTimer = null
  }
}
function subscribeClock(cb: () => void) {
  if (!visibilityBound) {
    visibilityBound = true
    document.addEventListener('visibilitychange', syncClockTimer)
  }
  clockListeners.add(cb)
  syncClockTimer()
  return () => {
    clockListeners.delete(cb)
    syncClockTimer()
  }
}
function noopSubscribe() {
  return () => {}
}
export function setClockOffset(offsetMs: number) {
  clockOffset = offsetMs
  tickClock()
}
export function useClock(enabled = true) {
  return useSyncExternalStore(enabled ? subscribeClock : noopSubscribe, () => (enabled ? clockNow : 0))
}
export type MetricKey = 'active' | 'done' | 'rate' | 'streak'
let lastMetric: MetricKey = 'rate'
export const Summary = memo(function Summary({
  d,
  now,
  go,
  computed,
  inStats = false,
  selected,
  onSelect,
}: Props & {
  computed?: ReturnType<typeof stats>
  inStats?: boolean
  selected?: MetricKey
  onSelect?: (k: MetricKey) => void
}) {
  const [localKey, setLocalKey] = useState<MetricKey>(() => lastMetric)
  const selectedKey = selected ?? localKey
  const selectKey = (k: MetricKey) => {
    lastMetric = k
    if (onSelect) onSelect(k)
    else setLocalKey(k)
  }
  const gridRef = useRef<HTMLDivElement>(null)
  const cellRefs = useRef<Partial<Record<MetricKey, HTMLButtonElement | null>>>({})
  const [barRect, setBarRect] = useState<{ left: number; top: number; width: number; ready: boolean }>({
    left: 0,
    top: 0,
    width: 0,
    ready: false,
  })
  const st = useMemo(
    () => computed ?? stats(d.mine, d.me.reporting, now),
    [computed, d.mine, d.me.reporting, now],
  )
  const streak = d.features?.ff_streaks_v2 && d.streaks ? d.streaks.overall.current : st.streak
  const bestStreak = Math.max(
    st.bestStreak,
    d.features?.ff_streaks_v2 && d.streaks ? d.streaks.overall.best : 0,
  )
  const { weekDays, weekDoneCount, nextActive } = useMemo(() => {
    const todayKey = dateKey(now, d.me.reporting)
    const isoDay = new Date(todayKey).getUTCDay() || 7
    const mondayKey = shiftDateKey(todayKey, -(isoDay - 1))
    const confirmedDays = new Set<string>()
    const missedDays = new Set<string>()
    for (const g of d.mine) {
      if (g.status === 'confirmed') {
        confirmedDays.add(dateKey(g.acceptedAt ?? g.due, d.me.reporting))
      } else if (g.status === 'failed') {
        missedDays.add(dateKey(g.due, d.me.reporting))
      }
    }
    const days = Array.from({ length: 7 }, (_, i) => {
      const key = shiftDateKey(mondayKey, i)
      const done = confirmedDays.has(key)
      return {
        key,
        label: dayName(i + 1),
        done,
        missed: !done && key < todayKey && missedDays.has(key),
        isToday: key === todayKey,
        isFuture: key > todayKey,
      }
    })
    const upcoming = d.mine.filter((g) => g.status === 'active').sort((a, b) => a.due - b.due)[0]
    return { weekDays: days, weekDoneCount: days.filter((x) => x.done).length, nextActive: upcoming }
  }, [d.mine, d.me.reporting, now])
  const items: {
    key: MetricKey
    label: string
    value: string | number
    page: Page
    meter: number
    dot?: boolean
  }[] = [
    {
      key: 'active',
      label: tr('В работе'),
      value: st.active,
      page: 'goals',
      meter: st.active > 0 ? 100 : 28,
    },
    {
      key: 'done',
      label: tr('Выполнено'),
      value: st.done,
      page: 'stats',
      meter:
        st.done > 0
          ? Math.max(
              24,
              Math.min(100, Math.round((st.done / Math.max(st.done + st.active, st.n, 1)) * 100)),
            )
          : 24,
    },
    {
      key: 'rate',
      label: tr('В срок'),
      value: st.rate == null ? '—' : st.rate + '%',
      page: 'stats',
      meter: st.rate == null ? 24 : Math.max(12, Math.min(100, st.rate)),
    },
    {
      key: 'streak',
      label: tr('Дней подряд'),
      value: streak,
      page: 'stats',
      meter:
        streak > 0
          ? Math.max(24, Math.min(100, Math.round((streak / Math.max(bestStreak, 7)) * 100)))
          : 24,
      dot: streak > 0,
    },
  ]
  const activeItem = items.find((x) => x.key === selectedKey) ?? items[2]
  useEffect(() => {
    const grid = gridRef.current
    if (!grid) return
    const measure = () => {
      let btn = cellRefs.current[selectedKey]
      if (!btn || btn.offsetWidth === 0) btn = cellRefs.current.rate
      if (!btn || btn.offsetWidth === 0) return
      const next = {
        left: btn.offsetLeft,
        top: btn.offsetTop + btn.offsetHeight - 3,
        width: btn.offsetWidth,
        ready: true,
      }
      setBarRect((prev) =>
        prev.left === next.left &&
        prev.top === next.top &&
        prev.width === next.width &&
        prev.ready === next.ready
          ? prev
          : next,
      )
    }
    measure()
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    observer?.observe(grid)
    window.addEventListener('resize', measure)
    return () => {
      observer?.disconnect()
      window.removeEventListener('resize', measure)
    }
  }, [selectedKey, inStats])
  const weekBars = (
    <span className="disciplineDays" aria-hidden="true">
      {weekDays.map((day) => (
        <span
          key={day.key}
          className={
            'daySlot' +
            (day.done ? ' done' : '') +
            (day.isToday ? ' today' : '') +
            (day.missed ? ' missed' : '') +
            (day.isFuture ? ' future' : '')
          }
        >
          <i className="dayBar" />
          <span>{day.label}</span>
        </span>
      ))}
    </span>
  )
  const recordBadge = bestStreak > 0 && (
    <span
      className={'recordPill' + (streak > 0 && streak >= bestStreak && bestStreak >= 3 ? ' peak' : '')}
    >
      {tr('Рекорд')} · {bestStreak} {tr('дн.')}
    </span>
  )
  const disciplineContent =
    selectedKey === 'active' ? (
      <>
        <span className="disciplineMeta">
          <span className="disciplineLabel">{tr('В работе сейчас')}</span>
          <b className="disciplineCount">{st.active}</b>
          {nextActive && <span className="recordPill">{fmt(nextActive.due, nextActive.zone, now)}</span>}
        </span>
        <span className="disciplinePreview">
          {nextActive ? nextActive.title : tr('Активных целей пока нет')}
        </span>
      </>
    ) : selectedKey === 'done' ? (
      <>
        <span className="disciplineMeta">
          <span className="disciplineLabel">{tr('Выполнено за неделю')}</span>
          <b className="disciplineCount">{st.wvc}</b>
          <span className="recordPill">
            {tr('Всего')} · {st.done}
          </span>
        </span>
        {weekBars}
      </>
    ) : selectedKey === 'streak' ? (
      <>
        <span className="disciplineMeta">
          <span className="disciplineLabel">{tr('Текущая серия')}</span>
          <b className="disciplineCount">
            {streak} {tr('дн.')}
          </b>
          {recordBadge}
        </span>
        {weekBars}
      </>
    ) : (
      <>
        <span className="disciplineMeta">
          <span className="disciplineLabel">{tr('Дисциплина недели')}</span>
          <b className="disciplineCount">{weekDoneCount}/7</b>
          {recordBadge}
        </span>
        {weekBars}
      </>
    )
  return (
    <div className="perfStrip">
      <div className="summary" ref={gridRef} role="group" aria-label={tr('Статистика')}>
        {items.map((item) => {
          const isSelected = selectedKey === item.key
          return (
            <button
              key={item.key}
              type="button"
              ref={(el) => {
                cellRefs.current[item.key] = el
              }}
              className={'metric' + (isSelected ? ' selected' : '')}
              aria-pressed={isSelected}
              onClick={() => {
                if (selectedKey !== item.key) selectKey(item.key)
                else if (!inStats) {
                  lastMetric = item.key
                  go(item.page)
                }
              }}
            >
              <small>
                {item.dot && <span className="metricDot" aria-hidden="true" />}
                {item.label}
              </small>
              <strong>{item.value}</strong>
            </button>
          )
        })}
        <span
          className={'summaryIndicator' + (barRect.ready ? ' ready' : '')}
          aria-hidden="true"
          style={{
            width: barRect.width,
            transform: `translate3d(${barRect.left}px, ${barRect.top}px, 0)`,
          }}
        >
          <i style={{ width: activeItem.meter + '%' }} />
        </span>
      </div>
      {inStats ? (
        <div className="disciplineBar">{disciplineContent}</div>
      ) : (
        <button type="button" className="disciplineBar" onClick={() => go('stats')}>
          {disciplineContent}
        </button>
      )}
    </div>
  )
})
export const GoalLine = memo(function GoalLine({
  g,
  open,
  peer = false,
}: {
  g: VisibleGoal
  open: Open
  peer?: boolean
}) {
  return (
    <button className="row lined" onClick={() => open('detail', g.id)}>
      {peer ? (
        <Avatar a={g.author} />
      ) : (
        <span className="mini">{g.repeat ? <Repeat2 /> : <Flag />}</span>
      )}
      <span className="grow">
        <b>{g.title}</b>
        <small>
          {g.repeat && <>{scheduleLabel(g.repeat)} · </>}
          {peer ? g.author.name + ' · ' : ''}
          {fmt(g.due, g.zone)}{g.pledge && <> · {formatKzt(g.pledge.amountKzt)}</>}
        </small>
      </span>
      <span className={'status ' + g.status}>{tr(states[g.status])}</span>
      <ChevronRight size={18} />
    </button>
  )
})
export const Deadline = memo(function Deadline({
  g,
  open,
}: {
  g: VisibleGoal
  now?: number
  open: Open
}) {
  const now = useClock(true)
  const progress = Math.max(0, Math.min(100, ((now - g.created) / (g.due - g.created)) * 100))
  const dueDelta = rangeDays(dateKey(now, g.zone), dateKey(g.due, g.zone))
  const dueChip =
    dueDelta <= 0 ? tr('Сегодня') : dueDelta === 1 ? tr('Завтра') : calendarText(g.due, g.zone, 'short')
  const dueTimeLabel = dueDelta === 0 ? localTime(g.due, g.zone) : fmt(g.due, g.zone, now)
  return (
    <div className="panel deadline">
      <div className="deadlineMeta">
        <span className={'dueChip' + (dueDelta <= 0 ? ' urgent' : '')}>{dueChip}</span>
        <Mode g={g} />
        {g.pledge&&<span className="pledgeBadge">{formatKzt(g.pledge.amountKzt)}</span>}
        {g.repeat && (
          <small className="repeatMark">
            <Repeat2 size={14} />
            {scheduleLabel(g.repeat)}
          </small>
        )}
      </div>
      <button className="row titleRow" onClick={() => open('detail', g.id)}>
        <h3>{g.title}</h3>
        <ChevronRight size={18} className="muted" />
      </button>
      <div className="timeRow">
        <TimerText t={g.due - now} />
        <span className="timeSub">{tr('до дедлайна')}</span>
        <span className="timePct">{Math.round(progress)}%</span>
      </div>
      <div className="bar">
        <div style={{ width: progress + '%' }}>
          <i />
        </div>
      </div>
      <div className="deadlineFoot">
        <div className="verifier">
          <span>
            {g.reviewer ? <Avatar a={g.reviewer} size={28} /> : <CheckCheck size={18} />}
            {g.autoWords ? tr('Минимум слов')+' · '+g.autoWords : g.reviewer ? tr('Проверяет')+' '+g.reviewer.name : g.verificationMethod==='self'?tr('Самостоятельно'):tr('Проверка другом')}
          </span>
          <small>· {dueTimeLabel}</small>
        </div>
        <span className="deadlineCtaWrap">
          <img
            src="/ant-cta.webp"
            alt=""
            aria-hidden="true"
            width={840}
            height={504}
            decoding="async"
            className="deadlineAnt"
          />
          <button className="primary deadlineCta" onClick={() => open('submit', g.id)}>
            {tr('Отправить отчёт')} <ArrowUpRight />
          </button>
        </span>
      </div>
    </div>
  )
})
function Progress({ team }: { team: Team }) {
  const done = team.feed.filter((f) => f.status === 'confirmed').length,
    n = team.feed.length
  return (
    <div className="progress">
      <div className="row">
        <span>
          {done} {tr('из')} {n} {tr('выполнено')}
        </span>
        <b>{n ? Math.round((done / n) * 100) : 0}%</b>
      </div>
      <div className="ticks">
        {Array.from({ length: Math.min(n || 10, 40) }, (_, i) => (
          <span key={i} className={i < Math.round((done / (n || 1)) * Math.min(n, 40)) ? 'full' : ''} />
        ))}
      </div>
    </div>
  )
}
export const PartyCard = memo(function PartyCard({
  d,
  open,
  go,
  full = false,
}: Props & { full?: boolean }) {
  const team = d.team
  if (!team)
    return (
      <Empty
        variant="party"
        title={tr('Соберите свою пати')}
        sub={tr('Пригласите друзей и поддерживайте друг друга на пути к цели.')}
      >
        <button className="primary" onClick={() => open('partyCreate')}>
          <Plus />
          {tr('Создать пати')}
        </button>
      </Empty>
    )
  const confirmedIds = new Set(team.feed.filter((f) => f.status === 'confirmed').map((f) => f.author.id))
  const firstPendingReview = d.reviews.find((g) => ['submitted','appeal'].includes(g.status))
  const pendingReviews = d.reviews.filter((g) => ['submitted','appeal'].includes(g.status)).length
  const latestPost = team.feed[0]
  return (
    <div className="partyCard panel">
      <button className="row titleRow" onClick={() => (full ? open('members') : go('party'))}>
        <h3>{team.name}</h3>
        <span className="pill">
          {team.members.length}{' '}
          {team.members.length === 1
            ? tr('участник')
            : team.members.length < 5
              ? tr('участника')
              : tr('участников')}
        </span>
      </button>
      <div className="faces">
        <button onClick={() => open('members')} aria-label={tr('Участники пати')}>
          {team.members.slice(0, 5).map((m) => (
            <span className="faceItem" key={m.id}>
              <Avatar size={50} a={m} />
              {confirmedIds.has(m.id) && <i className="faceDot" aria-hidden="true" />}
            </span>
          ))}
          {team.members.length > 5 && <span className="avatar extra">+{team.members.length - 5}</span>}
        </button>
        {team.owner === d.me.id &&
          team.members.length < (team.maxMembers ?? (d.features?.ff_party_v2 ? 8 : 10)) && (
            <button
              onClick={() => open('inviteTeam')}
              aria-label={tr('Пригласить друга')}
              className="addFriend"
            >
              <Plus />
            </button>
          )}
      </div>
      {firstPendingReview ? (
        <button
          type="button"
          className="partyPulse interactive"
          onClick={() => open('detail', firstPendingReview.id)}
        >
          <span className="pulseText">
            <i className="pulseDot" aria-hidden="true" />
            {tr('Ждёт вашей проверки')}
          </span>
          <b>{pendingReviews}</b>
          <ChevronRight size={15} className="muted" aria-hidden="true" />
        </button>
      ) : latestPost ? (
        <button
          type="button"
          className="partyPulse interactive"
          onClick={() => (full ? open('members') : go('party'))}
        >
          <span className="pulseText">
            <b>{latestPost.author.name}</b> · {latestPost.title}
          </span>
          <span className={'status ' + latestPost.status}>{tr(states[latestPost.status])}</span>
          <ChevronRight size={15} className="muted" aria-hidden="true" />
        </button>
      ) : (
        <div className="partyPulse">
          <span className="pulseText muted">{tr('Открытые цели участников появятся здесь.')}</span>
        </div>
      )}
      <Progress team={team} />
      <button className="secondary wide" onClick={() => (full ? open('members') : go('party'))}>
        {full ? tr('Управление пати') : tr('Перейти в пати')}
        <ArrowUpRight />
      </button>
    </div>
  )
})
export const PostLine = memo(function PostLine({ post: p, props }: { post: Post; props: Props }) {
  const { d, run, open } = props
  const review = d.reviews.some((g) => g.id === p.id && g.status === 'submitted')
  const row = (
    <>
      <Avatar a={p.author} />
      <div className="grow">
        <b>{p.author.name}</b> <span className="muted">· {tr(states[p.status])}</span>
        <small>{p.title}</small>{p.pendingSettlement&&<small>{tr('Обещание ожидает расчёта')}</small>}
      </div>
      {review ? (
        <button className="smallBtn" onClick={() => open('detail', p.id)}>
          {tr('Проверить')} <ArrowUpRight size={17} />
        </button>
      ) : (
        <button
          className={'icon ' + (p.liked ? 'accent' : '')}
          aria-pressed={p.liked}
          aria-label={tr('Поддерживаю')}
          onClick={() => run({ action: 'support', id: p.id })}
        >
          <ThumbsUp size={19} />
          {p.count || ''}
        </button>
      )}
    </>
  )
  if (d.features?.ff_reactions && !d.me.demo) {
    return (
      <div className="lined stack">
        <div className="row">{row}</div>
        <Suspense fallback={null}>
          <ReactionBar
            targetType="goal"
            targetId={p.id}
            canReport={p.author.id !== d.me.id}
            props={props}
          />
        </Suspense>
      </div>
    )
  }
  return <div className="row lined">{row}</div>
})
const HeroUrgentTime = memo(function HeroUrgentTime({ due }: { due: number }) {
  const now = useClock(true)
  const left = due - now
  if (left <= 0) return null
  return (
    <span className="heroFocusTime">
      <TimerText t={left} />
    </span>
  )
})
export function Home(props: Props) {
  const { d, now, go, open } = props
  const { next, others, homeStreak } = useMemo(() => {
    const active = d.mine.filter((g) => g.status === 'active').sort((a, b) => a.due - b.due)
    const computed = stats(d.mine, d.me.reporting, now)
    return {
      next: active,
      others: d.mine.filter((g) => g.id !== active[0]?.id && isOpen(g)),
      homeStreak: d.features?.ff_streaks_v2 && d.streaks ? d.streaks.overall.current : computed.streak,
    }
  }, [d.mine, d.me.reporting, d.features?.ff_streaks_v2, d.streaks, now])
  const focusGoal = next[0]
  const isUrgentFocus = Boolean(
    focusGoal && focusGoal.due - now > 0 && focusGoal.due - now <= 2 * 3600_000,
  )
  const actions = useMemo(() => nextActions(d, now), [d, now])
  const actionButton = ({ goal, label, until }: NextAction) => (
    <button type="button" key={goal.id} onClick={() => open('detail', goal.id)}>
      <span>
        <strong>{tr(label)}</strong>
        <span>{goal.title}</span>
        {until && <small>{tr('До')} {fmt(until, d.me.zone, now)}</small>}
      </span>
      <ChevronRight size={18} aria-hidden="true" />
    </button>
  )
  return (
    <>
      <section className="hero">
        <div className="heroImg" />
        <div className="heroContent">
          <div className="heroTop">
            <div className="date">
              <CalendarDays size={15} />
              {calendarText(now, d.me.zone, 'long')}
            </div>
            <span className="heroMember">{d.me.name}</span>
          </div>
          <h1>
            {tr('Держи')} <br />
            {tr('слово')}
            <span>.</span>
          </h1>
          {focusGoal ? (
            <button
              type="button"
              className={'heroFocus' + (isUrgentFocus ? ' urgent' : '')}
              onClick={() => open('detail', focusGoal.id)}
            >
              <span className="heroFocusLabel">{tr('В фокусе')}</span>
              <span className="heroFocusSep" aria-hidden="true" />
              <span className="heroFocusTitle">{focusGoal.title}</span>
              {isUrgentFocus && <HeroUrgentTime due={focusGoal.due} />}
              <ArrowUpRight size={15} className="heroFocusArrow" aria-hidden="true" />
            </button>
          ) : (
            <p className="heroSub">
              {actions.length
                ? tr('Ниже есть задачи, которые ждут вашего решения.')
                : d.mine.length
                ? tr('Срочных дедлайнов нет — можно закрепить следующий шаг.')
                : tr('Зажги первую ячейку недели — начни с одного обещания.')}
            </p>
          )}
          <div className="heroActions">
            <button type="button" className="primary" onClick={() => open('new')}>
              <Plus />
              {tr('Новое обязательство')}
            </button>
            {focusGoal && (
              <button
                type="button"
                className="heroSecondary"
                onClick={() => open('detail', focusGoal.id)}
              >
                {tr('Открыть цель')}
                <ArrowRight size={16} aria-hidden="true" />
              </button>
            )}
          </div>
        </div>
      </section>
      {actions.length > 0 && (
        <section className="attentionCard" data-testid="attention" aria-label={tr('Требует внимания')}>
          <h2>{tr('Требует внимания')} <span>{actions.length}</span></h2>
          {actionButton(actions[0])}
          {actions.length > 1 && (
            <details>
              <summary>{tr('Другие задачи')} ({actions.length - 1})</summary>
              {actions.slice(1).map(actionButton)}
            </details>
          )}
        </section>
      )}
      <PledgeHomeBanner d={d} run={props.run} open={open}/>
      <button type="button" className="membershipLink" onClick={()=>open(d.insights?'insights':'plans')}>
        <span><b>ANT {d.access?.plan==='party'?'Party':'Pro'}</b> · {d.insights?tr('ИИ-партнёр и аналитика'):tr('Тарифы и возможности')}</span><ChevronRight size={17} aria-hidden="true"/>
      </button>
      <Summary {...props} />
      <DailyColony d={d} now={now} streak={homeStreak} />
      {!d.me.demo && !d.mine.length && d.features?.exp_social_onboarding && (
        <section className="subtleBlock stack top" data-testid="social-onboarding-banner">
          <b>{tr('Начните с пати или первого обязательства')}</b>
          <p>
            {tr(
              'Поддержка друзей или небольшой группы помогает спокойнее дойти до результата без давления.',
            )}
          </p>
          <div className="row" style={{ flexWrap: 'wrap' }}>
            <button type="button" className="primary" onClick={() => open('new')}>
              {tr('Создать обязательство')}
            </button>
            <button type="button" className="secondary" onClick={() => go('party')}>
              {tr('Перейти в пати')}
            </button>
          </div>
        </section>
      )}
      <div className="columns">
        <section>
          <div className="sectionTitle">
            <h2>{tr('Ближайший дедлайн')}</h2>
            <button onClick={() => go('goals')}>
              {tr('Все цели')} <ArrowRight />
            </button>
          </div>
          {next.length ? (
            <Deadline g={next[0]} now={now} open={open} />
          ) : (
            <Empty
              variant="promise"
              title={
                d.mine.some(isOpen) ? tr('Сейчас нет срочных дел') : tr('Всё начинается с обещания')
              }
              sub={tr('Поставьте срок и определите, что будет результатом.')}
            >
              <button className="primary" onClick={() => open('new')}>
                {tr('Создать обязательство')}
              </button>
            </Empty>
          )}
        </section>
        <section>
          <div className="sectionTitle">
            <h2>{tr('Моя пати')}</h2>
            <button onClick={() => go('party')}>
              {tr('Активность')} <ArrowRight />
            </button>
          </div>
          <PartyCard {...props} />
        </section>
      </div>
      <div className="columns lower">
        <section>
          <h2>{tr('Другие цели')}</h2>
          <div className="flatList list">
            {others.map((g) => (
              <GoalLine key={g.id} g={g} open={open} />
            ))}
            {!others.length && <p>{tr('Здесь появятся ваши следующие обязательства.')}</p>}
          </div>
        </section>
        <section>
          <h2>{tr('Активность друзей')}</h2>
          <div className="flatList list">
            {d.team?.feed.slice(0, 3).map((p) => (
              <PostLine key={p.id} post={p} props={props} />
            ))}
            {!d.team?.feed.length && <p>{tr('Здесь появятся общие обновления пати.')}</p>}
          </div>
        </section>
      </div>
    </>
  )
}
export function Goals(props: Props) {
  const [filter, setFilter] = useState('Открытые')
  const [query, setQuery] = useState('')
  const [sort, setSort] = useState('deadline')
  const { d, open } = props
  const visible = useMemo(() => {
    const list = d.mine.filter(
      (g) =>
        filter === 'Все' ||
        (filter === 'Повторы' && !!g.nextDue) ||
        (filter === 'Открытые' && isOpen(g)) ||
        (filter === 'Выполненные' && g.status === 'confirmed') ||
        (filter === 'Архив' && !isOpen(g) && g.status !== 'confirmed'),
    )
    const normalized = query.trim().toLocaleLowerCase()
    const filtered = normalized
      ? list.filter((g) => (g.title + ' ' + g.result).toLocaleLowerCase().includes(normalized))
      : list
    return [...filtered].sort((a, b) => (sort === 'recent' ? b.created - a.created : a.due - b.due))
  }, [d.mine, filter, query, sort])
  return (
    <div className="page">
      <div className="sectionTitle">
        <h1>
          {tr('Мои цели')}
          <span>.</span>
        </h1>
        <button className="primary" onClick={() => open('new')}>
          <Plus />
          {tr('Создать')}
        </button>
      </div>
      <div className="tabs">
        {['Открытые', 'Повторы', 'Выполненные', 'Архив', 'Все'].map((k) => (
          <button key={k} className={filter === k ? 'selected' : ''} onClick={() => setFilter(k)}>
            {tr(k)}
          </button>
        ))}
      </div>
      <div className="goalTools">
        <input
          type="search"
          aria-label={tr('Поиск задач')}
          placeholder={tr('Поиск задач')}
          value={query}
          onChange={(e) => setQuery(e.target.value)}
        />
        <select aria-label={tr('Сортировка')} value={sort} onChange={(e) => setSort(e.target.value)}>
          <option value="deadline">{tr('Ближайший срок')}</option>
          <option value="recent">{tr('Сначала новые')}</option>
        </select>
      </div>
      <small role="status">
        {tr('Найдено задач')} · {visible.length}
      </small>
      {visible.length ? (
        <div className="flatList list">
          {visible.map((g) => (
            <GoalLine key={g.id} g={g} open={open} />
          ))}
        </div>
      ) : (
        <Empty
          variant="goals"
          title={query.trim() ? tr('Ничего не найдено') : tr('Пока пусто')}
          sub={
            query.trim()
              ? tr('Попробуйте другое название или измените фильтр.')
              : filter === 'Повторы'
                ? tr('Здесь появятся задачи с расписанием.')
                : tr('Новые обязательства появятся в разделе «Открытые».')
          }
        />
      )}
      {d.features?.ff_challenges && !d.me.demo && (
        <Suspense fallback={null}>
          <ChallengesSection props={props} />
        </Suspense>
      )}
    </div>
  )
}
export function Party(props: Props) {
  const { d, open } = props
  return (
    <div className="page">
      <h1>
        {tr('Свои рядом')}
        <span>.</span>
      </h1>
      <p>{tr('Пати помогает дойти до конца.')}</p>
      <div className="columns">
        <section>
          <PartyCard {...props} full />
          <button type="button" className="secondary wide top" onClick={()=>open(d.access?.plan==='party'?'teamInsights':'plans','party')}>ANT Party · {tr('Командная аналитика')}</button>
          {d.team?.owner === d.me.id && (
            <button className="primary wide top" onClick={() => open('inviteTeam')}>
              <UserRoundPlus />
              {tr('Пригласить друга')}
            </button>
          )}
          {d.features?.ff_party_v2 && d.team && (
            <Suspense fallback={null}>
              <GroupCommitmentList props={props} />
            </Suspense>
          )}
          <h2 className="top">{tr('Проверить другу')}</h2>
          <div className="flatList list">
            {d.reviews.map((g) => (
              <GoalLine key={g.id} g={g} peer open={open} />
            ))}
            {!d.reviews.length && (
              <p>{tr('Когда друг выберет вас проверяющим, здесь появится его цель.')}</p>
            )}
          </div>
        </section>
        <section>
          <h2>{tr('Активность')}</h2>
          <div className="flatList list">
            {d.team?.feed.map((p) => (
              <PostLine key={p.id} post={p} props={props} />
            ))}
            {!d.team?.feed.length && (
              <p>{tr('Разрешите публикацию прогресса в карточке цели, чтобы поделиться им с пати.')}</p>
            )}
          </div>
          {d.features?.ff_accountability_partner && !d.me.demo && (
            <Suspense fallback={null}>
              <PartnerCard props={props} />
            </Suspense>
          )}
        </section>
      </div>
    </div>
  )
}
export function Statistics(props: Props) {
  const { d, now, open, go } = props
  const [metric, setMetric] = useState<MetricKey>(() => lastMetric)
  const st = useMemo(() => stats(d.mine, d.me.reporting, now), [d.mine, d.me.reporting, now])
  const streak = d.features?.ff_streaks_v2 && d.streaks ? d.streaks.overall.current : st.streak
  const bestStreak = Math.max(
    st.bestStreak,
    d.features?.ff_streaks_v2 && d.streaks ? d.streaks.overall.best : 0,
  )
  const {
    days,
    counts,
    maxCount,
    extra,
    openGoals,
    completedGoals,
    activeBreakdown,
    last14,
    last14Done,
    weekDoneCount,
    totalConfirmedDays,
  } = useMemo(() => {
    const dayKeys: string[] = []
    const dayTs: number[] = []
    const countsByDay = new Map<string, number>()
    const todayKey = dateKey(now, d.me.reporting)
    for (let i = 0; i < 7; i++) {
      const k = shiftDateKey(todayKey, -(6 - i))
      dayKeys.push(k)
      dayTs.push(zonedEpoch(k, '12:00', d.me.reporting) ?? now - (6 - i) * 86400000)
      countsByDay.set(k, 0)
    }
    const confirmedDays = new Set<string>()
    const missedDays = new Set<string>()
    let submitted = 0,
      cancelled = 0,
      peerVerified = 0,
      selfVerified = 0,
      autoVerified = 0,
      modVerified = 0
    for (const g of d.mine) {
      if (g.status === 'confirmed') {
        confirmedDays.add(dateKey(g.acceptedAt ?? g.due, d.me.reporting))
        if (g.acceptedAt) {
          const k = dateKey(g.acceptedAt, d.me.reporting)
          const prev = countsByDay.get(k)
          if (prev !== undefined) countsByDay.set(k, prev + 1)
        }
        if (g.verified === 'peer' || g.verified === 'partner') peerVerified++
        else if (g.verified === 'self') selfVerified++
        else if(g.verified==='auto') autoVerified++
        else modVerified++
      } else if (g.status === 'failed') {
        missedDays.add(dateKey(g.due, d.me.reporting))
      } else if (g.status === 'submitted') submitted++
      else if (g.status === 'cancelled') cancelled++
    }
    const openList = d.mine.filter(isOpen).sort((a, b) => a.due - b.due)
    const doneList = d.mine
      .filter((g) => g.status === 'confirmed')
      .sort((a, b) => (b.acceptedAt ?? b.changed) - (a.acceptedAt ?? a.changed))
    const breakdown = {
      active: 0,
      submitted: 0,
      paused: 0,
      appeal: 0,
      social: 0,
      solo: 0,
      repeating: 0,
    }
    for (const g of openList) {
      if (g.status === 'active') breakdown.active++
      else if (g.status === 'submitted') breakdown.submitted++
      else if (g.status === 'paused') breakdown.paused++
      else if (g.status === 'appeal') breakdown.appeal++
      if (g.mode === 'social') breakdown.social++
      else breakdown.solo++
      if (g.repeat) breakdown.repeating++
    }
    const heat = Array.from({ length: 14 }, (_, i) => {
      const key = shiftDateKey(todayKey, -(13 - i))
      const ts = zonedEpoch(key, '12:00', d.me.reporting) ?? now - (13 - i) * 86400000
      const done = confirmedDays.has(key)
      return {
        key,
        label: calendarText(ts, d.me.reporting, 'weekday'),
        dayNum: Number(key.slice(-2)),
        done,
        missed: !done && key < todayKey && missedDays.has(key),
        isToday: key === todayKey,
      }
    })
    const isoDay = new Date(todayKey).getUTCDay() || 7
    const mondayKey = shiftDateKey(todayKey, -(isoDay - 1))
    let weekDone = 0
    for (let i = 0; i < 7; i++) {
      if (confirmedDays.has(shiftDateKey(mondayKey, i))) weekDone++
    }
    const list = dayKeys.map((k) => countsByDay.get(k) || 0)
    return {
      days: dayTs,
      counts: list,
      maxCount: Math.max(...list, 1),
      extra: { submitted, cancelled, peerVerified, selfVerified, autoVerified, modVerified },
      openGoals: openList,
      completedGoals: doneList,
      activeBreakdown: breakdown,
      last14: heat,
      last14Done: heat.filter((x) => x.done).length,
      weekDoneCount: weekDone,
      totalConfirmedDays: confirmedDays.size,
    }
  }, [d.mine, d.me.reporting, now])
  const missedCount = Math.max(0, st.n - st.timely - st.pending)
  const ringRadius = 46
  const ringCirc = 2 * Math.PI * ringRadius
  const rateVal = st.rate ?? 0
  const ringOffset = ringCirc * (1 - Math.max(0, Math.min(100, rateVal)) / 100)
  const rateCard = (
    <section className="panel pad stack">
      <h2>{tr('Точность соблюдения сроков')}</h2>
      <div className="rateHero">
        <div className="rateRingWrap" aria-hidden="true">
          <svg viewBox="0 0 112 112" className="rateRing">
            <circle cx="56" cy="56" r={ringRadius} className="rateTrack" />
            <circle
              cx="56"
              cy="56"
              r={ringRadius}
              className="rateFill"
              strokeDasharray={ringCirc}
              strokeDashoffset={st.rate == null ? ringCirc : ringOffset}
            />
          </svg>
          <strong>{st.rate == null ? '—' : st.rate + '%'}</strong>
        </div>
        <div className="rateMeta">
          <b>
            {st.timely} {tr('из')} {st.n} {tr('в срок')}
          </b>
          <small>
            {tr('Учитываются наступившие сроки. ')}
            {st.pending ? tr('Часть целей ещё на проверке.') : tr('Все решения окончательны.')}
          </small>
        </div>
      </div>
      <div className="rateBars">
        {[
          {
            label: tr('В исходный срок'),
            value: st.original,
            pct: st.n ? Math.round((st.original / st.n) * 100) : 0,
            cls: 'ok',
          },
          {
            label: tr('С учётом пауз'),
            value: st.timely,
            pct: st.n ? Math.round((st.timely / st.n) * 100) : 0,
            cls: 'ok',
          },
          {
            label: tr('Не выполнено'),
            value: missedCount,
            pct: st.n ? Math.round((missedCount / st.n) * 100) : 0,
            cls: 'miss',
          },
        ].map((row) => (
          <div key={row.label} className="rateBarItem">
            <div className="row">
              <span>{row.label}</span>
              <b>
                {row.value} · {row.pct}%
              </b>
            </div>
            <div className="rateBarTrack">
              <i className={row.cls} style={{ width: row.pct + '%' }} />
            </div>
          </div>
        ))}
      </div>
    </section>
  )
  const chartCard = (
    <section className="panel pad stack">
      <h2>{tr('Последние 7 дней')}</h2>
      <p>{tr('Подтверждённые результаты')}</p>
      <div className="chart">
        {counts.map((n, i) => (
          <div key={i}>
            {n}
            <i style={{ height: 4 + (n / maxCount) * 100 }} />
            {calendarText(days[i], d.me.reporting, 'weekday')}
          </div>
        ))}
      </div>
      <p>
        {metric === 'done' ? `${tr('За эту неделю')} · ${st.wvc} · ` : ''}
        {tr('Часовой пояс статистики ·')} {d.me.reporting}
      </p>
    </section>
  )
  const hasExtras =
    !d.me.demo && (Boolean(d.features?.ff_streaks_v2) || Boolean(d.features?.ff_weekly_report))
  return (
    <div className="page">
      <h1>
        {tr('Статистика')}
        <span>.</span>
      </h1>
      <button type="button" className="membershipLink" onClick={()=>props.open(d.insights?'insights':'plans')}><span>ANT Pro · {tr('Расширенная аналитика')}</span><ChevronRight size={17} aria-hidden="true"/></button>
      <Summary
        {...props}
        computed={st}
        inStats
        selected={metric}
        onSelect={(k) => {
          lastMetric = k
          setMetric(k)
        }}
      />
      <div key={metric} className="columns statsPanel">
        {metric === 'active' ? (
          <>
            <section className="panel pad stack">
              <h2>
                {tr('Открытые обязательства')} <span>{openGoals.length}</span>
              </h2>
              {openGoals.length ? (
                <div className="flatList list">
                  {openGoals.map((g) => (
                    <GoalLine key={g.id} g={g} open={open} />
                  ))}
                </div>
              ) : (
                <Empty
                  variant="goals"
                  title={tr('Активных целей пока нет')}
                  sub={tr('Поставьте срок и определите, что будет результатом.')}
                >
                  <button type="button" className="primary" onClick={() => open('new')}>
                    {tr('Создать обязательство')}
                  </button>
                </Empty>
              )}
            </section>
            <section className="panel pad stack">
              <h2>{tr('Нагрузка и статусы')}</h2>
              {Object.entries({
                Активные: activeBreakdown.active,
                'На проверке': activeBreakdown.submitted,
                'На паузе': activeBreakdown.paused,
                Апелляции: activeBreakdown.appeal,
                'С другом': activeBreakdown.social,
                Самостоятельно: activeBreakdown.solo,
                Повторяющиеся: activeBreakdown.repeating,
              }).map(([k, v]) => (
                <div key={k} className="row">
                  <span>{tr(k)}</span>
                  <b>{v}</b>
                </div>
              ))}
              <button type="button" className="secondary wide" onClick={() => go('goals')}>
                {tr('Все цели')} <ArrowRight size={17} />
              </button>
            </section>
          </>
        ) : metric === 'done' ? (
          <>
            {chartCard}
            <section className="panel pad stack">
              <h2>
                {tr('Выполненные обязательства')} <span>{st.done}</span>
              </h2>
              {Object.entries({
                'Проверил друг': extra.peerVerified,
                ...(extra.autoVerified?{Автопроверка: extra.autoVerified}:{}),
                ...(d.features?.ff_self_verify ? { Самопроверка: extra.selfVerified } : {}),
                Администратор: extra.modVerified,
              }).map(([k, v]) => (
                <div key={k} className="row">
                  <span>{tr(k)}</span>
                  <b>{v}</b>
                </div>
              ))}
              {completedGoals.length ? (
                <div className="flatList list">
                  {completedGoals.slice(0, 5).map((g) => (
                    <GoalLine key={g.id} g={g} open={open} />
                  ))}
                </div>
              ) : (
                <p>{tr('Подтверждённых результатов пока нет.')}</p>
              )}
            </section>
          </>
        ) : metric === 'streak' ? (
          <>
            <section className="panel pad stack">
              <h2>
                {tr('Ритм дисциплины')} <span>{streak}</span>
              </h2>
              <p>{tr('Последние 14 дней')}</p>
              <div className="heat14">
                {last14.map((day) => (
                  <div
                    key={day.key}
                    className={
                      'heatCell' +
                      (day.done ? ' done' : '') +
                      (day.isToday ? ' today' : '') +
                      (day.missed ? ' missed' : '')
                    }
                  >
                    <span>{day.label}</span>
                    <b>{day.dayNum}</b>
                  </div>
                ))}
              </div>
              <small>{tr('Вехи серии')}</small>
              <div className="milestoneRow">
                {[3, 7, 14, 30, 100].map((m) => (
                  <span key={m} className={'milestoneChip' + (bestStreak >= m ? ' reached' : '')}>
                    {m} {tr('дн.')}
                  </span>
                ))}
              </div>
            </section>
            <section className="panel pad stack">
              <h2>{tr('Серия и стабильность')}</h2>
              {Object.entries({
                'Текущая серия': `${streak} ${tr('дн.')}`,
                'Личный рекорд': `${bestStreak} ${tr('дн.')}`,
                'Дней за эту неделю': `${weekDoneCount} / 7`,
                'Дней за 14 дней': `${last14Done} / 14`,
                'Всего дней с результатом': totalConfirmedDays,
              }).map(([k, v]) => (
                <div key={k} className="row">
                  <span>{tr(k)}</span>
                  <b>{v}</b>
                </div>
              ))}
            </section>
          </>
        ) : (
          <>
            {rateCard}
            <section className="panel pad stack">
              <h2>
                ANT Score <span>{st.score ?? '—'}</span>
              </h2>
              <p>
                {st.score === null
                  ? tr(
                      'Для оценки нужно пять окончательных результатов за 28 дней без открытых споров и проверок.',
                    )
                  : tr(
                      '40% — в срок, 30% — выполнение, 20% — регулярность, 10% — подтверждение. В жёстком режиме первые два показателя совпадают.',
                    )}
              </p>
              {Object.entries({
                'За эту неделю': st.wvc,
                'В исходный срок': st.original,
                'С учётом пауз': st.timely,
                'На проверке': extra.submitted,
                Паузы: st.pauses,
                Отмены: extra.cancelled,
                'Проверил друг': extra.peerVerified,
                ...(extra.autoVerified?{Автопроверка: extra.autoVerified}:{}),
                ...(d.features?.ff_self_verify ? { Самопроверка: extra.selfVerified } : {}),
              }).map(([k, v]) => (
                <div key={k} className="row">
                  <span>{tr(k)}</span>
                  <b>{v}</b>
                </div>
              ))}
              <small>
                {tr('Процент в срок рассчитан по наступившим срокам (')}
                {st.n}). {st.pending ? tr('Данные предварительные.') : ''}
              </small>
            </section>
          </>
        )}
      </div>
      {hasExtras && (
        <div className="columns">
          {d.features?.ff_streaks_v2 && (
            <Suspense fallback={null}>
              <StreakCard props={props} />
            </Suspense>
          )}
          {d.features?.ff_weekly_report && (
            <Suspense fallback={null}>
              <WeeklyReportSection props={props} />
            </Suspense>
          )}
        </div>
      )}
    </div>
  )
}
