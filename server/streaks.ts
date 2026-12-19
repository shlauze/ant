import {
  dateKey,
  day,
  hour,
  rangeDays,
  shiftDateKey,
  STREAK_MILESTONES,
  type StreakMilestone,
  type StreaksSummary,
  type StreakStateView,
} from '../shared.ts'
import { audit, db, logEvent, type Store } from './db.ts'

function fail(ok: unknown, message = 'Действие недоступно', code = 400): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode: code, public: true })
}

export interface StreakRow {
  user_id: string
  scope: 'overall' | 'challenge'
  scope_id: string
  current_count: number
  best_count: number
  last_day_key: string | null
  last_zone: string | null
  last_activity_at: number | null
  freeze_used_week: string | null
  freeze_count_used: number
  celebrated_milestones_json: string
  pending_milestone: number | null
  updated_at: number
}

const MIN_TZ_ADVANCE_GAP_MS = 6 * hour

const stmtGetStreak = db.prepare('SELECT * FROM user_streaks WHERE user_id=? AND scope=? AND scope_id=?')
const stmtListStreaksForUser = db.prepare('SELECT * FROM user_streaks WHERE user_id=?')
const stmtListChallengeStreaks = db.prepare(
  "SELECT user_id, current_count, last_day_key FROM user_streaks WHERE scope='challenge' AND scope_id=?",
)
const stmtUpsertStreak = db.prepare(`
  INSERT INTO user_streaks(
    user_id, scope, scope_id, current_count, best_count, last_day_key, last_zone,
    last_activity_at, freeze_used_week, freeze_count_used, celebrated_milestones_json,
    pending_milestone, updated_at
  ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(user_id, scope, scope_id) DO UPDATE SET
    current_count=excluded.current_count,
    best_count=excluded.best_count,
    last_day_key=excluded.last_day_key,
    last_zone=excluded.last_zone,
    last_activity_at=excluded.last_activity_at,
    freeze_used_week=excluded.freeze_used_week,
    freeze_count_used=excluded.freeze_count_used,
    celebrated_milestones_json=excluded.celebrated_milestones_json,
    pending_milestone=excluded.pending_milestone,
    updated_at=excluded.updated_at
`)

export function isoWeekKey(dayKey: string): string {
  const d = new Date(dayKey)
  return new Date(+d - ((d.getUTCDay() + 6) % 7) * day).toISOString().slice(0, 10)
}

function parseCelebrated(raw?: string | null): number[] {
  if (!raw) return []
  try {
    const parsed = JSON.parse(raw)
    return Array.isArray(parsed) ? parsed.filter((x) => typeof x === 'number') : []
  } catch {
    return []
  }
}

export function nextMilestoneFor(current: number): number | null {
  return STREAK_MILESTONES.find((m) => m > current) ?? null
}

function isStreakMilestone(n: number): n is StreakMilestone {
  return (STREAK_MILESTONES as readonly number[]).includes(n)
}

