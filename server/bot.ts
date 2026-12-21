import { GrammyError } from 'grammy'
import { api as bot, config, notificationBot } from './telegram-config.ts'
import { forgetChat, notificationChat, issueCode } from './telegram-links.ts'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { db, transaction, load, save, sha } from './db.ts'
import { quiet, check, reviewDeadline } from './domain.ts'
import { isFeatureEnabled } from './flags.ts'
import { getNotificationPrefs } from './notifications.ts'
import { day, nextWallEpoch, localTime, type Alert, type Goal } from '../shared.ts'
import { messages } from '../src/messages.ts'
function copy(key: string, language?: string) {
  return language === 'KZ'
    ? (messages[key]?.[1] ?? key)
    : language === 'EN'
      ? (messages[key]?.[0] ?? key)
      : key
}
function equalSecrets(a: string, b: string) {
  return timingSafeEqual(
    createHash('sha256').update(a).digest(),
    createHash('sha256').update(b).digest(),
  )
}
const stmtHasDedup = db.prepare('SELECT 1 FROM dedup WHERE key=?')
const stmtClaimDedup = db.prepare('INSERT OR IGNORE INTO dedup VALUES(?,?)')
const stmtReleaseDedup = db.prepare('DELETE FROM dedup WHERE key=?')
const stmtLiveModified = db.prepare("SELECT modified FROM spaces WHERE id='live'")
const BOT_TOKEN = config?.token,
  WEBHOOK_SECRET = config?.secret
export function telegram(data: string) {
  check(bot, 'Telegram не подключён', 503)
  const q = new URLSearchParams(data),
    hash = q.get('hash') || ''
  q.delete('hash')
  q.sort()
  const signed = Array.from(q, ([k, v]) => k + '=' + v).join('\n')
  const secret = createHmac('sha256', 'WebAppData').update(BOT_TOKEN!).digest()
  const valid = createHmac('sha256', secret).update(signed).digest()
  const age = Date.now() / 1000 - Number(q.get('auth_date'))
  check(
    /^[a-f0-9]{64}$/.test(hash) &&
      timingSafeEqual(valid, Buffer.from(hash, 'hex')) &&
      age >= -30 &&
      age < 300,
    'Откройте приложение заново через бота',
    401,
  )
  const user = JSON.parse(q.get('user') || '{}')
  check(Number.isSafeInteger(user.id))
  return {
    tg: String(user.id),
    key: 'tg' + hash,
    name: String(user.first_name || 'Участник').slice(0, 40),
    bot: !!user.allows_write_to_pm,
  }
}
export async function webhook(secret: unknown, body: any) {
  check(
    bot && typeof secret === 'string' && WEBHOOK_SECRET && equalSecrets(secret, WEBHOOK_SECRET),
    'Доступ ограничен',
    403,
  )
  const m = body?.message
  if (
    !m ||
    m.chat?.type !== 'private' ||
    !Number.isSafeInteger(m.chat.id) ||
    m.chat.id <= 0 ||
    m.from?.id !== m.chat.id ||
    m.from.is_bot ||
    typeof m.text !== 'string' ||
    !Number.isSafeInteger(body.update_id)
  )
    return
  const match = /^\/(start|connect|stop|status|test|help)(?:@[A-Za-z0-9_]+)?(?:\s+([\w-]{1,64}))?$/.exec(
    m.text.trim(),
  )
  if (!match) return
  const key = 'update' + sha(String(body.update_id))
  if (stmtHasDedup.get(key) || !stmtClaimDedup.run(key, Date.now() + day).changes) return
  const [, command, start = ''] = match
  const chat = String(m.chat.id)
  const s = load('live')
  const owner = s.users.find((u) => notificationChat(s, u) === chat)
  const lang =
    owner?.language ??
    ({ kk: 'KZ', en: 'EN' } as Record<string, string>)[String(m.from?.language_code).split('-')[0]]
  const tr = (key: string) => copy(key, lang)
  const url = config!.site + '/?target=telegram'
  const settings = { text: tr('Настроить уведомления'), url }
  const link = /^(party_|verify_|inv_|group_|partner_|challenge_)[\w-]+$/.test(start)
  let reply: string
  if (command === 'stop') {
    transaction(() => {
      const cur = load('live')
      forgetChat(cur, chat)
      save('live', cur)
    })
    reply = tr('Доставка в Telegram отключена. Уведомления в ANT сохранены.')
  } else if (command === 'help') {
    reply = tr(
      '/connect — подключить уведомления, /status — статус, /test — проверка, /stop — отключить.',
    )
  } else if (command === 'status' || command === 'test') {
    reply = owner
      ? tr(command === 'test' ? 'Проверка доставки в Telegram' : 'Уведомления Telegram подключены')
      : tr('Для подключения введите /connect')
  } else if (link || start === 'ant') {
    reply = tr('ANT · Держи слово. Создай обязательство или проверь отчёт друга.')
  } else if (owner) {
    reply =
      tr('Уведомления Telegram подключены') +
      '\n' +
      tr('/connect — подключить уведомления, /status — статус, /test — проверка, /stop — отключить.')
  } else {
    const code = transaction(() => {
      const cur = load('live')
      const token = issueCode(cur, chat, Date.now())
      save('live', cur)
      return token
    })
    reply =
      tr(
        'Вставьте код в своём профиле ANT в разделе Telegram. Он действует 10 минут. Никому его не сообщайте.',
      ) +
      '\n\n<code>' +
      code +
      '</code>'
  }
  try {
    const mini = {
      text: tr('Открыть ANT'),
      web_app: { url: config!.mini + (link ? '/?join=' + start.slice(start.indexOf('_') + 1) : '/') },
    }
    await bot.sendMessage(chat, reply, {
      parse_mode: 'HTML',
      protect_content: !reply.includes('<code>'),
      reply_markup: { inline_keyboard: link || start === 'ant' ? [[mini], [settings]] : [[settings]] },
    })
  } catch (e) {
    // Never log or propagate a Telegram request URL (it contains the credential).
    if (e instanceof GrammyError && e.error_code === 403) {
      transaction(() => {
        const cur = load('live')
        forgetChat(cur, chat)
        save('live', cur)
      })
      return
    }
    stmtReleaseDedup.run(key)
    throw new Error('Telegram reply failed')
  }
}

