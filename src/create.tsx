import { tr, calendarText } from './language'
import './create.css'
import {
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type ReactNode,
  type ToggleEvent,
} from 'react'
import {
  ArrowLeft,
  ArrowRight,
  ArrowUpRight,
  CalendarDays,
  Camera,
  Check,
  ChevronDown,
  Clock3,
  FileText,
  FileType,
  Link2,
  LockKeyhole,
  Pencil,
  RotateCcw,
  CalendarCheck,
  Repeat2,
  Tag,
  Undo2,
  UserRound,
  Wallet,
  Eye,
  Users,
  X,
  type LucideIcon,
} from 'lucide-react'
import {
  day,
  hour,
  dateKey,
  localTime,
  nextDeadline,
  shiftDateKey,
  zonedEpoch,
  type Schedule,
  proofs,
  type Proof,
  type Terms,
  type Visibility,
  type VisibleGoal,
} from '../shared'
import { api, localZone } from './api'
import { fmt, type Props } from './ui'
import { PledgeComposerSection, PledgeReviewSummary, validPledge } from './pledge'
import type { PledgeInput } from '../shared'
type Draft = Terms & { pledge?: PledgeInput; reviewerId?: string; autoWords?: number }
import { scheduleLabel, dayName, LanguagePicker } from './language'

type Template = Pick<Terms, 'title' | 'result' | 'category' | 'proof'> & { label: string }
const templates: Template[] = [
  {
    label: 'Учёба',
    category: 'Учёба',
    title: 'Написать план главы',
    result: 'План главы с описанием не менее пяти разделов.',
    proof: 'pdf',
  },
  {
    label: 'Проект',
    category: 'Работа',
    title: 'Собрать прототип',
    result: 'Рабочий прототип с главной страницей и формой входа.',
    proof: 'link',
  },
  {
    label: 'Спорт',
    category: 'Спорт',
    title: 'Пробежать 5 км',
    result: 'Скриншот пробежки с датой и дистанцией не менее 5 км.',
    proof: 'photo',
  },
  {
    label: 'Дом',
    category: 'Личное',
    title: 'Разобрать рабочий стол',
    result: 'Чистый рабочий стол без лишних вещей.',
    proof: 'photo',
  },
]
const evidence: Record<Proof, { icon: LucideIcon; hint: string; detail: string }> = {
  photo: {
    icon: Camera,
    hint: 'Что должно быть видно на фото?',
    detail: 'Фотография или скриншот результата',
  },
  link: {
    icon: Link2,
    hint: 'Что должно открыться по ссылке?',
    detail: 'Страница или документ по HTTPS-ссылке',
  },
  pdf: {
    icon: FileType,
    hint: 'Что должно быть в документе?',
    detail: 'Готовая работа в формате PDF',
  },
  text: {
    icon: FileText,
    hint: 'Что вы опишете в отчёте?',
    detail: 'Короткий письменный отчёт',
  },
}
const visibilityNames: Record<Visibility, string> = {
  private: 'Только я',
  partner: 'Партнёр',
  friends: 'Друзья',
  party: 'Участники пати',
  link: 'По ссылке',
}
const menus = {
  category: 'Категория',
  proof: 'Формат отчёта',
  due: 'Срок выполнения',
}
type Menu = keyof typeof menus
const validDue = (due: number, now: number) =>
  Number.isFinite(due) && due >= now + hour && due <= now + day * 7

function revealDetails({ currentTarget }: ToggleEvent<HTMLDetailsElement>) {
  if (currentTarget.open) currentTarget.scrollIntoView({ block: 'nearest' })
}

function Illustration({ category }: { category: string }) {
  const index = Math.max(
    0,
    templates.findIndex((t) => t.category === category),
  )
  return (
    <span aria-hidden="true" className={'taskArt art' + index}>
      <svg viewBox="0 0 28 28" fill="none" focusable="false">
        {index === 0 ? (
          <>
            <path
              d="M5 7.5A2.5 2.5 0 0 1 7.5 5H14v17H7.5A2.5 2.5 0 0 0 5 24.5V7.5Z"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinejoin="round"
            />
            <path
              d="M23 7.5A2.5 2.5 0 0 0 20.5 5H14v17h6.5a2.5 2.5 0 0 1 2.5 2.5V7.5Z"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinejoin="round"
            />
            <path
              d="M17.5 5v6.5l1.75-1.2L21 11.5V5"
              stroke="var(--green)"
              strokeWidth="1.65"
              strokeLinejoin="round"
              strokeLinecap="round"
            />
          </>
        ) : index === 1 ? (
          <>
            <path
              d="M14 4.5 23 9.5l-9 5-9-5 9-5Z"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinejoin="round"
            />
            <path
              d="m5 14 9 5 9-5"
              stroke="currentColor"
              strokeOpacity="0.65"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="m5 18.5 9 5 9-5"
              stroke="currentColor"
              strokeOpacity="0.4"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="14" cy="9.5" r="2" fill="var(--green)" />
          </>
        ) : index === 2 ? (
          <>
            <circle
              cx="14"
              cy="14"
              r="9.5"
              stroke="currentColor"
              strokeOpacity="0.38"
              strokeWidth="1.65"
            />
            <path
              d="M6.5 14.5h3.2l2.1-4.8 3 8.6 2-3.8h4.7"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <circle cx="11.8" cy="9.7" r="1.9" fill="var(--green)" />
          </>
        ) : (
          <>
            <path
              d="M5.5 13 14 5.5l8.5 7.5"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path
              d="M8 11.5V22h12V11.5"
              stroke="currentColor"
              strokeWidth="1.65"
              strokeLinecap="round"
              strokeLinejoin="round"
            />
            <path d="M14 22v-5" stroke="var(--green)" strokeWidth="2.4" strokeLinecap="round" />
          </>
        )}
      </svg>
    </span>
  )
}