export function recordStreakActivity(
  s: Store,
  uid: string,
  zone: string,
  now = Date.now(),
  scope: 'overall' | 'challenge' = 'overall',
  scopeId = '',
) {
  const u = s.users.find((x) => x.id === uid)
  if (!u || u.demo) return { current: 0, best: 0, milestoneReached: undefined }

  const resolvedZone = zone || u.reporting || u.zone || 'Asia/Almaty'
  const today = dateKey(now, resolvedZone)
  const row = stmtGetStreak.get(uid, scope, scopeId) as StreakRow | undefined
  const celebrated = parseCelebrated(row?.celebrated_milestones_json)

  let nextCurrent = 1
  let nextDayKey = today

  if (row && row.last_day_key) {
    const diff = rangeDays(row.last_day_key, today)
    if (diff <= 0) {
      nextCurrent = row.current_count
      nextDayKey = row.last_day_key
    } else if (diff === 1) {
      if (
        row.last_zone &&
        row.last_zone !== resolvedZone &&
        row.last_activity_at &&
        now - row.last_activity_at < MIN_TZ_ADVANCE_GAP_MS
      ) {
        return { current: row.current_count, best: row.best_count, milestoneReached: undefined }
      }
      nextCurrent = row.current_count + 1
      nextDayKey = today
    } else {
      nextCurrent = 1
      nextDayKey = today
    }
  }

  const nextBest = Math.max(row?.best_count || 0, nextCurrent)
  let pendingMilestone = row?.pending_milestone ?? null
  let milestoneReached: StreakMilestone | undefined

  if (scope === 'overall' && isStreakMilestone(nextCurrent) && !celebrated.includes(nextCurrent)) {
    pendingMilestone = nextCurrent
    milestoneReached = nextCurrent
    logEvent(s, uid, 'streak_milestone_reached', undefined, {
      milestone: nextCurrent,
      scope,
    })
  }

  stmtUpsertStreak.run(
    uid,
    scope,
    scopeId,
    nextCurrent,
    nextBest,
    nextDayKey,
    resolvedZone,
    Math.max(row?.last_activity_at || 0, now),
    row?.freeze_used_week ?? null,
    row?.freeze_count_used ?? 0,
    JSON.stringify(celebrated),
    pendingMilestone,
    now,
  )

  logEvent(s, uid, 'streak_updated', undefined, {
    scope,
    ...(scopeId ? { scopeId } : {}),
    current: nextCurrent,
    best: nextBest,
    dayKey: nextDayKey,
  })

  return { current: nextCurrent, best: nextBest, milestoneReached }
}

export function useWeeklyStreakFreeze(s: Store, uid: string, zone: string, now = Date.now()) {
  const u = s.users.find((x) => x.id === uid)
  fail(u && !u.demo, 'Доступно после создания профиля', 403)

  const resolvedZone = zone || u.reporting || u.zone || 'Asia/Almaty'
  const today = dateKey(now, resolvedZone)
  const thisWeek = isoWeekKey(today)
  const row = stmtGetStreak.get(uid, 'overall', '') as StreakRow | undefined

  fail(row && row.current_count > 0 && row.last_day_key, 'Нет активной серии для заморозки')
  fail(row.freeze_used_week !== thisWeek, 'Заморозка на этой неделе уже использована')

  const diff = rangeDays(row.last_day_key, today)
  fail(diff > 0, 'Сегодняшний день уже засчитан')
  fail(diff <= 2, 'Серия уже прервалась; заморозка защищает не более одного пропущенного дня')

  const freezeDayKey = diff === 1 ? today : shiftDateKey(today, -1)
  stmtUpsertStreak.run(
    uid,
    'overall',
    '',
    row.current_count,
    row.best_count,
    freezeDayKey,
    resolvedZone,
    row.last_activity_at,
    thisWeek,
    row.freeze_count_used + 1,
    row.celebrated_milestones_json,
    row.pending_milestone,
    now,
  )

  audit(s, uid, 'Использована заморозка серии', freezeDayKey)
  logEvent(s, uid, 'streak_freeze_used', undefined, {
    scope: 'overall',
    dayKey: freezeDayKey,
    week: thisWeek,
  })
  return { dayKey: freezeDayKey, current: row.current_count }
}

export function applyChallengeStreakFreeze(
  uid: string,
  challengeId: string,
  freezeDayKey: string,
  zone: string,
  now = Date.now(),
) {
  const row = stmtGetStreak.get(uid, 'challenge', challengeId) as StreakRow | undefined
  const current =
    row?.last_day_key && rangeDays(row.last_day_key, freezeDayKey) <= 1 ? row.current_count : 0
  const best = row?.best_count ?? 0
  const nextDayKey =
    row?.last_day_key && rangeDays(row.last_day_key, freezeDayKey) < 0 ? row.last_day_key : freezeDayKey

  stmtUpsertStreak.run(
    uid,
    'challenge',
    challengeId,
    current,
    best,
    nextDayKey,
    zone,
    row?.last_activity_at ?? null,
    row?.freeze_used_week ?? null,
    (row?.freeze_count_used ?? 0) + 1,
    row?.celebrated_milestones_json ?? '[]',
    row?.pending_milestone ?? null,
    now,
  )
}