// Only fixed, translated messages may leave ANT. Do not send alert.body, goal
// titles, user names, comments, evidence, pledge amounts or payment details.
function notificationText(
  alert: Alert,
  g: Goal | undefined,
  uid: string,
  reminder: boolean,
  critical: boolean,
  language?: string,
) {
  if (reminder && g) {
    const review = g.friend === uid
    return copy(review ? 'Пора проверить отчёт друга' : 'Пора отправить отчёт', language)
  }
  const known = [
    'Уведомления Telegram подключены',
    'Проверка доставки в Telegram',
    'Вас выбрали для проверки цели',
    'Друг оспорил результат',
    'Выберите друга для проверки',
    'Тариф подключён',
    'Заявка на тариф отклонена',
  ]
  if (known.includes(alert.body)) return copy(alert.body, language)
  if (alert.body.endsWith(' отправил отчёт на проверку'))
    return copy('Пора проверить отчёт друга', language)
  if (alert.body.startsWith('Результат подтверждён · ')) return copy('Результат подтверждён', language)
  if (alert.body.startsWith('Результат не подтверждён · '))
    return copy('Результат не подтверждён', language)
  if (alert.body.startsWith('Нужно уточнение. ')) return copy('Нужно уточнение', language)
  if (alert.body.startsWith('Цена слова')) return copy('Обновление по обещанию', language)
  return copy(
    alert.category === 'reports'
      ? 'ANT · Еженедельный отчёт'
      : critical
        ? 'ANT · Важное уведомление'
        : 'ANT · Новое уведомление',
    language,
  )
}
let working = false
let lastModified = -1
let nextDueAt = 0
export async function deliver() {
  if (!bot || !notificationBot() || working) return
  working = true
  try {
    const row = stmtLiveModified.get() as { modified?: number } | undefined
    const modified = Number(row?.modified ?? -1)
    const t = Date.now()
    if (modified === lastModified && t - modified > 5 && t < nextDueAt) return
    const s = load('live')
    const job = s.jobs.find((j) => !j.dead && j.next <= t)
    if (!job) {
      lastModified = modified
      let soonest = Infinity
      for (const j of s.jobs) if (!j.dead && j.next < soonest) soonest = j.next
      nextDueAt = soonest
      return
    }
    const u = s.users.find((a) => a.id === job.uid),
      alert = u?.alerts.find((a) => a.id === job.alert)
    const g = s.goals.find((a) => a.id === alert?.target)
    const chat = u && notificationChat(s, u)
    const v2On = Boolean(u && !u.demo && isFeatureEnabled('ff_notifications_v2', u.id))
    const cat = job.category ?? alert?.category
    const pri = job.priority ?? alert?.priority ?? (cat === 'system' ? 'critical' : 'standard')
    const allowedCat = !v2On || !cat || cat === 'system' || getNotificationPrefs(u!.id)[cat]
    let retry = false,
      blocked = false,
      nextAt = 0
    if (
      u &&
      chat &&
      alert &&
      allowedCat &&
      t - job.at < 2 * day &&
      (!job.reminder ||
        (s.flags.reminders &&
          u.reminders &&
          g &&
          ((g.owner === u.id && g.status === 'active' && g.due > t) ||
            (g.friend === u.id && g.status === 'submitted' && reviewDeadline(g) > t))))
    ) {
      if (pri !== 'critical' && quiet(u, t)) nextAt = nextWallEpoch(u.endQuiet, u.zone, t)
      else
        try {
          const url = config!.site + '/?alert=' + encodeURIComponent(alert.id)
          let text = notificationText(alert, g, u.id, job.reminder, pri === 'critical', u.language)
          if (job.reminder && g)
            text +=
              ' · ' +
              copy('Срок', u.language) +
              ' ' +
              localTime(g.friend === u.id ? reviewDeadline(g) : g.due, u.zone)
          await bot.sendMessage(chat, text, {
            reply_markup: { inline_keyboard: [[{ text: copy('Открыть ANT', u.language), url }]] },
          })
        } catch (e) {
          blocked = e instanceof GrammyError && e.error_code === 403
          retry = !blocked
          if (e instanceof GrammyError && e.error_code === 429 && e.parameters.retry_after)
            nextAt = t + 1000 * Math.max(1, e.parameters.retry_after)
        }
    }
    transaction(() => {
      const cur = load('live'),
        j = cur.jobs.find((j) => j.alert === job.alert)
      if (!j) return
      const a = cur.users.find((a) => a.id === j.uid)
      if (blocked && a && chat && notificationChat(cur, a) === chat) forgetChat(cur, chat)
      if (nextAt && !retry) j.next = nextAt
      else if (retry) {
        j.next = Math.max(nextAt, t + 30000 * 2 ** j.tries)
        if (++j.tries >= 5) j.dead = true
      } else cur.jobs = cur.jobs.filter((q) => q !== j)
      save('live', cur)
      const after = stmtLiveModified.get() as { modified?: number } | undefined
      lastModified = Number(after?.modified ?? -1)
      let soonest = Infinity
      for (const item of cur.jobs) if (!item.dead && item.next < soonest) soonest = item.next
      nextDueAt = soonest
    })
  } finally {
    working = false
  }
}
