import { z } from 'zod'
import {
  dateKey,
  localTime,
  shiftDateKey,
  type Goal,
  type NotificationCategory,
  type NotificationPriority,
  type WeeklyFailureReason,
  type WeeklyReportStats,
  type WeeklyReportView,
} from '../shared.ts'
import { db, id, logEvent, type Account, type Store } from './db.ts'
import { isFeatureEnabled } from './flags.ts'
import { getStreakSummary, isoWeekKey } from './streaks.ts'

export interface WeeklyAdviceResult {
  recommendations: string[]
  source: 'rule_based' | 'llm' | 'llm_fallback'
  insufficientData: boolean
}

export interface WeeklyAdviceGenerator {
  generate: (stats: WeeklyReportStats) => Promise<string[]>
}

export interface WeeklyReportDeps {
  notify: (
    s: Store,
    uid: string,
    body: string,
    g?: Goal,
    reminder?: boolean,
    at?: number,
    actor?: string,
    groupKey?: string,
    category?: NotificationCategory,
    priority?: NotificationPriority,
  ) => void
}

interface WeeklyReportRow {
  id: string
  user_id: string
  week_key: string
  zone: string
  stats_json: string
  recommendations_json: string
  advice_source: 'rule_based' | 'llm' | 'llm_fallback'
  generated_at: number
  opened_at: number | null
}

const adviceSchema = z.array(z.string().trim().min(5).max(240)).min(1).max(2)

const stmtGetReport = db.prepare('SELECT * FROM weekly_reports WHERE user_id=? AND week_key=?')
const stmtGetLatestReport = db.prepare(
  'SELECT * FROM weekly_reports WHERE user_id=? ORDER BY week_key DESC LIMIT 1',
)
const stmtInsertReport = db.prepare(`
  INSERT OR IGNORE INTO weekly_reports(
    id, user_id, week_key, zone, stats_json, recommendations_json, advice_source, generated_at, opened_at
  ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, NULL)
`)
const stmtMarkOpened = db.prepare(
  'UPDATE weekly_reports SET opened_at=? WHERE user_id=? AND week_key=? AND opened_at IS NULL',
)
const stmtOpenStats = db.prepare(
  'SELECT COUNT(*) AS generated, COUNT(opened_at) AS opened FROM weekly_reports',
)
const stmtUserCheckinsInRange = db.prepare(
  "SELECT day_key, COUNT(*) AS n FROM challenge_checkins WHERE user_id=? AND kind='checkin' AND day_key>=? AND day_key<=? GROUP BY day_key",
)
const stmtUserReactionTimestamps = db.prepare('SELECT created_at FROM reactions WHERE user_id=?')

export function isSundayEveningLocal(now: number, zone: string): boolean {
  const parts = new Intl.DateTimeFormat('en-US', {
    timeZone: zone || 'Asia/Almaty',
    weekday: 'short',
  }).formatToParts(now)
  const weekday = parts.find((p) => p.type === 'weekday')?.value
  if (weekday !== 'Sun') return false
  return localTime(now, zone || 'Asia/Almaty') >= '18:00'
}

function classifyFailureReason(g: Goal): WeeklyFailureReason {
  if (g.outcome === 'fraud') return 'violation'
  if (g.outcome === 'rejected') return 'rejected'
  if (g.reason && /срок|время/i.test(g.reason)) return 'missed_deadline'
  if (g.status === 'failed') return 'missed_deadline'
  return 'other'
}

function weekdayLabelRu(dayKey: string): string {
  return new Intl.DateTimeFormat('ru', { timeZone: 'UTC', weekday: 'long' }).format(new Date(dayKey))
}

