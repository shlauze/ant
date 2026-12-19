import { z } from 'zod'
import {
  REACTION_CATALOG,
  type ContentReportReason,
  type Goal,
  type NotificationCategory,
  type NotificationPriority,
  type ReactionCode,
  type ReactionSummary,
  type ReactionTargetType,
} from '../shared.ts'
import { audit, db, id, logEvent, type Account, type Store } from './db.ts'
import { isContentHidden } from './moderation.ts'
import { canInteractWithCommitment } from './policy.ts'
import { buildAccessContext, isBlockedBetween } from './social.ts'

function fail(ok: unknown, message = 'Действие недоступно', code = 400): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode: code, public: true })
}

export interface ReactionDeps {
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

interface ReactionRow {
  target_type: ReactionTargetType
  target_id: string
  user_id: string
  reaction_code: ReactionCode
  created_at: number
  updated_at: number
}

const reactionCodes = REACTION_CATALOG.map((r) => r.code) as [ReactionCode, ...ReactionCode[]]
const reactionCodeSet = new Set<string>(reactionCodes)
const reactionByCode = new Map(REACTION_CATALOG.map((r) => [r.code, r]))

const reactSchema = z
  .object({
    targetType: z.enum(['goal', 'group_commitment', 'challenge', 'challenge_checkin']),
    targetId: z.string().trim().min(1).max(64),
    code: z.enum(reactionCodes),
  })
  .strict()

const reportSchema = z
  .object({
    targetType: z.enum(['goal', 'group_commitment', 'challenge', 'challenge_checkin']),
    targetId: z.string().trim().min(1).max(64),
    reason: z.enum(['spam', 'abuse', 'inappropriate', 'other']),
    comment: z.string().trim().max(400).optional(),
  })
  .strict()

const stmtGetReaction = db.prepare(
  'SELECT * FROM reactions WHERE target_type=? AND target_id=? AND user_id=?',
)
const stmtListReactionsForTarget = db.prepare(
  'SELECT * FROM reactions WHERE target_type=? AND target_id=? ORDER BY updated_at DESC',
)
const stmtUpsertReaction = db.prepare(`
  INSERT INTO reactions(target_type, target_id, user_id, reaction_code, created_at, updated_at)
  VALUES(?, ?, ?, ?, ?, ?)
  ON CONFLICT(target_type, target_id, user_id) DO UPDATE SET
    reaction_code=excluded.reaction_code,
    updated_at=excluded.updated_at
`)
const stmtDeleteReaction = db.prepare(
  'DELETE FROM reactions WHERE target_type=? AND target_id=? AND user_id=?',
)
const stmtInsertReport = db.prepare(`
  INSERT OR IGNORE INTO content_reports(
    id, reporter_id, target_type, target_id, target_owner_id, reason, comment, status, created_at, resolved_at
  ) VALUES(?, ?, ?, ?, ?, ?, ?, 'open', ?, NULL)
`)
const stmtGetExistingReport = db.prepare(
  'SELECT id FROM content_reports WHERE reporter_id=? AND target_type=? AND target_id=?',
)
const stmtListReportedByUser = db.prepare(
  'SELECT target_type, target_id FROM content_reports WHERE reporter_id=?',
)
const stmtCountOpenReports = db.prepare("SELECT COUNT(*) AS n FROM content_reports WHERE status='open'")

const stmtGetGroupCommitmentMeta = db.prepare(
  'SELECT id, party_id, creator_id, title FROM group_commitments WHERE id=?',
)
const stmtGetChallengeMeta = db.prepare(
  'SELECT id, party_id, creator_id, title FROM challenges WHERE id=?',
)
const stmtGetCheckinMeta = db.prepare(`
  SELECT cc.id, cc.challenge_id, cc.user_id, c.party_id, c.title
  FROM challenge_checkins cc
  JOIN challenges c ON c.id = cc.challenge_id
  WHERE cc.id = ?
`)
const stmtIsChallengeMember = db.prepare(
  'SELECT 1 FROM challenge_participants WHERE challenge_id=? AND user_id=?',
)

function resolveTarget(
  s: Store,
  actor: Account,
  targetType: ReactionTargetType,
  targetId: string,
): { ownerId: string; title: string; goal?: Goal } {
  if (!actor.admin && isContentHidden(targetType, targetId)) {
    fail(false, 'Контент скрыт модератором', 403)
  }
  if (targetType === 'goal') {
    const g = s.goals.find((x) => x.id === targetId)
    fail(g, 'Объект не найден', 404)
    const ctx = buildAccessContext(s, actor, g.owner, { goal: g })
    fail(canInteractWithCommitment(g, ctx), 'Действие недоступно', 403)
    return { ownerId: g.owner, title: g.title, goal: g }
  }
  if (targetType === 'group_commitment') {
    const gc = stmtGetGroupCommitmentMeta.get(targetId) as
      { id: string; party_id: string; creator_id: string; title: string } | undefined
    fail(gc, 'Объект не найден', 404)
    const inParty = s.parties.some((p) => p.id === gc.party_id && p.members.includes(actor.id))
    fail(inParty && !isBlockedBetween(actor.id, gc.creator_id), 'Действие недоступно', 403)
    return { ownerId: gc.creator_id, title: gc.title }
  }
  if (targetType === 'challenge') {
    const c = stmtGetChallengeMeta.get(targetId) as
      { id: string; party_id: string | null; creator_id: string; title: string } | undefined
    fail(c, 'Объект не найден', 404)
    const allowed =
      Boolean(stmtIsChallengeMember.get(c.id, actor.id)) ||
      Boolean(c.party_id && s.parties.some((p) => p.id === c.party_id && p.members.includes(actor.id)))
    fail(allowed && !isBlockedBetween(actor.id, c.creator_id), 'Действие недоступно', 403)
    return { ownerId: c.creator_id, title: c.title }
  }
  const cc = stmtGetCheckinMeta.get(targetId) as
    | { id: string; challenge_id: string; user_id: string; party_id: string | null; title: string }
    | undefined
  fail(cc, 'Объект не найден', 404)
  const allowed =
    Boolean(stmtIsChallengeMember.get(cc.challenge_id, actor.id)) ||
    Boolean(cc.party_id && s.parties.some((p) => p.id === cc.party_id && p.members.includes(actor.id)))
  fail(allowed && !isBlockedBetween(actor.id, cc.user_id), 'Действие недоступно', 403)
  return { ownerId: cc.user_id, title: cc.title }
}

export function getReactionSummary(
  targetType: ReactionTargetType,
  targetId: string,
  viewerId: string,
  blockedUsers?: Set<string>,
): ReactionSummary {
  const rows = stmtListReactionsForTarget.all(targetType, targetId) as unknown as ReactionRow[]
  const counts: Partial<Record<ReactionCode, number>> = {}
  let total = 0
  let mine: ReactionCode | undefined

  for (const r of rows) {
    if (blockedUsers?.has(r.user_id) || !reactionCodeSet.has(r.reaction_code)) continue
    total += 1
    counts[r.reaction_code] = (counts[r.reaction_code] ?? 0) + 1
    if (r.user_id === viewerId) mine = r.reaction_code
  }

  return { total, counts, ...(mine ? { mine } : {}) }
}

export function getReactionMapForTargets(
  targets: Array<{ type: ReactionTargetType; id: string }>,
  viewerId: string,
  blockedUsers: Set<string>,
): Record<string, ReactionSummary> {
  const out: Record<string, ReactionSummary> = {}
  const seen = new Set<string>()
  for (const t of targets) {
    const key = t.type + ':' + t.id
    if (seen.has(key)) continue
    seen.add(key)
    out[key] = getReactionSummary(t.type, t.id, viewerId, blockedUsers)
  }
  return out
}

export function toggleReaction(
  s: Store,
  actor: Account,
  raw: unknown,
  deps: ReactionDeps,
  now = Date.now(),
) {
  const parsed = reactSchema.parse(
    Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([k]) => k !== 'action')),
  )
  const target = resolveTarget(s, actor, parsed.targetType, parsed.targetId)
  const existing = stmtGetReaction.get(parsed.targetType, parsed.targetId, actor.id) as
    ReactionRow | undefined

  let removed = false
  if (existing && existing.reaction_code === parsed.code) {
    stmtDeleteReaction.run(parsed.targetType, parsed.targetId, actor.id)
    removed = true
    logEvent(s, actor.id, 'reaction_removed', target.goal, {
      targetType: parsed.targetType,
      targetId: parsed.targetId,
      reactionCode: parsed.code,
    })
  } else {
    stmtUpsertReaction.run(parsed.targetType, parsed.targetId, actor.id, parsed.code, now, now)
    logEvent(s, actor.id, 'reaction_added', target.goal, {
      targetType: parsed.targetType,
      targetId: parsed.targetId,
      reactionCode: parsed.code,
    })
  }

  if (!removed && target.ownerId !== actor.id) {
    const owner = s.users.find((x) => x.id === target.ownerId)
    if (owner && !owner.demo) {
      const groupKey = 'react:' + parsed.targetType + ':' + parsed.targetId
      const rows = stmtListReactionsForTarget.all(
        parsed.targetType,
        parsed.targetId,
      ) as unknown as ReactionRow[]
      const otherReactors = rows.filter(
        (r) => r.user_id !== target.ownerId && !isBlockedBetween(target.ownerId, r.user_id),
      )
      const info = reactionByCode.get(parsed.code)
      const message =
        otherReactors.length <= 1
          ? actor.name + ' · ' + (info?.emoji ?? '') + ' ' + (info?.label ?? '') + ' · ' + target.title
          : actor.name + ' и ещё ' + (otherReactors.length - 1) + ' поддержали · ' + target.title

      deps.notify(
        s,
        target.ownerId,
        message,
        target.goal,
        false,
        now,
        actor.id,
        groupKey,
        'reactions',
        'standard',
      )
    }
  }

  return getReactionSummary(parsed.targetType, parsed.targetId, actor.id)
}