export function ackStreakMilestone(s: Store, uid: string, milestone: number, now = Date.now()) {
  const row = stmtGetStreak.get(uid, 'overall', '') as StreakRow | undefined
  fail(row && row.pending_milestone === milestone, 'Веха не найдена', 404)
  const celebrated = parseCelebrated(row.celebrated_milestones_json)
  if (!celebrated.includes(milestone)) celebrated.push(milestone)

  stmtUpsertStreak.run(
    uid,
    'overall',
    '',
    row.current_count,
    row.best_count,
    row.last_day_key,
    row.last_zone,
    row.last_activity_at,
    row.freeze_used_week,
    row.freeze_count_used,
    JSON.stringify(celebrated),
    null,
    now,
  )
  logEvent(s, uid, 'streak_milestone_acknowledged', undefined, { milestone })
}

export function getStreakSummary(uid: string, zone: string, now = Date.now()): StreaksSummary {
  const resolvedZone = zone || 'Asia/Almaty'
  const today = dateKey(now, resolvedZone)
  const thisWeek = isoWeekKey(today)
  const rows = stmtListStreaksForUser.all(uid) as unknown as StreakRow[]

  let overallRow: StreakRow | undefined
  const byChallenge: StreaksSummary['byChallenge'] = {}

  for (const r of rows) {
    if (r.scope === 'overall' && r.scope_id === '') overallRow = r
    else if (r.scope === 'challenge') {
      const diff = r.last_day_key ? rangeDays(r.last_day_key, today) : 999
      byChallenge[r.scope_id] = {
        current: diff <= 1 ? r.current_count : 0,
        best: r.best_count,
        freezesUsed: r.freeze_count_used,
      }
    }
  }

  const diff = overallRow?.last_day_key ? rangeDays(overallRow.last_day_key, today) : 999
  const current = overallRow && diff <= 1 ? overallRow.current_count : 0
  const best = overallRow?.best_count ?? 0
  const celebrated = parseCelebrated(overallRow?.celebrated_milestones_json)
  const weeklyFreezeAvailable = overallRow?.freeze_used_week !== thisWeek
  const activeToday = Boolean(
    overallRow?.last_activity_at && dateKey(overallRow.last_activity_at, resolvedZone) === today,
  )
  const frozenToday = Boolean(
    overallRow &&
    overallRow.last_day_key === today &&
    overallRow.freeze_used_week === thisWeek &&
    !activeToday,
  )
  const canRescueYesterday = Boolean(
    overallRow && overallRow.current_count > 0 && diff === 2 && weeklyFreezeAvailable,
  )

  const overall: StreakStateView = {
    current,
    best,
    ...(overallRow?.last_day_key ? { lastDayKey: overallRow.last_day_key } : {}),
    activeToday,
    frozenToday,
    weeklyFreezeAvailable,
    canRescueYesterday,
    ...(overallRow?.freeze_used_week ? { freezeUsedWeek: overallRow.freeze_used_week } : {}),
    ...(overallRow?.pending_milestone && isStreakMilestone(overallRow.pending_milestone)
      ? { pendingMilestone: overallRow.pending_milestone }
      : {}),
    celebratedMilestones: celebrated,
    nextMilestone: nextMilestoneFor(current),
  }

  return { overall, byChallenge }
}

export function getChallengeStreaksForChallenge(
  challengeId: string,
  zone: string,
  now = Date.now(),
): Map<string, number> {
  const resolvedZone = zone || 'Asia/Almaty'
  const today = dateKey(now, resolvedZone)
  const rows = stmtListChallengeStreaks.all(challengeId) as Array<{
    user_id: string
    current_count: number
    last_day_key: string | null
  }>
  const map = new Map<string, number>()
  for (const r of rows) {
    const diff = r.last_day_key ? rangeDays(r.last_day_key, today) : 999
    map.set(r.user_id, diff <= 1 ? r.current_count : 0)
  }
  return map
}