function buildRuleBasedAdvice(stats: WeeklyReportStats): {
  recommendations: string[]
  insufficientData: boolean
} {
  const outcomes = stats.completed + stats.failed
  const insufficientData = outcomes < 2 && stats.partyContribution.challengeCheckins < 2
  if (insufficientData) {
    return {
      insufficientData: true,
      recommendations: [
        'Данных за неделю пока недостаточно для персональных закономерностей — начните с 1–2 небольших обязательств с понятным сроком.',
      ],
    }
  }

  const tips: string[] = []
  if (stats.topFailureReason === 'missed_deadline') {
    tips.push(
      'Чаще всего не хватало времени к дедлайну — попробуйте разбивать задачу на более короткие этапы с запасом.',
    )
  } else if (stats.topFailureReason === 'rejected') {
    tips.push(
      'Часть отчётов потребовала уточнения — фиксируйте критерий и формат доказательства максимально конкретно.',
    )
  } else if (stats.completionRate !== null && stats.completionRate >= 80 && stats.streak.current >= 3) {
    tips.push(
      'Отличный устойчивый темп (серия ' +
        stats.streak.current +
        ' дн.) — сохраняйте комфортный объём и при перегрузке используйте заморозку.',
    )
  } else if (stats.deltaPct !== null && stats.deltaPct > 0) {
    tips.push(
      'Выполнение выросло на ' +
        stats.deltaPct +
        '% по сравнению с прошлой неделей — продолжайте опираться на этот ритм.',
    )
  }

  if (stats.bestDay && tips.length < 2) {
    tips.push(
      'Лучший день недели — ' +
        stats.bestDay.weekday +
        ': планируйте ключевые шаги на похожие спокойные окна.',
    )
  }

  if (!tips.length) {
    tips.push(
      'Стабильные небольшие шаги работают лучше рывков — выбирайте реалистичный темп на следующую неделю.',
    )
  }

  return { insufficientData: false, recommendations: tips.slice(0, 2) }
}

export const RuleBasedAdviceGenerator: WeeklyAdviceGenerator = {
  async generate(stats) {
    return buildRuleBasedAdvice(stats).recommendations
  },
}

// Stub LLM generator: returns empty until external LLM HTTP adapter is configured, triggering rule-based fallback.
export const StubLlmAdviceGenerator: WeeklyAdviceGenerator = {
  async generate() {
    return []
  },
}

export async function resolveWeeklyAdvice(
  stats: WeeklyReportStats,
  opts?: { useLlm?: boolean; generator?: WeeklyAdviceGenerator; timeoutMs?: number },
): Promise<WeeklyAdviceResult> {
  const fallback = buildRuleBasedAdvice(stats)
  if (!opts?.useLlm) {
    return {
      recommendations: fallback.recommendations,
      source: 'rule_based',
      insufficientData: fallback.insufficientData,
    }
  }

  const generator = opts.generator ?? StubLlmAdviceGenerator
  const timeoutMs = Math.max(100, opts.timeoutMs ?? 1500)
  try {
    const raw = await Promise.race<string[]>([
      generator.generate(stats),
      new Promise<string[]>((_, reject) =>
        setTimeout(() => reject(new Error('LLM timeout')), timeoutMs),
      ),
    ])
    const parsed = adviceSchema.safeParse(raw)
    if (parsed.success) {
      return {
        recommendations: parsed.data,
        source: 'llm',
        insufficientData: fallback.insufficientData,
      }
    }
  } catch {
    // Fall back deterministically when LLM stub is inactive, times out, or fails
  }
  return {
    recommendations: fallback.recommendations,
    source: 'llm_fallback',
    insufficientData: fallback.insufficientData,
  }
}

