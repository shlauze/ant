import {
  isOpen,
  type Goal,
  type PartnerRequestView,
  type PartnershipState,
  type Person,
  type PrivacySettings,
  type VisibleGoal,
} from '../shared.ts'
import { audit, db, id, logEvent, type Account, type Store } from './db.ts'
import { projectCommitmentForViewer } from './policy.ts'
import { buildAccessContext, canonicalPair, isBlockedBetween } from './social.ts'

function fail(ok: unknown, message = 'Действие недоступно', code = 400): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode: code, public: true })
}

export interface PartnershipRow {
  id: string
  user_a: string
  user_b: string
  initiated_by: string
  status: 'pending' | 'active' | 'ended'
  ended_by: string | null
  created_at: number
  ended_at: number | null
}

export interface PartnerDeps {
  notify: (
    s: Store,
    uid: string,
    body: string,
    g?: Goal,
    reminder?: boolean,
    at?: number,
    actor?: string,
  ) => void
  fallback: (s: Store, g: Goal, why: string, t?: number) => void
}

const stmtGetActiveForUser = db.prepare(
  "SELECT * FROM accountability_partnerships WHERE (user_a=? OR user_b=?) AND status='active' LIMIT 1",
)
const stmtListOpenForUser = db.prepare(
  "SELECT * FROM accountability_partnerships WHERE (user_a=? OR user_b=?) AND status IN ('pending','active') ORDER BY created_at DESC",
)
const stmtGetOpenPair = db.prepare(
  "SELECT * FROM accountability_partnerships WHERE user_a=? AND user_b=? AND status IN ('pending','active')",
)
const stmtCountOutgoingPending = db.prepare(
  "SELECT COUNT(*) AS n FROM accountability_partnerships WHERE initiated_by=? AND status='pending'",
)
const stmtCountActiveAll = db.prepare(
  "SELECT COUNT(*) AS n FROM accountability_partnerships WHERE status='active'",
)
const stmtInsertPartnership = db.prepare(`
  INSERT INTO accountability_partnerships(id, user_a, user_b, initiated_by, status, ended_by, created_at, ended_at)
  VALUES(?, ?, ?, ?, ?, NULL, ?, NULL)
`)
const stmtActivatePartnership = db.prepare(
  "UPDATE accountability_partnerships SET status='active', ended_by=NULL, ended_at=NULL WHERE id=?",
)
const stmtEndPartnership = db.prepare(
  "UPDATE accountability_partnerships SET status='ended', ended_by=?, ended_at=? WHERE id=?",
)
const stmtEndOtherPendingForUser = db.prepare(
  "UPDATE accountability_partnerships SET status='ended', ended_by=?, ended_at=? WHERE status='pending' AND id!=? AND (user_a=? OR user_b=?)",
)
const stmtRevokePartnerInvites = db.prepare(
  "UPDATE invitations SET revoked_at=? WHERE revoked_at IS NULL AND kind='partner' AND (inviter_id=? OR inviter_id=?)",
)

export function getActivePartnershipRow(uid: string): PartnershipRow | undefined {
  return stmtGetActiveForUser.get(uid, uid) as PartnershipRow | undefined
}

export function getActivePartnerId(uid: string): string | null {
  const row = getActivePartnershipRow(uid)
  if (!row) return null
  return row.user_a === uid ? row.user_b : row.user_a
}

export function countActivePartnerships(): number {
  return Number((stmtCountActiveAll.get() as { n: number }).n)
}

function finalizeActivation(
  s: Store,
  rowId: string,
  userA: string,
  userB: string,
  actorId: string,
  now: number,
) {
  stmtEndOtherPendingForUser.run(actorId, now, rowId, userA, userA)
  stmtEndOtherPendingForUser.run(actorId, now, rowId, userB, userB)
  stmtRevokePartnerInvites.run(now, userA, userB)
  audit(s, actorId, 'Назначен партнёр ответственности', userA === actorId ? userB : userA)
}

