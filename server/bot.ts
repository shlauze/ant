import { Api, GrammyError } from 'grammy'
import { createHash, createHmac, timingSafeEqual } from 'node:crypto'
import { db, transaction, load, save, sha } from './db.ts'
import { quiet, check } from './domain.ts'
import { isFeatureEnabled } from './flags.ts'
import { getNotificationPrefs } from './notifications.ts'
import { day, nextWallEpoch } from '../shared.ts'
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
const { BOT_TOKEN, PUBLIC_URL, WEBHOOK_SECRET } = process.env
const bot = BOT_TOKEN && PUBLIC_URL && WEBHOOK_SECRET ? new Api(BOT_TOKEN) : null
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
    typeof m.text !== 'string' ||
    !/^\/start\b/.test(m.text) ||
    !Number.isSafeInteger(body?.update_id)
  )
    return
  const key = 'update' + sha(String(body.update_id))
  if (stmtHasDedup.get(key)) return
  const claimed = stmtClaimDedup.run(key, Date.now() + day)
  if (!claimed.changes) return
  const start = String(m.text.split(' ')[1] || '')
  const target = /^(party_|verify_|inv_|group_|partner_|challenge_)[\w-]+$/.test(start)
    ? '?join=' + start.split(/_(.*)/s)[1]
    : ''
  const lang =
    load('live').users.find((u) => u.tg === String(m.chat.id))?.language ??
    ({ kk: 'KZ', en: 'EN' } as Record<string, string>)[String(m.from?.language_code).split('-')[0]]
  try {
    await bot.sendMessage(
      m.chat.id,
      copy('ANT · Держи слово. Создай обязательство или проверь отчёт друга.', lang),
      {
        reply_markup: {
          inline_keyboard: [
            [{ text: copy('Открыть ANT', lang), web_app: { url: PUBLIC_URL! + target } }],
          ],
        },
      },
    )
  } catch (e) {
    stmtReleaseDedup.run(key)
    throw e
  }
  transaction(() => {
    const s = load('live'),
      a = s.users.find((u) => u.tg === String(m.chat.id))
    if (a) {
      a.bot = true
      save('live', s)
    }
  })
}
let working = false
let lastModified = -1
let nextDueAt = 0
export async function deliver() {
  if (!bot || working) return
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
    const v2On = Boolean(u && !u.demo && isFeatureEnabled('ff_notifications_v2', u.id))
    const cat = job.category ?? alert?.category
    const pri = job.priority ?? alert?.priority ?? (cat === 'system' ? 'critical' : 'standard')
    const allowedCat = !v2On || !cat || cat === 'system' || getNotificationPrefs(u!.id)[cat]
    let retry = false,
      blocked = false,
      nextAt = 0
    if (
      u?.tg &&
      u.bot &&
      alert &&
      allowedCat &&
      t - job.at < 2 * day &&
      (!job.reminder ||
        (s.flags.reminders &&
          u.reminders &&
          g &&
          ((g.owner === u.id && g.status === 'active' && g.due > t) ||
            (g.friend === u.id && g.status === 'submitted'))))
    ) {
      if (pri !== 'critical' && quiet(u, t)) nextAt = nextWallEpoch(u.endQuiet, u.zone, t)
      else
        try {
          const url = PUBLIC_URL + '?alert=' + alert.id
          const titleKey = job.reminder
            ? 'ANT · Напоминание о сроке'
            : cat === 'reports'
              ? 'ANT · Еженедельный отчёт'
              : pri === 'critical'
                ? 'ANT · Важное уведомление'
                : 'ANT · Новое уведомление'
          await bot.sendMessage(u.tg, copy(titleKey, u.language), {
            reply_markup: {
              inline_keyboard: [[{ text: copy('Открыть', u.language), web_app: { url } }]],
            },
          })
        } catch (e) {
          blocked = e instanceof GrammyError && e.error_code === 403
          retry = !blocked
        }
    }
    transaction(() => {
      const cur = load('live'),
        j = cur.jobs.find((j) => j.alert === job.alert)
      if (!j) return
      const a = cur.users.find((a) => a.id === j.uid)
      if (blocked && a) a.bot = false
      if (nextAt) j.next = nextAt
      else if (retry) {
        j.next = t + 30000 * 2 ** j.tries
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
