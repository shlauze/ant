import { randomBytes } from 'node:crypto'
import { sha, type Account, type Store } from './db.ts'

export interface ChatLink {
  chat: string
  expires: number
  digest: string
}
export function notificationChat(s: Store, u: Account) {
  if (!u.bot || u.demo || u.blocked) return
  return s.telegramChats?.[u.id] || u.tg
}
export function disconnect(s: Store, u: Account) {
  const chat = s.telegramChats?.[u.id] || u.tg
  if (s.telegramChats) delete s.telegramChats[u.id]
  if (chat && s.telegramCodes) s.telegramCodes = s.telegramCodes.filter((x) => x.chat !== chat)
  s.jobs = s.jobs.filter((j) => j.uid !== u.id)
  u.bot = false
}
export function forgetChat(s: Store, chat: string) {
  for (const u of s.users)
    if (s.telegramChats?.[u.id] === chat || (!s.telegramChats?.[u.id] && u.tg === chat)) disconnect(s, u)
  if (s.telegramCodes) s.telegramCodes = s.telegramCodes.filter((x) => x.chat !== chat)
}
export function issueCode(s: Store, chat: string, t: number) {
  // The code gives no login rights. Only its digest lives in the encrypted store.
  const code = randomBytes(8).toString('hex').toUpperCase()
  const list = (s.telegramCodes || []).filter((x) => x.chat !== chat && x.expires > t).slice(-999)
  list.push({ chat, digest: sha(code), expires: t + 600000 })
  s.telegramCodes = list
  return code
}
export function pair(s: Store, u: Account, code: unknown, t: number) {
  if (u.demo || u.blocked || typeof code !== 'string' || code.length > 40) return false
  const normalized = code.replace(/[ -]/g, '').toUpperCase()
  if (!/^[A-F0-9]{16}$/.test(normalized)) return false
  const digest = sha(normalized)
  const key = s.telegramCodes?.find((x) => x.digest === digest && t < x.expires)
  if (
    !key ||
    (u.tg && u.tg !== key.chat) ||
    (s.telegramChats?.[u.id] && s.telegramChats[u.id] !== key.chat)
  )
    return false
  if (s.users.some((a) => a.id !== u.id && (a.tg === key.chat || s.telegramChats?.[a.id] === key.chat)))
    return false
  disconnect(s, u)
  s.telegramCodes = s.telegramCodes!.filter((x) => x !== key)
  ;(s.telegramChats ??= {})[u.id] = key.chat
  u.bot = true
  return true
}