export function requestPartner(
  s: Store,
  actorId: string,
  targetUserId: string,
  deps: PartnerDeps,
  now = Date.now(),
) {
  fail(targetUserId && targetUserId !== actorId, 'Нельзя выбрать себя партнёром')
  const actor = s.users.find((u) => u.id === actorId)
  const target = s.users.find((u) => u.id === targetUserId && !u.demo)
  fail(actor && !actor.demo && !actor.blocked, 'Действие недоступно', 403)
  fail(target && !target.blocked, 'Пользователь недоступен', 404)
  fail(!isBlockedBetween(actorId, targetUserId), 'Пользователь недоступен', 403)

  fail(
    !getActivePartnerId(actorId) && !getActivePartnerId(targetUserId),
    'У одного из участников уже есть активный партнёр ответственности',
  )

  const [ua, ub] = canonicalPair(actorId, targetUserId)
  const existing = stmtGetOpenPair.get(ua, ub) as PartnershipRow | undefined
  if (existing) {
    if (existing.status === 'active') return { id: existing.id, status: 'active' as const }
    if (existing.initiated_by === actorId) return { id: existing.id, status: 'pending' as const }
    stmtActivatePartnership.run(existing.id)
    finalizeActivation(s, existing.id, ua, ub, actorId, now)
    logEvent(s, actorId, 'partner_accepted', undefined, { partnerId: targetUserId, via: 'reciprocal' })
    logEvent(s, targetUserId, 'partner_accepted', undefined, { partnerId: actorId, via: 'reciprocal' })
    deps.notify(
      s,
      targetUserId,
      actor.name + ' теперь ваш партнёр ответственности',
      undefined,
      false,
      now,
      actorId,
    )
    return { id: existing.id, status: 'active' as const, autoAccepted: true }
  }

  const outCount = Number((stmtCountOutgoingPending.get(actorId) as { n: number }).n)
  fail(outCount < 5, 'Слишком много ожидающих запросов партнёрства')

  const rowId = id()
  stmtInsertPartnership.run(rowId, ua, ub, actorId, 'pending', now)
  logEvent(s, actorId, 'partner_requested', undefined, { partnerId: targetUserId })
  deps.notify(
    s,
    targetUserId,
    actor.name + ' предлагает стать партнёрами ответственности',
    undefined,
    false,
    now,
    actorId,
  )
  return { id: rowId, status: 'pending' as const }
}

export function respondPartner(
  s: Store,
  actorId: string,
  requestOrUserId: string,
  decision: 'accept' | 'decline',
  deps: PartnerDeps,
  now = Date.now(),
) {
  const actor = s.users.find((u) => u.id === actorId)
  fail(actor && !actor.demo, 'Действие недоступно', 403)
  const rows = stmtListOpenForUser.all(actorId, actorId) as unknown as PartnershipRow[]
  const row = rows.find(
    (r) =>
      r.status === 'pending' &&
      r.initiated_by !== actorId &&
      (r.id === requestOrUserId || r.user_a === requestOrUserId || r.user_b === requestOrUserId),
  )
  fail(row, 'Запрос на партнёрство не найден', 404)
  const otherId = row.user_a === actorId ? row.user_b : row.user_a

  if (decision === 'decline') {
    stmtEndPartnership.run(actorId, now, row.id)
    logEvent(s, actorId, 'partner_declined', undefined, { partnerId: otherId })
    if (otherId !== actorId) {
      deps.notify(
        s,
        otherId,
        actor.name + ' отклонил(а) предложение стать партнёром ответственности',
        undefined,
        false,
        now,
        actorId,
      )
    }
    return { status: 'ended' as const }
  }

  fail(!actor.blocked, 'Создание и приглашения приостановлены', 403)
  fail(!isBlockedBetween(actorId, otherId), 'Пользователь недоступен', 403)
  const other = s.users.find((u) => u.id === otherId && !u.demo && !u.blocked)
  fail(other, 'Пользователь недоступен', 404)
  fail(
    !getActivePartnerId(actorId) && !getActivePartnerId(otherId),
    'У одного из участников уже есть активный партнёр ответственности',
  )

  stmtActivatePartnership.run(row.id)
  finalizeActivation(s, row.id, row.user_a, row.user_b, actorId, now)
  logEvent(s, actorId, 'partner_accepted', undefined, { partnerId: otherId, via: 'request' })
  logEvent(s, otherId, 'partner_accepted', undefined, { partnerId: actorId, via: 'request' })
  deps.notify(
    s,
    otherId,
    actor.name + ' принял(а) предложение стать партнёром ответственности',
    undefined,
    false,
    now,
    actorId,
  )
  return { status: 'active' as const, partnerId: otherId }
}

export function acceptPartnerInvite(
  s: Store,
  actorId: string,
  inviterId: string,
  deps: PartnerDeps,
  now = Date.now(),
) {
  fail(inviterId && inviterId !== actorId, 'Нельзя принять собственное приглашение')
  const actor = s.users.find((u) => u.id === actorId && !u.demo && !u.blocked)
  const inviter = s.users.find((u) => u.id === inviterId && !u.demo && !u.blocked)
  fail(actor && inviter, 'Пользователь недоступен', 404)
  fail(!isBlockedBetween(actorId, inviterId), 'Приглашение недоступно', 403)
  fail(
    !getActivePartnerId(actorId) && !getActivePartnerId(inviterId),
    'У одного из участников уже есть активный партнёр ответственности',
  )

  const [ua, ub] = canonicalPair(actorId, inviterId)
  const existing = stmtGetOpenPair.get(ua, ub) as PartnershipRow | undefined
  const rowId = existing?.id || id()
  if (existing) stmtActivatePartnership.run(existing.id)
  else stmtInsertPartnership.run(rowId, ua, ub, inviterId, 'active', now)

  finalizeActivation(s, rowId, ua, ub, actorId, now)
  logEvent(s, actorId, 'partner_accepted', undefined, { partnerId: inviterId, via: 'invite' })
  logEvent(s, inviterId, 'partner_accepted', undefined, { partnerId: actorId, via: 'invite' })
  deps.notify(
    s,
    inviterId,
    actor.name + ' теперь ваш партнёр ответственности',
    undefined,
    false,
    now,
    actorId,
  )
  return { id: rowId, partnerId: inviterId }
}