export function computeWeeklyStats(
  s: Store,
  u: Account,
  weekKey: string,
  now = Date.now(),
): WeeklyReportStats {
  const resolvedZone = u.reporting || u.zone || 'Asia/Almaty'
  const endDayKey = shiftDateKey(weekKey, 6)
  const prevWeekKey = shiftDateKey(weekKey, -7)

  const userGoals = s.goals.filter((g) => g.owner === u.id && g.status !== 'void')
  let created = 0
  let completed = 0
  let failed = 0
  let prevCompleted = 0
  let prevFailed = 0
  let groupCompleted = 0

  const dayScores = new Map<string, number>()
  const reasonCounts = new Map<WeeklyFailureReason, number>()

  for (const g of userGoals) {
    if (isoWeekKey(dateKey(g.created, resolvedZone)) === weekKey) created++

    if (g.status === 'confirmed' && g.acceptedAt) {
      const doneDay = dateKey(g.acceptedAt, resolvedZone)
      const doneWeek = isoWeekKey(doneDay)
      if (doneWeek === weekKey) {
        completed++
        dayScores.set(doneDay, (dayScores.get(doneDay) ?? 0) + 1)
        if (g.groupCommitmentId || g.scope === 'party') groupCompleted++
      } else if (doneWeek === prevWeekKey) {
        prevCompleted++
      }
    } else if (g.status === 'failed') {
      const failWeek = isoWeekKey(dateKey(g.failedAt || g.due, resolvedZone))
      if (failWeek === weekKey) {
        failed++
        const r = classifyFailureReason(g)
        reasonCounts.set(r, (reasonCounts.get(r) ?? 0) + 1)
      } else if (failWeek === prevWeekKey) {
        prevFailed++
      }
    }
  }

  let challengeCheckins = 0
  const checkinRows = stmtUserCheckinsInRange.all(u.id, weekKey, endDayKey) as Array<{
    day_key: string
    n: number
  }>
  for (const row of checkinRows) {
    const n = Number(row.n)
    challengeCheckins += n
    dayScores.set(row.day_key, (dayScores.get(row.day_key) ?? 0) + n)
  }

  let reactionsGiven = 0
  const reactRows = stmtUserReactionTimestamps.all(u.id) as Array<{ created_at: number }>
  for (const r of reactRows) {
    const rk = isoWeekKey(dateKey(r.created_at, resolvedZone))
    if (rk === weekKey) reactionsGiven++
  }

  let bestDay: WeeklyReportStats['bestDay'] = null
  for (const [dk, cnt] of dayScores) {
    if (cnt > 0 && (!bestDay || cnt > bestDay.count)) {
      bestDay = { dayKey: dk, weekday: weekdayLabelRu(dk), count: cnt }
    }
  }

  let topFailureReason: WeeklyFailureReason | null = null
  let maxReasonCount = 0
  for (const [r, cnt] of reasonCounts) {
    if (cnt > maxReasonCount) {
      maxReasonCount = cnt
      topFailureReason = r
    }
  }

  const completionRate =
    completed + failed > 0 ? Math.round((100 * completed) / (completed + failed)) : null
  const prevCompletionRate =
    prevCompleted + prevFailed > 0
      ? Math.round((100 * prevCompleted) / (prevCompleted + prevFailed))
      : null
  const deltaPct =
    completionRate !== null && prevCompletionRate !== null ? completionRate - prevCompletionRate : null

  const overall = getStreakSummary(u.id, resolvedZone, now).overall

  return {
    weekKey,
    prevWeekKey,
    zone: resolvedZone,
    created,
    completed,
    failed,
    completionRate,
    prevCompletionRate,
    deltaPct,
    bestDay,
    topFailureReason,
    partyContribution: { groupCompleted, challengeCheckins, reactionsGiven },
    streak: { current: overall.current, best: overall.best },
  }
}

function rowToView(row: WeeklyReportRow): WeeklyReportView {
  const stats = JSON.parse(row.stats_json) as WeeklyReportStats
  const recommendations = JSON.parse(row.recommendations_json) as string[]
  const insufficientData =
    stats.completed + stats.failed < 2 && stats.partyContribution.challengeCheckins < 2
  return {
    id: row.id,
    weekKey: row.week_key,
    stats,
    recommendations,
    adviceSource: row.advice_source,
    insufficientData,
    generatedAt: row.generated_at,
    ...(row.opened_at ? { openedAt: row.opened_at } : {}),
  }
}

export async function generateWeeklyReportForUser(
  s: Store,
  u: Account,
  weekKey: string,
  now = Date.now(),
  opts?: { deps?: WeeklyReportDeps; generator?: WeeklyAdviceGenerator; timeoutMs?: number },
): Promise<{ report: WeeklyReportView; created: boolean }> {
  const existing = stmtGetReport.get(u.id, weekKey) as WeeklyReportRow | undefined
  if (existing) return { report: rowToView(existing), created: false }

  const stats = computeWeeklyStats(s, u, weekKey, now)
  const useLlm = isFeatureEnabled('ff_weekly_report_llm', u.id)
  const advice = await resolveWeeklyAdvice(stats, {
    useLlm,
    generator: opts?.generator,
    timeoutMs: opts?.timeoutMs,
  })
  const reportId = id()

  const inserted = stmtInsertReport.run(
    reportId,
    u.id,
    weekKey,
    stats.zone,
    JSON.stringify(stats),
    JSON.stringify(advice.recommendations),
    advice.source,
    now,
  )
  const created = Number(inserted.changes) > 0
  if (created) {
    logEvent(s, u.id, 'weekly_report_generated', undefined, {
      weekKey,
      adviceSource: advice.source,
      completed: stats.completed,
      failed: stats.failed,
    })
    const summaryRate = stats.completionRate === null ? '' : ' · ' + stats.completionRate + '%'
    opts?.deps?.notify(
      s,
      u.id,
      'Итоги недели готовы' + summaryRate,
      undefined,
      false,
      now,
      undefined,
      'weekly:' + weekKey,
      'reports',
      'standard',
    )
  }
  const saved = stmtGetReport.get(u.id, weekKey) as unknown as WeeklyReportRow
  return { report: rowToView(saved), created }
}