function Chip({
  icon: Icon,
  label,
  children,
  onClick,
  kind = '',
}: {
  icon: LucideIcon
  label: string
  children: ReactNode
  onClick: () => void
  kind?: string
}) {
  return (
    <button className={'taskChip ' + kind} type="button" aria-haspopup="dialog" onClick={onClick}>
      <span className="visuallyHidden">{label} </span>
      <Icon size={17} aria-hidden />
      {children}
      <ChevronDown aria-hidden size={15} />
    </button>
  )
}

function Options({ menu, close, children }: { menu: Menu; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null)
  useLayoutEffect(() => {
    const dialog = ref.current!
    if (typeof dialog.showModal === 'function') {
      if (!dialog.open) dialog.showModal()
    } else {
      dialog.setAttribute('open', '')
    }
    dialog.querySelector<HTMLButtonElement>('[aria-pressed=true]')?.focus({ preventScroll: true })
    return () => {
      if (dialog.open && typeof dialog.close === 'function') dialog.close()
      else dialog.removeAttribute('open')
    }
  }, [])
  return (
    <dialog
      className="taskOptions"
      ref={ref}
      aria-label={tr(menus[menu])}
      onCancel={(e) => {
        e.stopPropagation()
        e.preventDefault()
        close()
      }}
      onClick={(e) => {
        if (e.target === ref.current) close()
      }}
    >
      <section>
        <div className="taskHead">
          <h2>{tr(menus[menu])}</h2>
          <button type="button" aria-label={tr('Закрыть выбор')} className="icon" onClick={close}>
            <X />
          </button>
        </div>
        <div className="optionBody">{children}</div>
      </section>
    </dialog>
  )
}

function Option({
  selected,
  label,
  detail,
  mark,
  choose,
}: {
  selected: boolean
  label: string
  detail?: string
  mark: ReactNode
  choose: () => void
}) {
  return (
    <button
      type="button"
      className="taskOption"
      aria-pressed={selected}
      aria-label={label}
      onClick={choose}
    >
      {mark}
      <span>
        {label}
        {detail && <small>{detail}</small>}
      </span>
      {selected && <Check className="optionCheck" size={19} aria-hidden />}
    </button>
  )
}