export function endPartner(
  s: Store,
  actorId: string,
  deps: PartnerDeps,
  now = Date.now(),
  reason?: string,
) {
  const row = getActivePartnershipRow(actorId)
  fail(row, 'Активный партнёр не найден', 404)
  const otherId = row.user_a === actorId ? row.user_b : row.user_a
  const actor = s.users.find((u) => u.id === actorId)

  stmtEndPartnership.run(actorId, now, row.id)
  for (const g of s.goals) {
    if (
      isOpen(g) &&
      ((g.owner === actorId && g.friend === otherId) || (g.owner === otherId && g.friend === actorId))
    ) {
      deps.fallback(s, g, 'Партнёрство завершено', now)
    }
  }
  deps.notify(
    s,
    otherId,
    (actor?.name || 'Участник') + ' завершил(а) режим партнёра ответственности',
    undefined,
    false,
    now,
    actorId,
  )
  logEvent(s, actorId, 'partner_ended', undefined, { partnerId: otherId, reason: reason || undefined })
  audit(s, actorId, 'Завершение партнёрства', otherId, reason)
}

export function endPartnershipOnBlock(
  s: Store,
  actorId: string,
  targetUserId: string,
  now = Date.now(),
) {
  if (!actorId || !targetUserId || actorId === targetUserId) return
  const [ua, ub] = canonicalPair(actorId, targetUserId)
  const row = stmtGetOpenPair.get(ua, ub) as PartnershipRow | undefined
  if (!row) return
  stmtEndPartnership.run(actorId, now, row.id)
  if (row.status === 'active') audit(s, actorId, 'Прекращено партнёрство при блокировке', targetUserId)
}

export function checkPartnerConflictOfInterest(
  s: Store,
  g: Goal,
  reviewerId: string,
  submittedAt: number,
  reviewedAt: number,
) {
  const verificationTimeMs = Math.max(0, reviewedAt - submittedAt)
  const reasons: string[] = []
  if (verificationTimeMs < 10_000) reasons.push('fast_approval')
  const hasReciprocalQuick = s.goals.some(
    (other) =>
      other.id !== g.id &&
      other.owner === reviewerId &&
      other.friend === g.owner &&
      other.status === 'confirmed' &&
      !!other.acceptedAt &&
      Math.abs(reviewedAt - other.changed) < 5 * 60_000,
  )
  if (hasReciprocalQuick) reasons.push('reciprocal_window')

  if (reasons.length) {
    const reason = reasons.join(',')
    logEvent(s, reviewerId, 'partner_conflict_flagged', g, {
      reason,
      verificationTimeMs,
      ownerId: g.owner,
    })
    audit(s, 'system', 'Сигнал конфликта интересов', g.id, reason)
    return { verificationTimeMs, flagged: true }
  }
  return { verificationTimeMs, flagged: false }
}

export function getPartnershipState(
  s: Store,
  u: Account,
  personResolver: (uid: string) => Person,
  privacyMap: Map<string, PrivacySettings>,
  viewerRelations: { friends: Set<string>; blocked: Set<string> },
  viewerPartyIds: Set<string>,
): PartnershipState {
  const rows = stmtListOpenForUser.all(u.id, u.id) as unknown as PartnershipRow[]
  let active: PartnershipState['active']
  const pending: PartnerRequestView[] = []

  for (const row of rows) {
    const otherId = row.user_a === u.id ? row.user_b : row.user_a
    if (viewerRelations.blocked.has(otherId)) continue
    if (row.status === 'active' && !active) {
      if (!privacyMap.has(otherId)) {
        const extra = buildAccessContext(s, u, otherId, { viewerRelations, activePartnerId: otherId })
        privacyMap.set(otherId, extra.ownerPrivacy)
      }
      const sharedCommitments: VisibleGoal[] = []
      for (const g of s.goals) {
        if (g.owner !== otherId) continue
        const ctx = buildAccessContext(s, u, otherId, {
          goal: g,
          privacyMap,
          viewerRelations,
          viewerPartyIds,
          activePartnerId: otherId,
        })
        const projected = projectCommitmentForViewer(g, ctx, personResolver)
        if (projected) sharedCommitments.push(projected)
      }
      active = {
        id: row.id,
        partner: personResolver(otherId),
        since: row.created_at,
        sharedCommitments,
      }
    } else if (row.status === 'pending') {
      pending.push({
        id: row.id,
        user: personResolver(otherId),
        direction: row.initiated_by === u.id ? 'outgoing' : 'incoming',
        createdAt: row.created_at,
      })
    }
  }

  return { ...(active ? { active } : {}), pending }
}
