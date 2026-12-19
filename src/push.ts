import { dateKey, localTime } from '../shared'

export type LangCode = 'RU' | 'EN' | 'KZ'
export type PushScenario =
  'pre_deadline' | 'streak_gentle' | 'milestone' | 'social_review' | 'recovery' | 'daily_focus'

const PHRASES: Record<LangCode, readonly string[]> = {
  RU: [
    'Один честный шаг сегодня сильнее идеального плана на потом.',
    'Начни с пяти минут — спокойный темп сделает остальное.',
    'Слово, данное себе, строится из маленьких выполненных дел.',
    'Тихий прогресс каждый день важнее громких рывков.',
    'Не нужен идеальный момент — достаточно следующего простого действия.',
    'Пауза допустима. Главное — спокойно вернуться к своему плану.',
    'Фокус на одном обещании сегодня снимает лишний шум.',
    'Дисциплина — это забота о себе в будущем, а не жёсткость.',
  ],
  EN: [
    'One honest step today beats a perfect plan for later.',
    'Start with five minutes — steady pace handles the rest.',
    'A promise to yourself is built from small finished actions.',
    'Quiet daily progress matters more than rare bursts.',
    'You do not need the ideal moment — just the next simple move.',
    'A pause is fine. What matters is returning calmly to your plan.',
    'Focusing on one promise today clears away the noise.',
    'Discipline is care for your future self, not pressure.',
  ],
  KZ: [
    'Бүгінгі бір адал қадам кейінге қалдырылған мінсіз жоспардан күштірек.',
    'Бес минуттан баста — сабырлы қарқын қалғанын жасайды.',
    'Өзіңе берген уәде кішкентай орындалған істерден құралады.',
    'Күн сайынғы тыныш ілгерілеу сирек серпілістерден маңыздырақ.',
    'Мінсіз сәтті күтудің қажеті жоқ — келесі қарапайым қадам жеткілікті.',
    'Үзіліс жасауға болады. Ең бастысы — жоспарға сабырмен оралу.',
    'Бүгін бір уәдеге назар аудару артық шуды азайтады.',
    'Тәртіп — қысым емес, болашақ өзіңе деген қамқорлық.',
  ],
}

const KEY_ENABLED = 'ant.push.enabled'
const KEY_MOTIVATION = 'ant.push.motivation'
const KEY_LAST_DAY = 'ant.push.lastDay'
const KEY_PHRASE_IDX = 'ant.push.idx'

export interface PushContext {
  activeCount: number
  pendingReviews: number
  streak: number
  nextGoalTitle?: string
  doneToday: boolean
  daysSinceLastDone?: number
}

export function pickMotivationalPhrase(lang: LangCode, index?: number): string {
  const list = PHRASES[lang] || PHRASES.RU
  if (typeof index === 'number' && Number.isFinite(index)) {
    return list[((index % list.length) + list.length) % list.length]
  }
  const dayIndex = Math.floor(Date.now() / 86400000)
  return list[dayIndex % list.length]
}

export function buildScenarioMessage(
  lang: LangCode,
  ctx: PushContext,
): { scenario: PushScenario; title: string; body: string; url: string } {
  if (ctx.pendingReviews > 0) {
    return {
      scenario: 'social_review',
      title:
        lang === 'EN'
          ? 'ANT · Friend check-in'
          : lang === 'KZ'
            ? 'ANT · Досты тексеру'
            : 'ANT · Проверка друга',
      body:
        lang === 'EN'
          ? `${ctx.pendingReviews} report waiting for your quick look.`
          : lang === 'KZ'
            ? `${ctx.pendingReviews} есеп сіздің қысқа тексеруіңізді күтуде.`
            : `Отчётов на проверку: ${ctx.pendingReviews}. Пара минут — и друг закроет шаг.`,
      url: '/?target=party',
    }
  }
  if (ctx.doneToday && [3, 7, 14, 30, 100].includes(ctx.streak)) {
    return {
      scenario: 'milestone',
      title:
        lang === 'EN'
          ? 'ANT · Rhythm built'
          : lang === 'KZ'
            ? 'ANT · Жүйе қалыптасты'
            : 'ANT · Новая веха',
      body:
        lang === 'EN'
          ? `${ctx.streak} days in a row. Calm, steady consistency.`
          : lang === 'KZ'
            ? `Қатарынан ${ctx.streak} күн. Сабырлы әрі тұрақты қарқын.`
            : `${ctx.streak} дн. подряд. Спокойный ритм уже работает на вас.`,
      url: '/?target=party',
    }
  }
  if (ctx.activeCount > 0 && !ctx.doneToday && ctx.streak >= 3) {
    return {
      scenario: 'streak_gentle',
      title:
        lang === 'EN'
          ? 'ANT · Keep your rhythm'
          : lang === 'KZ'
            ? 'ANT · Қарқынды сақта'
            : 'ANT · Поддержим ритм',
      body:
        lang === 'EN'
          ? `No pressure — even one small step keeps your ${ctx.streak}-day rhythm going.`
          : lang === 'KZ'
            ? `Қысымсыз: бір кішкентай қадам ${ctx.streak} күндік ырғақты сақтайды.`
            : `Без давления: даже один небольшой шаг сохранит серию ${ctx.streak} дн.`,
      url: '/',
    }
  }
  if (ctx.activeCount > 0 && ctx.nextGoalTitle) {
    return {
      scenario: 'pre_deadline',
      title:
        lang === 'EN' ? 'ANT · Focus today' : lang === 'KZ' ? 'ANT · Бүгінгі фокус' : 'ANT · Фокус дня',
      body:
        lang === 'EN'
          ? `${ctx.nextGoalTitle}. Five calm minutes is a solid start.`
          : lang === 'KZ'
            ? `${ctx.nextGoalTitle}. Бес минуттан бастау — жақсы қадам.`
            : `${ctx.nextGoalTitle}. Пять спокойных минут — уже хорошее начало.`,
      url: '/',
    }
  }
  if ((ctx.daysSinceLastDone ?? 0) >= 3) {
    return {
      scenario: 'recovery',
      title:
        lang === 'EN'
          ? 'ANT · Clean slate'
          : lang === 'KZ'
            ? 'ANT · Жаңа бастама'
            : 'ANT · Спокойный возврат',
      body:
        lang === 'EN'
          ? 'Life happens. Start fresh with one simple promise whenever you are ready.'
          : lang === 'KZ'
            ? 'Бәрі қалыпты. Дайын болған кезде бір қарапайым уәдеден жаңадан бастаңыз.'
            : 'Пауза — это нормально. Когда будете готовы, начните с одного простого шага.',
      url: '/?new=1',
    }
  }
  return {
    scenario: 'daily_focus',
    title: lang === 'EN' ? 'ANT · Daily focus' : lang === 'KZ' ? 'ANT · Күн фокусы' : 'ANT · Фокус дня',
    body: pickMotivationalPhrase(lang, getPhraseIndex()),
    url: '/',
  }
}