function ClockFields({
  clock,
  setClock,
  zone,
}: {
  clock: string
  setClock: (v: string) => void
  zone: string
}) {
  return (
    <div className="clockRow" role="group" aria-label={tr('Время')}>
      <Clock3 size={20} />
      <span>
        {tr('Время')}
        <small>{zone.replaceAll('_', ' ')}</small>
      </span>
      <div className="clockFields">
        {([tr('Часы'), tr('Минуты')] as const).map((label, index) => (
          <label key={label}>
            <span className="visuallyHidden">{label}</span>
            <select
              aria-label={label}
              value={clock.split(':')[index]}
              onChange={(e) => {
                const next = clock.split(':')
                next[index] = e.target.value
                setClock(next.join(':'))
              }}
            >
              {Array.from({ length: index ? 60 : 24 }, (_, i) => (
                <option key={i}>{String(i).padStart(2, '0')}</option>
              ))}
            </select>
            <ChevronDown size={15} aria-hidden />
          </label>
        ))}
      </div>
    </div>
  )
}
const weekDays = [1, 2, 3, 4, 5, 6, 7]
function Weekly({
  value,
  onChange,
  first,
}: {
  value: Schedule
  onChange: (s: Schedule) => void
  first: string
}) {
  const days = value.days
  const change = (days: number[]) => onChange({ ...value, days })
  return (
    <div className="weekly">
      <div className="presetDays">
        {(
          [
            [tr('Каждый день'), weekDays],
            [tr('Будни'), weekDays.slice(0, 5)],
            [tr('Выходные'), [6, 7]],
          ] as const
        ).map(([label, list]) => (
          <button
            type="button"
            key={label}
            aria-pressed={list.join() === days.join()}
            onClick={() => change([...list])}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="weekRow" role="group" aria-label={tr('Дни недели')}>
        {weekDays.map((n) => (
          <button
            key={n}
            type="button"
            aria-label={dayName(n, true)}
            aria-pressed={days.includes(n)}
            onClick={() => change(days.includes(n) ? days.filter((d) => d !== n) : [...days, n].sort())}
          >
            {dayName(n)}
          </button>
        ))}
      </div>
      <ClockFields
        clock={value.time}
        setClock={(time) => onChange({ ...value, time })}
        zone={localZone}
      />
      <small aria-live="polite">
        {days.length ? (
          <>
            <CalendarDays size={15} /> {tr('Первый срок ·')} {first}
          </>
        ) : (
          <span className="taskError" role="alert">
            {tr('Выберите хотя бы один день недели.')}
          </span>
        )}
      </small>
    </div>
  )
}
function Deadline({ now, due, choose }: { now: number; due: number; choose: (due: number) => void }) {
  const zone = localZone
  const initialDue = validDue(due, now) ? due : now + day
  const [date, setDate] = useState(dateKey(initialDue, zone))
  const [clock, setClock] = useState(localTime(initialDue, zone))
  const at = zonedEpoch(date, clock, zone)
  const valid = at !== null && validDue(at, now)
  const todayKey = dateKey(now, zone)
  const choices = Array.from({ length: 8 }, (_, i) => {
    const value = shiftDateKey(todayKey, i)
    const noon = zonedEpoch(value, '12:00', zone) ?? now + i * day
    return {
      value,
      label: i === 0 ? tr('Сегодня') : i === 1 ? tr('Завтра') : calendarText(noon, zone, 'weekday'),
      num: calendarText(noon, zone, 'short').replace('.', ''),
    }
  })
  function selectDay(value: string) {
    setDate(value)
    const newDue = zonedEpoch(value, clock, zone)
    if (newDue !== null && newDue < now + hour)
      setClock(localTime(Math.ceil((now + hour + 60000) / 60000) * 60000, zone))
    if (newDue !== null && newDue > now + 7 * day)
      setClock(localTime(Math.floor((now + 7 * day) / 60000) * 60000, zone))
  }
  return (
    <form
      className="dateChooser"
      onSubmit={(e) => {
        e.preventDefault()
        if (valid && at !== null) choose(at)
      }}
    >
      <div className="quickDates">
        {(
          [
            [tr('3 часа'), 3],
            [tr('Сутки'), 24],
            [tr('3 дня'), 72],
            [tr('7 дней'), 168],
          ] as const
        ).map(([label, h]) => (
          <button
            type="button"
            key={h}
            onClick={() => {
              const time = Math.floor((now + h * hour) / 60000) * 60000
              setDate(dateKey(time, zone))
              setClock(localTime(time, zone))
            }}
          >
            {label}
          </button>
        ))}
      </div>
      <div className="dateGrid" role="group" aria-label={tr('Дата')}>
        {choices.map(({ value, label, num }) => (
          <button
            key={value}
            type="button"
            aria-pressed={date === value}
            disabled={
              (zonedEpoch(value, '23:59', zone) ?? 0) < now + hour ||
              (zonedEpoch(value, '00:00', zone) ?? Infinity) > now + day * 7
            }
            onClick={() => selectDay(value)}
          >
            <small>{label}</small>
            {num}
          </button>
        ))}
      </div>
      <ClockFields clock={clock} setClock={setClock} zone={zone} />
      <p className={valid ? 'dateHelp' : 'taskError'} aria-live="polite">
        {valid
          ? tr('До срока должно оставаться от 1 часа до 7 суток.')
          : tr('Проверьте время. До срока должно оставаться от 1 часа до 7 суток.')}
      </p>
      <button className="primary wide" disabled={!valid}>
        {tr('Готово')}
        {valid && at !== null && ' · ' + fmt(at, zone, now)}
      </button>
    </form>
  )
}

type ComposerProps = {
  props: Props
  base?: VisibleGoal
  close: () => void
  sign: (fromPledge?: boolean) => void
  busy: boolean
  error: string
  clearError: () => void
}
export function Create({ props, base, close, sign, busy, error, clearError }: ComposerProps) {
  const { d, run, now, open } = props
  const pro = !!d.insights
  const zone = localZone,
    key = 'draft-' + d.me.id
  const blank = (): Draft => {
    const tomorrow = shiftDateKey(dateKey(now, zone), 1)
    const dueDefault = zonedEpoch(tomorrow, '21:00', zone) ?? now + day
    return {
      title: '',
      result: '',
      category: 'Личное',
      proof: 'photo',
      mode: 'social',
      due: dueDefault,
      zone,
      shared: false,
      repeat: undefined,
    }
  }
  const init = (): Draft => {
    if (base)
      return {
        ...blank(),
        title: base.title,
        result: base.result,
        category: base.category,
        proof: base.proof,
        mode: 'social',
      }
    try {
      const stored: Draft | null = JSON.parse(localStorage.getItem(key) || 'null')
      if (
        stored &&
        typeof stored.title === 'string' &&
        typeof stored.result === 'string' &&
        Object.hasOwn(evidence, stored.proof) &&
        ['free', 'social'].includes(stored.mode) &&
        Number.isFinite(stored.due) &&
        (!stored.repeat ||
          (Array.isArray(stored.repeat.days) &&
            stored.repeat.days.every((n) => Number.isInteger(n) && n >= 1 && n <= 7) &&
            /^([01]\d|2[0-3]):[0-5]\d$/.test(stored.repeat.time)))
      ) {
        return {
          ...stored,
          autoWords:
            pro && stored.proof === 'text' && !stored.repeat && !stored.pledge
              ? stored.autoWords
              : undefined,
          mode: 'social',
          zone,
          shared: !!d.team && !d.me.demo && stored.shared,
          pledge: !stored.repeat && !d.me.demo && d.features?.ff_pledge_p2p ? stored.pledge : undefined,
        }
      }
    } catch {}
    return blank()
  }
  const [x, set] = useState(init)
  const previousRepeat = useRef<Schedule | undefined>(x.repeat)
  const [undo, saveUndo] = useState<Partial<Draft>>()
  const [review, showReview] = useState(
    () => sessionStorage.getItem('resume') === d.me.id && !!x.title && !!x.result,
  )
  const [menu, pick] = useState<Menu>()
  const [agreed, accept] = useState(false)
  const [attempted, validate] = useState(false)
  const [scheduleShifted, setScheduleShifted] = useState(false)
  const form = useRef<HTMLFormElement>(null)
  const content = useRef<HTMLDivElement>(null)
  const title = useRef<HTMLInputElement>(null)
  const result = useRef<HTMLTextAreaElement>(null)
  const drafted = useRef(false)
  const lastMenuTrigger = useRef<HTMLElement | null>(null)
  const skipDraftFlush = useRef(false)
  const persistDraftRef = useRef<() => void>(() => {})
  const template = templates.find(
    (t) =>
      tr(t.title) === x.title &&
      tr(t.result) === x.result &&
      t.category === x.category &&
      t.proof === x.proof,
  )
  const dirty = !!(x.title || x.result)
  const privacyEnabled = !!d.features?.ff_privacy_v2 && !d.me.demo
  const visibilityLabel = x.visibility ? tr(visibilityNames[x.visibility]) : tr('По настройкам профиля')
  const badTitle = !x.title.trim()
  const badResult = x.result.trim().length < 3
  const minute = Math.ceil(now / 60000)
  const first = useMemo(
    () => (x.repeat?.days.length ? nextDeadline(x.repeat, zone, minute * 60000 + hour) : 0),
    [x.repeat, zone, minute],
  )
  const due = x.repeat ? (review ? x.due : first) : x.due
  const badTime = x.repeat ? !first || first !== due : !validDue(x.due, now)
  function schedule(repeat?: Schedule) {
    if (repeat) previousRepeat.current = repeat
    patch({
      repeat,
      ...(repeat ? { pledge: undefined } : {}),
      ...(!repeat && !validDue(x.due, now) ? { due: blank().due } : {}),
    })
  }
  const friends = d.friends?.accepted ?? []
  const selected = friends.find((p) => p.id === (x.pledge?.reviewerId || x.reviewerId))
  const proof = evidence[x.proof]
  useEffect(() => {
    const resuming = sessionStorage.getItem('resume') === d.me.id
    sessionStorage.removeItem('resume')
    if (resuming && x.repeat && first && first !== x.due) {
      set((current) => ({ ...current, due: first }))
    }
  }, [])
  persistDraftRef.current = () => {
    if (base) return
    try {
      if (
        !dirty &&
        !x.repeat &&
        !x.autoWords &&
        !x.reviewerId &&
        !x.pledge &&
        !x.shared &&
        x.visibility === undefined &&
        x.hideTitle === undefined &&
        x.hideFailure === undefined &&
        x.mode === 'social' &&
        x.category === 'Личное' &&
        x.proof === 'photo' &&
        x.due === blank().due
      )
        localStorage.removeItem(key)
      else localStorage.setItem(key, JSON.stringify(x))
    } catch {}
  }
  useEffect(() => {
    const timer = setTimeout(() => persistDraftRef.current(), 250)
    return () => clearTimeout(timer)
  }, [x, key])
  useEffect(
    () => () => {
      if (!skipDraftFlush.current) persistDraftRef.current()
    },
    [],
  )
  // Keep the active field above the fixed action when a keyboard or rotation
  // reduces the scroll area. Normal typing should not move the page.
  useEffect(() => {
    const scroll = content.current!
    const keepFieldVisible = () => {
      const field = document.activeElement
      if (!field || !scroll.contains(field) || !field.matches('input, textarea, select')) return
      const rect = field.getBoundingClientRect()
      const area = scroll.getBoundingClientRect()
      if (rect.bottom > area.bottom || rect.top < area.top) field.scrollIntoView({ block: 'nearest' })
    }
    const observer = new ResizeObserver(keepFieldVisible)
    observer.observe(scroll)
    return () => observer.disconnect()
  }, [])
  function patch(change: Partial<Draft>, replace = false) {
    clearError()
    accept(false)
    setScheduleShifted(false)
    set((current) => {
      const next = { ...(replace ? blank() : current), ...change }
      if (next.repeat || next.pledge || next.proof !== 'text' || next.shared) delete next.autoWords
      return next
    })
  }
  function choose(change: Partial<Terms>) {
    patch(change)
    pick(undefined)
  }
  function openMenu(value: Menu) {
    lastMenuTrigger.current = document.activeElement as HTMLElement
    pick(value)
  }
  useLayoutEffect(() => {
    if (!menu && lastMenuTrigger.current) {
      lastMenuTrigger.current.focus({ preventScroll: true })
      lastMenuTrigger.current = null
    }
  }, [menu])
  function changeStep(toReview: boolean) {
    clearError()
    accept(false)
    showReview(toReview)
    content.current?.scrollTo(0, 0)
    requestAnimationFrame(() =>
      form.current?.querySelector<HTMLElement>('.taskHead h2')?.focus({ preventScroll: true }),
    )
  }
  function switchTemplate(t?: Template) {
    if (t && t === template) return
    if (t) {
      const { title, result, category, proof } = x
      saveUndo(undo ?? { title, result, category, proof, autoWords: x.autoWords })
      patch({ title: tr(t.title), result: tr(t.result), category: t.category, proof: t.proof })
    } else if (undo) {
      if (undo.repeat) previousRepeat.current = undo.repeat
      patch(undo, 'due' in undo)
      saveUndo(undefined)
    } else {
      saveUndo(x)
      previousRepeat.current = undefined
      patch({}, true)
    }
    validate(false)
  }
  function submit(e: FormEvent) {
    e.preventDefault()
    if (busy) return
    validate(true)
    const badCount =
      x.autoWords !== undefined &&
      (!pro || !Number.isInteger(x.autoWords) || x.autoWords < 10 || x.autoWords > 500)
    if (badTitle || badResult || badTime || badCount || !validPledge(x.pledge, d)) {
      if (review) {
        if (x.repeat && first > 0 && x.due !== first) {
          patch({ due: first })
          setScheduleShifted(true)
        }
        changeStep(false)
      }
      requestAnimationFrame(() => {
        const input = badTitle
          ? title.current
          : badResult
            ? result.current
            : (form.current?.querySelector<HTMLElement>(
                badTime
                  ? '.weekRow button, .taskDeadline'
                  : badCount
                    ? '#wordCount'
                    : '.pledgeBox [aria-invalid=true], .pledgeBox input:invalid, .pledgeBox select:invalid',
              ) ?? form.current?.querySelector<HTMLElement>('.pledgeBox [role=alert]'))
        input?.focus({ preventScroll: true })
        const field =
          input?.closest('.taskField, .weekly, .deadlineRow, .countFields, .pledgeAmount') || input
        field?.scrollIntoView({ block: 'nearest' })
      })
      return
    }
    if (!review) {
      if (x.repeat) patch({ due })
      if (!d.me.demo && !drafted.current) {
        drafted.current = true
        api('do', { action: 'analytics', name: 'contract_drafted' }).catch(() => {})
      }
      changeStep(true)
      return
    }
    if (d.me.demo) {
      sign()
      return
    }
    if (!agreed) return
    const { pledge, reviewerId: _reviewerId, autoWords, ...baseTerms } = x
    void run(
      {
        action: 'activate',
        ...(pledge ? { pledge: { ...pledge, accepted: agreed } } : {}),
        ...(autoWords ? { autoWords } : {}),
        ...(!autoWords && !pledge && selected ? { reviewerId: selected.id } : {}),
        terms: { ...baseTerms, mode: 'social', title: x.title.trim(), result: x.result.trim() },
        accept: agreed,
      },
      tr('Обязательство начато'),
      true,
    ).then((id) => {
      if (id) {
        skipDraftFlush.current = true
        try {
          localStorage.removeItem(key)
        } catch {}
        close()
        open('detail', id)
      }
    })
  }
  return (
    <>
      <form className="taskForm" ref={form} onSubmit={submit} noValidate aria-busy={busy}>
        <div className="taskHead">
          {review && (
            <button
              type="button"
              className="icon"
              aria-label={tr('Назад')}
              onClick={() => changeStep(false)}
            >
              <ArrowLeft />
            </button>
          )}
          <h2 tabIndex={-1}>{review ? tr('Проверьте условия') : tr('Новое обязательство')}</h2>
          <LanguagePicker compact />
          <button type="button" className="icon" aria-label={tr('Закрыть')} onClick={close}>
            <X />
          </button>
        </div>
        <div className="taskScroll" ref={content}>
          {d.me.blocked && <p className="notice">{tr('Создание и приглашения приостановлены')}</p>}
          {!review ? (
            <div className={'taskDraft taskStage' + (x.repeat ? ' repeating' : '')}>
              <div className="frequency" role="group" aria-label={tr('Тип задачи')}>
                <button type="button" aria-pressed={!x.repeat} onClick={() => schedule()}>
                  <CalendarCheck />
                  {tr('Разовая')}
                </button>
                <button
                  type="button"
                  aria-pressed={!!x.repeat}
                  onClick={() =>
                    schedule(previousRepeat.current || { days: weekDays, time: localTime(x.due, zone) })
                  }
                >
                  <Repeat2 />
                  {tr('Повторяющаяся')}
                </button>
              </div>
              {x.repeat && (
                <Weekly
                  value={x.repeat}
                  onChange={schedule}
                  first={first ? fmt(first, zone, now) : ''}
                />
              )}
              <div className="taskField">
                <div className="taskLine">
                  <label htmlFor="taskTitle">{tr('Цель')}</label>
                  <Chip
                    label={tr('Категория')}
                    icon={Tag}
                    kind="categoryChip"
                    onClick={() => openMenu('category')}
                  >
                    {tr(x.category)}
                  </Chip>
                </div>
                <div className="templateHead">
                  <input
                    id="taskTitle"
                    ref={title}
                    value={x.title}
                    maxLength={100}
                    required
                    aria-invalid={attempted && badTitle}
                    aria-describedby={attempted && badTitle ? 'titleError' : undefined}
                    placeholder={tr('Например, пробежать 5 км')}
                    enterKeyHint="next"
                    onKeyDown={(e) => {
                      if (e.key === 'Enter' && !e.nativeEvent.isComposing) {
                        e.preventDefault()
                        result.current?.focus()
                      }
                    }}
                    onChange={(e) => {
                      saveUndo(undefined)
                      patch({ title: e.target.value })
                    }}
                  />
                  {(undo || dirty) && (
                    <button
                      type="button"
                      onClick={() => switchTemplate()}
                      aria-label={undo ? tr('Отменить') : tr('Сбросить черновик')}
                      title={undo ? tr('Отменить') : tr('Сбросить черновик')}
                    >
                      {undo ? <Undo2 size={17} /> : <RotateCcw size={16} />}
                      <span>{undo ? tr('Отменить') : tr('Сбросить')}</span>
                    </button>
                  )}
                </div>
                {attempted && badTitle && (
                  <p id="titleError" className="taskError" role="alert">
                    {tr('Напишите, что хотите сделать.')}
                  </p>
                )}
                <div className="taskTemplates" role="group" aria-label={tr('Шаблоны')}>
                  <span aria-hidden="true">{tr('Шаблоны')}</span>
                  {templates.map((t) => (
                    <button
                      key={t.label}
                      type="button"
                      title={tr(t.title)}
                      aria-pressed={template === t}
                      onClick={() => switchTemplate(t)}
                    >
                      <Illustration category={t.category} />
                      {tr(t.label)}
                    </button>
                  ))}
                </div>
              </div>
              <div className="taskField">
                <div className="taskLine">
                  <label htmlFor="taskResult">{tr('Результат')}</label>
                  <Chip label={tr('Формат отчёта')} icon={proof.icon} onClick={() => openMenu('proof')}>
                    {tr(proofs[x.proof])}
                  </Chip>
                </div>
                <textarea
                  id="taskResult"
                  ref={result}
                  value={x.result}
                  minLength={3}
                  maxLength={600}
                  rows={2}
                  aria-invalid={attempted && badResult}
                  aria-describedby={attempted && badResult ? 'resultError' : undefined}
                  required
                  placeholder={tr(proof.hint)}
                  onChange={(e) => {
                    saveUndo(undefined)
                    patch({ result: e.target.value })
                  }}
                />
                {attempted && badResult && (
                  <p id="resultError" className="taskError" role="alert">
                    {tr('Опишите результат хотя бы тремя символами.')}
                  </p>
                )}
                {x.result.length > 500 && <small className="taskCount">{x.result.length} / 600</small>}
              </div>
              <div className="taskSettings">
                {x.repeat && scheduleShifted && (
                  <p className="taskError" role="alert">
                    {tr('Ближайший срок изменился. Проверьте расписание ещё раз.')}
                  </p>
                )}
                {!x.repeat && (
                  <div className="deadlineRow">
                    <button
                      className="settingRow taskDeadline"
                      type="button"
                      aria-haspopup="dialog"
                      aria-label={tr('Срок выполнения') + ' ' + fmt(x.due, zone, now)}
                      aria-describedby={badTime ? 'dueError' : undefined}
                      onClick={() => openMenu('due')}
                    >
                      <CalendarDays aria-hidden size={18} />
                      <span>{tr('Срок')}</span>
                      <strong>{fmt(x.due, zone, now)}</strong>
                      <ChevronDown size={16} aria-hidden />
                    </button>
                    {badTime && (
                      <p id="dueError" className="taskError" role="alert">
                        {tr('Укажите новый срок от 1 часа до 7 суток.')}
                      </p>
                    )}
                  </div>
                )}
                <div className="peerSetup" data-testid="peer-setup">
                  {x.autoWords === undefined &&
                    !x.pledge &&
                    (friends.length ? (
                      <label className="settingRow reviewerSelect">
                        <UserRound size={18} aria-hidden />
                        <span>{tr('Проверка другом')}</span>
                        <strong>{selected?.name || tr('По ссылке')}</strong>
                        <ChevronDown size={16} aria-hidden />
                        <select
                          aria-label={tr('Кто проверит цель')}
                          value={selected?.id || ''}
                          onChange={(e) => patch({ reviewerId: e.target.value })}
                        >
                          <option value="">{tr('Пригласить по ссылке после старта')}</option>
                          {friends.map((f) => (
                            <option key={f.id} value={f.id}>
                              {f.name} · {f.id.slice(-6)}
                            </option>
                          ))}
                        </select>
                      </label>
                    ) : (
                      <details onToggle={revealDetails}>
                        <summary className="settingRow">
                          <UserRound size={18} aria-hidden />
                          <span>{tr('Проверка другом')}</span>
                          <strong>{tr('По ссылке')}</strong>
                          <ChevronDown size={16} aria-hidden />
                        </summary>
                        <p>{tr('После старта отправьте другу ссылку на проверку.')}</p>
                      </details>
                    ))}
                  {x.autoWords === undefined &&
                    !x.repeat &&
                    (d.me.demo ? (
                      <details onToggle={revealDetails}>
                        <summary className="settingRow">
                          <Wallet size={18} aria-hidden />
                          <span>{tr('Цена слова')}</span>
                          <strong>{tr('Без ставки')}</strong>
                          <ChevronDown size={16} aria-hidden />
                        </summary>
                        <div className="pledgeHelp">
                          <p>
                            {tr(
                              'Войдите и добавьте друга, чтобы указать сумму. Можно начать бесплатно.',
                            )}
                          </p>
                          <button type="button" onClick={() => sign(true)}>
                            {tr('Создать профиль или войти')} <ArrowRight size={16} />
                          </button>
                        </div>
                      </details>
                    ) : (
                      d.features?.ff_pledge_p2p && (
                        <PledgeComposerSection
                          d={d}
                          onInvite={() => open('profile', 'friends')}
                          value={x.pledge}
                          reviewerId={selected?.id}
                          attempted={attempted}
                          onChange={(pledge) => {
                            if (pledge && !x.pledge) {
                              requestAnimationFrame(() => {
                                form.current
                                  ?.querySelector('.pledgeEditor')
                                  ?.scrollIntoView({ block: 'start' })
                              })
                            }
                            patch({
                              pledge,
                              reviewerId: pledge?.reviewerId || x.pledge?.reviewerId || x.reviewerId,
                            })
                          }}
                        />
                      )
                    ))}
                  {!x.repeat && !x.pledge && (pro || x.autoWords !== undefined) && (
                    <div>
                      <label className="settingRow autoSwitch">
                        <FileText size={18} aria-hidden />
                        <span>{tr('Автопроверка объёма текста')} · Pro</span>
                        <input
                          type="checkbox"
                          checked={x.autoWords !== undefined}
                          onChange={(e) =>
                            patch(
                              e.target.checked
                                ? {
                                    autoWords: 100,
                                    proof: 'text',
                                    shared: false,
                                    visibility: 'private',
                                    reviewerId: undefined,
                                  }
                                : { autoWords: undefined },
                            )
                          }
                        />
                      </label>
                      {x.autoWords !== undefined && (
                        <div className="countFields">
                          <label>
                            {tr('Минимум слов')}
                            <input
                              id="wordCount"
                              type="number"
                              min={10}
                              max={500}
                              step={1}
                              required
                              value={x.autoWords || ''}
                              onChange={(e) => patch({ autoWords: Number(e.target.value) })}
                            />
                          </label>
                          <small>
                            {tr(
                              'От 10 до 500 слов. ANT считает слова, но не оценивает содержание. Только без ставки.',
                            )}
                          </small>
                          {!pro && <p role="alert">{tr('Нужен ANT Pro или Party')}</p>}
                          {attempted &&
                            (!Number.isInteger(x.autoWords) ||
                              x.autoWords < 10 ||
                              x.autoWords > 500) && (
                              <p className="taskError" role="alert">
                                {tr('Введите целое число от 10 до 500')}
                              </p>
                            )}
                        </div>
                      )}
                    </div>
                  )}
                </div>
                {x.autoWords === undefined && !d.me.demo && (d.team || privacyEnabled) && (
                  <details onToggle={revealDetails}>
                    <summary className="settingRow">
                      <Eye size={18} aria-hidden />
                      <span>{tr('Видимость')}</span>
                      <strong>
                        {x.shared
                          ? tr('Участники пати')
                          : privacyEnabled
                            ? visibilityLabel
                            : tr('Скрыто')}
                      </strong>
                      <ChevronDown size={16} aria-hidden />
                    </summary>
                    <div className="privacyFields">
                      {d.team && (
                        <label className="check taskShare">
                          <input
                            type="checkbox"
                            checked={x.shared}
                            onChange={(e) =>
                              patch({
                                shared: e.target.checked,
                                ...(!e.target.checked && x.visibility === 'party'
                                  ? { visibility: 'private' }
                                  : {}),
                              })
                            }
                          />
                          {tr('Показывать название и статус в пати')}
                        </label>
                      )}
                      {privacyEnabled && (
                        <>
                          <div className="privacyChoice">
                            <span>{tr('Видимость')}</span>
                            <select
                              aria-label={tr('Видимость')}
                              value={x.visibility ?? ''}
                              onChange={(e) =>
                                patch({
                                  visibility: (e.target.value || undefined) as typeof x.visibility,
                                  ...(e.target.value === 'party'
                                    ? { shared: true }
                                    : x.visibility === 'party' || e.target.value === 'private'
                                      ? { shared: false }
                                      : {}),
                                })
                              }
                            >
                              <option value="">{tr('По настройкам профиля')}</option>
                              <option value="private">{tr('Только я')}</option>
                              <option value="partner">{tr('Партнёр')}</option>
                              <option value="friends">{tr('Друзья')}</option>
                              {d.team && <option value="party">{tr('Участники пати')}</option>}
                              <option value="link">{tr('По ссылке')}</option>
                            </select>
                          </div>
                          <label className="check taskShare">
                            <input
                              type="checkbox"
                              checked={x.hideTitle ?? Boolean(d.privacy?.hideTitles)}
                              onChange={(e) => patch({ hideTitle: e.target.checked })}
                            />
                            {tr('Скрыть название от других')}
                          </label>
                          <label className="check taskShare">
                            <input
                              type="checkbox"
                              checked={x.hideFailure ?? Boolean(d.privacy?.hideFailures)}
                              onChange={(e) => patch({ hideFailure: e.target.checked })}
                            />
                            {tr('Скрыть провал от других')}
                          </label>
                        </>
                      )}
                    </div>
                  </details>
                )}
              </div>
            </div>
          ) : (
            <div className="taskReview taskStage">
              <div className="reviewTop">
                <div>
                  <p>{tr(x.category)}</p>
                  <h3>{x.title}</h3>
                </div>
                <Illustration category={x.category} />
              </div>
              <div className="reviewResult">
                <p>{tr('Ожидаемый результат')}</p>
                <div>{x.result}</div>
              </div>
              <div className="reviewDetails">
                {x.repeat && (
                  <div>
                    <Repeat2 />
                    {tr('Повторы')}
                    <b>{scheduleLabel(x.repeat)}</b>
                  </div>
                )}
                <div>
                  <CalendarDays />
                  {x.repeat ? tr('Первый срок') : tr('Срок')}
                  <b>
                    {fmt(x.due, zone, now)}
                    <small>{zone.replaceAll('_', ' ')}</small>
                  </b>
                </div>
                <div>
                  <proof.icon />
                  {tr('Отчёт')}
                  <b>{tr(proofs[x.proof])}</b>
                </div>
                <div>
                  <UserRound />
                  {tr('Проверит')}
                  <b>
                    {x.autoWords
                      ? tr('Автопроверка') + ' · ' + x.autoWords + ' ' + tr('слов')
                      : selected?.name || tr('Друг по ссылке')}
                  </b>
                </div>
                {privacyEnabled && (
                  <div>
                    <Eye />
                    {tr('Видимость')}
                    <b>{visibilityLabel}</b>
                  </div>
                )}
                {d.team && !d.me.demo && (
                  <div>
                    <Users />
                    {tr('В пати')}
                    <b>{x.shared ? tr('Название и статус') : tr('Скрыто')}</b>
                  </div>
                )}
              </div>
              {x.pledge && <PledgeReviewSummary value={x.pledge} d={d} />}
              <button type="button" className="editTask" onClick={() => changeStep(false)}>
                <Pencil size={16} />
                {tr('Изменить условия')}
              </button>
              <div className="reviewRules">
                {x.repeat && (
                  <p>
                    {tr(
                      'После каждого срока появится следующая задача. У каждого повтора свой отчёт. Остановить повторы можно в карточке цели.',
                    )}
                  </p>
                )}
                {x.repeat && x.mode === 'social' && (
                  <p>{tr('На каждый повтор друга нужно приглашать заново.')}</p>
                )}
                <b>
                  <LockKeyhole size={17} />
                  {tr('После старта условия фиксируются')}
                </b>
                <p>
                  {x.pledge
                    ? tr('До сдачи отчёта можно один раз взять паузу на сутки. Если пропустите срок, на апелляцию будет 48 часов. Отказ друга можно оспорить до согласия с переводом.')
                    : tr('Одна пауза на 24 часа до сдачи отчёта. Отмена и пропуск влияют на статистику. На апелляцию есть 48 часов.')}
                </p>
                <p>
                  {x.autoWords
                    ? tr(
                        'От 10 до 500 слов. ANT считает слова, но не оценивает содержание. Только без ставки.',
                      )
                    : x.pledge
                      ? tr('Если друг не проверит отчёт за сутки, перевод не потребуется.')
                      : selected
                        ? tr('Друг получит уведомление после старта.')
                        : tr('После старта отправьте другу ссылку на проверку.')}
                </p>
              </div>
              {d.me.demo ? (
                <p className="taskHint">
                  {tr('Войдите или создайте профиль. Черновик останется с вами.')}
                </p>
              ) : (
                <label className="check taskAccept">
                  <input
                    type="checkbox"
                    required
                    checked={agreed}
                    onChange={(e) => accept(e.target.checked)}
                  />
                  {tr('Принимаю условия обязательства')}
                </label>
              )}
            </div>
          )}
        </div>
        <div className="taskActions">
          {error && (
            <div className="taskError" role="alert">
              {tr(error)}
              <button type="button" aria-label={tr('Скрыть ошибку')} onClick={clearError}>
                <X size={17} />
              </button>
            </div>
          )}
          <button
            type="submit"
            className="primary wide"
            disabled={busy || (review && !d.me.demo && !agreed)}
          >
            {busy
              ? tr('Сохранение…')
              : !review
                ? tr('Продолжить')
                : d.me.demo
                  ? tr('Создать профиль или войти')
                  : tr('Начать обязательство')}
            {!busy && (review ? <ArrowUpRight /> : <ArrowRight />)}
          </button>
        </div>
      </form>
      {menu && (
        <Options menu={menu} close={() => pick(undefined)}>
          {menu === 'due' && <Deadline now={now} due={x.due} choose={(due) => choose({ due, zone })} />}
          {menu === 'category' &&
            templates.map((t) => (
              <Option
                key={t.category}
                label={tr(t.category)}
                selected={x.category === t.category}
                mark={<Illustration category={t.category} />}
                choose={() => choose({ category: t.category })}
              />
            ))}
          {menu === 'proof' &&
            (Object.keys(evidence) as Proof[]).map((p) => {
              const option = evidence[p]
              return (
                <Option
                  key={p}
                  label={tr(proofs[p])}
                  detail={tr(option.detail)}
                  selected={p === x.proof}
                  mark={<option.icon />}
                  choose={() => choose({ proof: p })}
                />
              )
            })}
        </Options>
      )}
    </>
  )
}