export function generateWeeklyReportSync(
  s: Store,
  u: Account,
  weekKey: string,
  now = Date.now(),
  deps?: WeeklyReportDeps,
): { report: WeeklyReportView; created: boolean } {
  const existing = stmtGetReport.get(u.id, weekKey) as WeeklyReportRow | undefined
  if (existing) return { report: rowToView(existing), created: false }

  const stats = computeWeeklyStats(s, u, weekKey, now)
  const advice = buildRuleBasedAdvice(stats)
  const useLlm = isFeatureEnabled('ff_weekly_report_llm', u.id)
  const adviceSource = useLlm ? 'llm_fallback' : 'rule_based'
  const reportId = id()

  const inserted = stmtInsertReport.run(
    reportId,
    u.id,
    weekKey,
    stats.zone,
    JSON.stringify(stats),
    JSON.stringify(advice.recommendations),
    adviceSource,
    now,
  )
  const created = Number(inserted.changes) > 0
  if (created) {
    logEvent(s, u.id, 'weekly_report_generated', undefined, {
      weekKey,
      adviceSource,
      completed: stats.completed,
      failed: stats.failed,
    })
    const summaryRate = stats.completionRate === null ? '' : ' · ' + stats.completionRate + '%'
    deps?.notify(
      s,
      u.id,
      'Итоги недели готовы' + summaryRate,
      undefined,
      false,
      now,
      undefined,
      'weekly:' + weekKey,
      'reports',
      'standard',
    )
  }
  const saved = stmtGetReport.get(u.id, weekKey) as unknown as WeeklyReportRow
  return { report: rowToView(saved), created }
}

export function tickWeeklyReports(s: Store, deps: WeeklyReportDeps, now = Date.now()): boolean {
  if (s.users.some((u) => u.demo)) return false
  let dirty = false
  for (const u of s.users) {
    if (u.blocked) continue
    const party = s.parties.find((p) => p.members.includes(u.id))
    if (!isFeatureEnabled('ff_weekly_report', u.id, party?.id ?? null)) continue
    const zone = u.reporting || u.zone || 'Asia/Almaty'
    if (!isSundayEveningLocal(now, zone)) continue
    const weekKey = isoWeekKey(dateKey(now, zone))
    const res = generateWeeklyReportSync(s, u, weekKey, now, deps)
    if (res.created) dirty = true
  }
  return dirty
}

export function getLatestWeeklyReportView(s: Store, u: Account, now = Date.now()): WeeklyReportView {
  const row = stmtGetLatestReport.get(u.id) as WeeklyReportRow | undefined
  if (row) return rowToView(row)
  const zone = u.reporting || u.zone || 'Asia/Almaty'
  const weekKey = isoWeekKey(dateKey(now, zone))
  const stats = computeWeeklyStats(s, u, weekKey, now)
  const advice = buildRuleBasedAdvice(stats)
  return {
    id: 'preview-' + weekKey,
    weekKey,
    stats,
    recommendations: advice.recommendations,
    adviceSource: 'rule_based',
    insufficientData: advice.insufficientData,
    generatedAt: Date.parse(weekKey + 'T00:00:00Z'),
    isPreview: true,
  }
}

export function markWeeklyReportOpened(
  s: Store,
  uid: string,
  weekKey: string,
  now = Date.now(),
): boolean {
  const res = stmtMarkOpened.run(now, uid, weekKey)
  if (Number(res.changes) > 0) {
    logEvent(s, uid, 'weekly_report_opened', undefined, { weekKey })
    return true
  }
  return false
}

export function getWeeklyReportOpenStats(): { generated: number; opened: number } {
  const row = stmtOpenStats.get() as { generated: number; opened: number }
  return { generated: Number(row.generated), opened: Number(row.opened) }
}
