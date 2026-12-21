import {notificationChat} from './telegram-links.ts'
import { z } from 'zod'
import {
  DEFAULT_NOTIFICATION_PREFS,
  day,
  hour,
  localTime,
  nextWallEpoch,
  type Alert,
  type Goal,
  type NotificationCategory,
  type NotificationPrefs,
  type NotificationPriority,
} from '../shared.ts'
import { db, id, logEvent, type Store } from './db.ts'
import { isFeatureEnabled } from './flags.ts'

const prefsSchema = z
  .object({
    reminders: z.boolean(),
    reactions: z.boolean(),
    reports: z.boolean(),
    party_activity: z.boolean(),
  })
  .strict()

const stmtGetPrefs = db.prepare(
  'SELECT reminders, reactions, reports, party_activity FROM user_notification_prefs WHERE user_id=?',
)
const stmtUpsertPrefs = db.prepare(`
  INSERT INTO user_notification_prefs(user_id, reminders, reactions, reports, party_activity, updated_at)
  VALUES(?, ?, ?, ?, ?, ?)
  ON CONFLICT(user_id) DO UPDATE SET
    reminders=excluded.reminders,
    reactions=excluded.reactions,
    reports=excluded.reports,
    party_activity=excluded.party_activity,
    updated_at=excluded.updated_at
`)

export function isQuietWindow(u: { quiet: string; endQuiet: string; zone: string }, t: number): boolean {
  if (u.quiet === u.endQuiet) return false
  const h = localTime(t, u.zone)
  return u.quiet < u.endQuiet ? h >= u.quiet && h < u.endQuiet : h >= u.quiet || h < u.endQuiet
}

export function getNotificationPrefs(uid: string): NotificationPrefs {
  const row = stmtGetPrefs.get(uid) as
    { reminders: number; reactions: number; reports: number; party_activity: number } | undefined
  if (!row) return { ...DEFAULT_NOTIFICATION_PREFS }
  return {
    reminders: row.reminders === 1,
    reactions: row.reactions === 1,
    reports: row.reports === 1,
    party_activity: row.party_activity === 1,
  }
}

export function updateNotificationPrefs(
  s: Store,
  uid: string,
  raw: unknown,
  now = Date.now(),
): NotificationPrefs {
  const parsed = prefsSchema.parse(raw)
  stmtUpsertPrefs.run(
    uid,
    parsed.reminders ? 1 : 0,
    parsed.reactions ? 1 : 0,
    parsed.reports ? 1 : 0,
    parsed.party_activity ? 1 : 0,
    now,
  )
  logEvent(s, uid, 'notification_prefs_changed', undefined, {
    reminders: parsed.reminders,
    reactions: parsed.reactions,
    reports: parsed.reports,
    party_activity: parsed.party_activity,
  })
  return parsed
}

export interface DispatchNotificationOpts {
  uid: string
  body: string
  goal?: Goal
  reminder?: boolean
  at?: number
  actor?: string
  groupKey?: string
  category?: NotificationCategory
  priority?: NotificationPriority
  coalesceWindowMs?: number
}

export function dispatchNotification(s: Store, opts: DispatchNotificationOpts): Alert | null {
  const user = s.users.find((u) => u.id === opts.uid)
  if (!user) return null
  const t = opts.at ?? Date.now()
  const party = s.parties.find((p) => p.members.includes(opts.uid))
  const v2On = !user.demo && isFeatureEnabled('ff_notifications_v2', opts.uid, party?.id ?? null)

  const inferredCategory: NotificationCategory =
    opts.category ??
    (opts.groupKey?.startsWith('react:')
      ? 'reactions'
      : opts.groupKey?.startsWith('weekly:')
        ? 'reports'
        : opts.reminder
          ? 'reminders'
          : 'party_activity')
  const priority: NotificationPriority =
    opts.priority ?? (inferredCategory === 'system' ? 'critical' : 'standard')

  if (v2On && inferredCategory !== 'system') {
    const prefs = getNotificationPrefs(opts.uid)
    if (!prefs[inferredCategory]) return null
  }

  if (opts.groupKey) {
    const windowMs = opts.coalesceWindowMs ?? (inferredCategory === 'reactions' ? day : hour)
    const idx = user.alerts.findIndex(
      (a) => !a.read && a.groupKey === opts.groupKey && t - a.at < windowMs,
    )
    if (idx >= 0) {
      const existing = user.alerts[idx]
      existing.body = opts.body
      existing.at = t
      if (opts.actor) existing.actor = opts.actor
      if (v2On) {
        existing.category = inferredCategory
        existing.priority = priority
      }
      user.alerts.splice(idx, 1)
      user.alerts.unshift(existing)
      return existing
    }
  }

  const a: Alert = {
    id: id(),
    at: t,
    body: opts.body,
    target: opts.goal?.id,
    ...(opts.actor ? { actor: opts.actor } : {}),
    ...(opts.groupKey ? { groupKey: opts.groupKey } : {}),
    ...(v2On ? { category: inferredCategory, priority } : {}),
  }
  user.alerts.unshift(a)
  user.alerts.length = Math.min(100, user.alerts.length)

  if (notificationChat(s,user)) {
    if (!v2On) {
      s.jobs.push({
        uid: opts.uid,
        alert: a.id,
        at: a.at,
        next: a.at,
        tries: 0,
        reminder: Boolean(opts.reminder),
      })
    } else if (inferredCategory !== 'reminders' || user.reminders) {
      const quietNow = priority === 'standard' && isQuietWindow(user, t)
      const nextAt = quietNow ? nextWallEpoch(user.endQuiet, user.zone, t) : t
      const windowStillOpen = !(opts.reminder && opts.goal && opts.goal.owner===user.id && nextAt >= opts.goal.due)
      if (windowStillOpen) {
        s.jobs.push({
          uid: opts.uid,
          alert: a.id,
          at: t,
          next: nextAt,
          tries: 0,
          reminder: Boolean(opts.reminder),
          category: inferredCategory,
          priority,
        })
      }
    }
  }

  return a
}