export function nextPhraseIndex(): number {
  let cur = 0
  try {
    cur = Number(localStorage.getItem(KEY_PHRASE_IDX) || '0')
  } catch {}
  const next = Number.isFinite(cur) ? cur + 1 : 1
  try {
    localStorage.setItem(KEY_PHRASE_IDX, String(next))
  } catch {}
  return next
}

export function getPhraseIndex(): number {
  try {
    const raw = localStorage.getItem(KEY_PHRASE_IDX)
    const cur = Number(raw || '')
    if (raw !== null && Number.isFinite(cur)) return cur
  } catch {}
  return Math.floor(Date.now() / 86400000)
}

export function supportsNotifications(): boolean {
  return typeof window !== 'undefined' && 'Notification' in window
}

export function notificationPermission(): NotificationPermission | 'unsupported' {
  if (!supportsNotifications()) return 'unsupported'
  try {
    return Notification.permission
  } catch {
    return 'unsupported'
  }
}

export function isPushEnabled(): boolean {
  try {
    return localStorage.getItem(KEY_ENABLED) === '1' && notificationPermission() === 'granted'
  } catch {
    return false
  }
}

export function isMotivationEnabled(): boolean {
  try {
    return localStorage.getItem(KEY_MOTIVATION) !== '0'
  } catch {
    return true
  }
}

export function setPushEnabled(enabled: boolean) {
  try {
    localStorage.setItem(KEY_ENABLED, enabled ? '1' : '0')
  } catch {}
}

export function setMotivationEnabled(enabled: boolean) {
  try {
    localStorage.setItem(KEY_MOTIVATION, enabled ? '1' : '0')
  } catch {}
}

export function isInQuietHours(
  quiet: string,
  endQuiet: string,
  zone: string,
  now = Date.now(),
): boolean {
  if (!quiet || !endQuiet || quiet === endQuiet) return false
  let cur: string
  try {
    cur = localTime(now, zone)
  } catch {
    return false
  }
  if (quiet < endQuiet) return cur >= quiet && cur < endQuiet
  return cur >= quiet || cur < endQuiet
}

export async function requestPushPermission(): Promise<NotificationPermission | 'unsupported'> {
  if (!supportsNotifications()) return 'unsupported'
  try {
    const res = await Notification.requestPermission()
    if (res === 'granted') setPushEnabled(true)
    return res
  } catch {
    return 'denied'
  }
}

export async function sendMotivationalNotification(
  lang: LangCode,
  options?: { phrase?: string; tag?: string; title?: string; url?: string },
): Promise<boolean> {
  if (notificationPermission() !== 'granted') return false
  const body = options?.phrase || pickMotivationalPhrase(lang, getPhraseIndex())
  const title =
    options?.title ||
    (lang === 'EN' ? 'ANT · Daily focus' : lang === 'KZ' ? 'ANT · Күн фокусы' : 'ANT · Фокус дня')
  const tag = options?.tag || 'ant-motivation'
  const url = options?.url || '/'
  try {
    if ('serviceWorker' in navigator) {
      const reg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((r) => setTimeout(() => r(null), 1500)),
      ])
      if (reg && 'showNotification' in reg) {
        await reg.showNotification(title, {
          body,
          icon: '/icon-192.png',
          badge: '/icon-192.png',
          tag,
          data: { url },
        })
        return true
      }
    }
    const n = new Notification(title, { body, icon: '/icon-192.png', tag })
    n.onclick = () => {
      window.focus()
      n.close()
    }
    return true
  } catch {
    return false
  }
}

export function maybeSendDailyMotivation(
  lang: LangCode,
  quiet: string,
  endQuiet: string,
  zone: string,
  ctx: PushContext,
  now = Date.now(),
) {
  if (!isPushEnabled() || !isMotivationEnabled()) return
  if (isInQuietHours(quiet, endQuiet, zone, now)) return
  if (ctx.doneToday && ctx.pendingReviews === 0 && ![3, 7, 14, 30, 100].includes(ctx.streak)) return
  let today = ''
  try {
    today = dateKey(now, zone)
  } catch {
    return
  }
  try {
    if (localStorage.getItem(KEY_LAST_DAY) === today) return
    localStorage.setItem(KEY_LAST_DAY, today)
  } catch {
    return
  }
  const msg = buildScenarioMessage(lang, ctx)
  void sendMotivationalNotification(lang, {
    title: msg.title,
    phrase: msg.body,
    tag: 'ant-' + msg.scenario + '-' + today,
    url: msg.url,
  })
}