export function reportContent(s: Store, actor: Account, raw: unknown, now = Date.now()) {
  const parsed = reportSchema.parse(
    Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([k]) => k !== 'action')),
  )
  const target = resolveTarget(s, actor, parsed.targetType, parsed.targetId)
  fail(target.ownerId !== actor.id, 'Нельзя пожаловаться на собственный объект')

  const repId = id()
  const inserted = stmtInsertReport.run(
    repId,
    actor.id,
    parsed.targetType,
    parsed.targetId,
    target.ownerId,
    parsed.reason as ContentReportReason,
    parsed.comment ?? null,
    now,
  )
  if (Number(inserted.changes) === 0) {
    const prev = stmtGetExistingReport.get(actor.id, parsed.targetType, parsed.targetId) as
      { id: string } | undefined
    return { id: prev?.id || repId, duplicate: true }
  }

  audit(s, actor.id, 'Жалоба на контент', parsed.targetType + ':' + parsed.targetId, parsed.reason)
  logEvent(s, actor.id, 'content_reported', target.goal, {
    reportId: repId,
    targetType: parsed.targetType,
    targetId: parsed.targetId,
    reason: parsed.reason,
  })
  return { id: repId, duplicate: false }
}

export function getReportedTargetKeys(uid: string): Set<string> {
  const rows = stmtListReportedByUser.all(uid) as { target_type: string; target_id: string }[]
  return new Set(rows.map((r) => r.target_type + ':' + r.target_id))
}

export function countOpenContentReports(): number {
  return Number((stmtCountOpenReports.get() as { n: number }).n)
}
