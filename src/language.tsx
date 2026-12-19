import { useSyncExternalStore } from 'react'
import { ChevronDown } from 'lucide-react'
import { dateKey, type Data, type Schedule, type Person, type VisibleGoal } from '../shared'

const languages = {
  RU: { name: 'Русский', locale: 'ru-RU' },
  EN: { name: 'English', locale: 'en-GB' },
  KZ: { name: 'Қазақша', locale: 'kk-KZ' },
}
type Language = keyof typeof languages
const codes = Object.keys(languages) as Language[]
function parse(value: string | null): Language {
  return codes.find((k) => k === value) ?? 'RU'
}
let language = parse(localStorage.getItem('ant.lang'))
let desired = language
const loaded: Partial<Record<'EN' | 'KZ', Record<string, string>>> = {}
const pending: Partial<Record<'EN' | 'KZ', Promise<void>>> = {}
const listeners = new Set<() => void>()
function subscribe(cb: () => void) {
  listeners.add(cb)
  return () => {
    listeners.delete(cb)
  }
}
export async function ensureLanguage(lang: Language = desired): Promise<void> {
  if (lang === 'RU' || loaded[lang]) return
  if (!pending[lang]) {
    pending[lang] = (lang === 'EN' ? import('./messages-en') : import('./messages-kz'))
      .then((m) => {
        loaded[lang] = m.default
      })
      .catch(() => {
        delete pending[lang]
      })
  }
  await pending[lang]
}
function update(lang: Language) {
  language = lang
  document.documentElement.lang = locale()
  document.title = tr('ANT — Держи слово')
  for (const cb of listeners) cb()
}
export function locale() {
  return languages[language].locale
}
export function tr(key: string): string {
  if (language === 'RU') return key
  const dict = loaded[language]
  return dict && Object.prototype.hasOwnProperty.call(dict, key) ? dict[key] : key
}
export function useLanguage() {
  return useSyncExternalStore(subscribe, () => language)
}
function applyLanguage(lang: Language) {
  desired = lang
  if (lang === 'RU' || loaded[lang]) {
    update(lang)
    return
  }
  void ensureLanguage(lang).then(() => {
    if (desired === lang) update(lang)
  })
}
function setLanguage(lang: Language) {
  localStorage.setItem('ant.lang', lang)
  applyLanguage(lang)
}
window.addEventListener('storage', (event) => {
  if (event.key === 'ant.lang') applyLanguage(parse(event.newValue))
})
applyLanguage(language)
export function LanguagePicker({ compact = false }: { compact?: boolean }) {
  const lang = useLanguage()
  return compact ? (
    <label className="langPicker">
      <span aria-hidden>{lang}</span>
      <ChevronDown size={14} aria-hidden />
      <select aria-label={tr('Язык')} value={lang} onChange={(e) => setLanguage(parse(e.target.value))}>
        {codes.map((code) => (
          <option key={code} value={code} lang={languages[code].locale}>
            {code} · {languages[code].name}
          </option>
        ))}
      </select>
    </label>
  ) : (
    <div className="languageOptions" role="group" aria-label={tr('Язык')}>
      <b>{tr('Язык')}</b>
      {codes.map((code) => (
        <button
          key={code}
          type="button"
          title={languages[code].name}
          onClick={() => setLanguage(code)}
          aria-pressed={code === lang}
        >
          {code}
        </button>
      ))}
    </div>
  )
}
const weekdayFormatters = new Map<string, Intl.DateTimeFormat>()
const calendarFormatters = new Map<string, Intl.DateTimeFormat>()
function getFormatter(
  cache: Map<string, Intl.DateTimeFormat>,
  key: string,
  localeCode: string,
  options: Intl.DateTimeFormatOptions,
) {
  let fmt = cache.get(key)
  if (!fmt) {
    fmt = new Intl.DateTimeFormat(localeCode, options)
    cache.set(key, fmt)
  }
  return fmt
}
const shortNames = {
  RU: ['Пн', 'Вт', 'Ср', 'Чт', 'Пт', 'Сб', 'Вс'],
  EN: ['Mo', 'Tu', 'We', 'Th', 'Fr', 'Sa', 'Su'],
  KZ: ['Дс', 'Сс', 'Ср', 'Бс', 'Жм', 'Сб', 'Жс'],
}
export function dayName(n: number, full = false) {
  if (!full) return shortNames[language][n - 1]
  if (language === 'KZ')
    return ['Дүйсенбі', 'Сейсенбі', 'Сәрсенбі', 'Бейсенбі', 'Жұма', 'Сенбі', 'Жексенбі'][n - 1]
  const loc = locale()
  const weekday = getFormatter(weekdayFormatters, loc, loc, {
    weekday: 'long',
    timeZone: 'UTC',
  }).format(new Date(Date.UTC(2024, 0, n)))
  return weekday[0].toUpperCase() + weekday.slice(1)
}
// Some mobile browsers have no Kazakh CLDR data and would render “M12” as a month.
const months = [
  'қаңтар',
  'ақпан',
  'наурыз',
  'сәуір',
  'мамыр',
  'маусым',
  'шілде',
  'тамыз',
  'қыркүйек',
  'қазан',
  'қараша',
  'желтоқсан',
]
export function calendarText(t: number, zone: string, style: 'long' | 'short' | 'weekday') {
  const local = new Date(dateKey(t, zone))
  const n = local.getUTCDay() || 7
  if (style === 'weekday') return dayName(n)
  if (language === 'KZ') {
    const month = months[local.getUTCMonth()]
    return (
      (style === 'long' ? dayName(n, true) + ', ' : '') +
      local.getUTCDate() +
      ' ' +
      (style === 'long' ? month : month.slice(0, 3))
    )
  }
  const loc = locale()
  return getFormatter(calendarFormatters, loc + ':' + style, loc, {
    timeZone: 'UTC',
    weekday: style === 'long' ? 'long' : undefined,
    day: 'numeric',
    month: style,
  })
    .format(local)
    .replace(/^./, (c) => c.toUpperCase())
}
export function scheduleLabel(schedule: Schedule) {
  const key = schedule.days.join('')
  const label =
    key === '1234567'
      ? tr('Каждый день')
      : key === '12345'
        ? tr('Будни')
        : key === '67'
          ? tr('Выходные')
          : schedule.days.map((d) => dayName(d)).join(', ')
  return label + ' · ' + schedule.time
}
// Translate system fragments without translating text supplied by the person who created a goal.
export function systemText(text: string): string {
  if (language === 'RU' || !text) return text
  const dict = loaded[language]
  if (dict && Object.prototype.hasOwnProperty.call(dict, text)) return dict[text]
  for (const key of [
    'Пропущен срок ·',
    'Напоминание ·',
    'Результат подтверждён ·',
    'Результат не подтверждён ·',
    'Решение администратора ·',
    'Проверка передана администратору.',
    'Нужно уточнение.',
    'Есть сомнение.',
  ]) {
    if (!text.startsWith(key + ' ')) continue
    const rest = text.slice(key.length + 1)
    const translated = key === 'Пропущен срок ·' ? tr('Пропущен срок') + ' ·' : tr(key)
    return (
      translated +
      ' ' +
      (key === 'Проверка передана администратору.'
        ? systemText(rest)
        : rest === 'Проверьте результат друга'
          ? tr(rest)
          : rest)
    )
  }
  for (const key of [
    'теперь в пати',
    'готов проверить результат. Подтвердите назначение.',
    'отправил отчёт на проверку',
    'мин',
  ]) {
    if (text.endsWith(' ' + key)) return text.slice(0, -key.length) + tr(key)
  }
  if (text.startsWith('Возврат D')) return tr('Возврат D') + text.slice('Возврат D'.length)
  return text
}
export function localizedDemo(data: Data, lang: Language): Data {
  if (!data.me.demo || lang === 'RU') return data
  function person<T extends Person>(p: T): T {
    return { ...p, name: tr(p.name) }
  }
  const goal = (g: VisibleGoal): VisibleGoal => ({
    ...g,
    title: tr(g.title),
    result: tr(g.result),
    author: person(g.author),
    reviewer: g.reviewer && person(g.reviewer),
    submissions: g.submissions.map((r) => (r.sample ? { ...r, text: tr(r.text) } : r)),
  })
  const team = data.team
  return {
    ...data,
    me: person(data.me),
    mine: data.mine.map(goal),
    reviews: data.reviews.map(goal),
    team: team && {
      ...team,
      name: tr(team.name),
      members: team.members.map(person),
      feed: team.feed.map((p) => ({ ...p, author: person(p.author), title: tr(p.title) })),
    },
  }
}
