import { pledgeFunds } from '../shared.ts'
import { z } from 'zod'
import {
  PLEDGE_CANCEL_MS,
  PLEDGE_MIN_KZT,
  PLEDGE_MAX_KZT,
  day,
  type Goal,
  type PledgeStatus,
  type PledgeBeneficiary,
  type PledgeView,
  type UserPledgeSummary,
} from '../shared.ts'
import {
  db,
  id,
  fileDetails,
  stmtMarkFileUsed,
  stmtCheckDigest,
  stmtDeleteFile,
  transaction,
  type Account,
  type Store,
} from './db.ts'
import { isFeatureEnabled } from './flags.ts'
import { areFriends, isBlockedBetween } from './social.ts'
import { canViewPledgeReceipt } from './policy.ts'

export interface PledgeRow {
  id: string
  goal_id: string
  owner_id: string
  amount_kzt: number
  beneficiary_kind: PledgeBeneficiary
  recipient_user_id: string | null
  charity_key: string | null
  status: PledgeStatus
  receipt_file_id: string | null
  receipt_digest: string | null
  receipt_at: number | null
  settled_at: number | null
  version: number
  created_at: number
  updated_at: number
}
const byGoal = db.prepare('SELECT * FROM goal_pledges WHERE goal_id=?')
const byFile = db.prepare('SELECT * FROM goal_pledges WHERE receipt_file_id=?')
const byOwner = db.prepare('SELECT * FROM goal_pledges WHERE owner_id=?')
const byRecipient = db.prepare(
  "SELECT * FROM goal_pledges WHERE recipient_user_id=? AND status='receipt_submitted'",
)
const all = db.prepare('SELECT * FROM goal_pledges')
const outstanding = new Set<PledgeStatus>(['due', 'receipt_submitted'])
const pending = new Set<PledgeStatus>(['awaiting_appeal', 'due', 'receipt_submitted'])
export const getPledgeRowByGoal = (goalId: string) => byGoal.get(goalId) as PledgeRow | undefined
export const findPledgeByReceiptFile = (fileId: string) => byFile.get(fileId) as PledgeRow | undefined
function ensure(ok: unknown, message: string, statusCode = 400): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode, public: true })
}
const parsed = z
  .object({
    reviewerId: z.string().min(1).max(100),
    amountKzt: z.number().int().min(PLEDGE_MIN_KZT).max(PLEDGE_MAX_KZT),
    beneficiaryKind: z.enum(['friend', 'party', 'charity']),
    recipientUserId: z.string().min(1).max(100).optional(),
    charityKey: z.string().trim().min(3).max(100).optional(),
    accepted: z.literal(true),
  })
  .strict()
function ledger(row: PledgeRow, actor: string, event: string, now: number) {
  db.prepare(
    'INSERT INTO pledge_ledger(id,pledge_id,goal_id,actor_id,event_type,amount_kzt,created_at) VALUES(?,?,?,?,?,?,?)',
  ).run(id(), row.id, row.goal_id, actor, event, row.amount_kzt, now)
}
export function createPledge(s: Store, owner: Account, goal: Goal, raw: unknown, now: number) {
  ensure(
    !owner.demo && !owner.blocked && isFeatureEnabled('ff_pledge_p2p', owner.id),
    'Цена слова недоступна',
    403,
  )
  ensure(!goal.repeat && !goal.groupCommitmentId, 'Цена слова доступна только для разовых личных целей')
  ensure(
    !(byOwner.all(owner.id) as unknown as PledgeRow[]).some((p) => pending.has(p.status)),
    'Сначала завершите предыдущий расчёт по цене слова',
    409,
  )
  const p = parsed.parse(raw)
  ensure(
    p.reviewerId !== owner.id &&
      areFriends(owner.id, p.reviewerId) &&
      !isBlockedBetween(owner.id, p.reviewerId) &&
      s.users.some((a) => a.id === p.reviewerId && !a.blocked && !a.demo),
    'Выберите друга для проверки',
    403,
  )
  ensure(!goal.friend || goal.friend === p.reviewerId, 'Выберите друга для проверки')
  let recipient: string | null = null
  let charity: string | null = null
  if (p.beneficiaryKind === 'charity') {
    ensure(
      p.charityKey && pledgeFunds.some((f) => f.key === p.charityKey) && !p.recipientUserId,
      'Укажите название благотворительной организации',
    )
    charity = p.charityKey
  } else {
    ensure(p.recipientUserId && !p.charityKey, 'Выберите получателя')
    recipient = p.recipientUserId
    ensure(
      recipient !== owner.id &&
        s.users.some((a) => a.id === recipient && !a.demo && !a.blocked && !a.admin) &&
        !isBlockedBetween(owner.id, recipient),
      'Получатель недоступен',
      403,
    )
    ensure(
      p.beneficiaryKind === 'friend'
        ? areFriends(owner.id, recipient)
        : s.parties.some((x) => x.members.includes(owner.id) && x.members.includes(recipient!)),
      'Получатель должен быть другом или участником вашей пати',
      403,
    )
  }
  transaction(() => {
    db.prepare(
      `INSERT INTO goal_pledges(id,goal_id,owner_id,amount_kzt,beneficiary_kind,recipient_user_id,charity_key,status,created_at,updated_at)
      VALUES(?,?,?,?,?,?,?,'committed',?,?)`,
    ).run(id(), goal.id, owner.id, p.amountKzt, p.beneficiaryKind, recipient, charity, now, now)
    ledger(getPledgeRowByGoal(goal.id)!, owner.id, 'pledge_created', now)
  })
  goal.commitmentMode = 'financial'
  goal.mode = 'social'
  goal.friend = p.reviewerId
  goal.verificationMethod = 'friend'
  delete goal.invite
  delete goal.candidate
}
export function assertAssignedReviewer(goal: Goal, reviewerId: string) {
  ensure(
    goal.commitmentMode !== 'financial' || goal.friend === reviewerId,
    'Проверить может только назначенный друг',
    403,
  )
}
export function assertPledgeCancellation(goal: Goal, now: number) {
  const row = getPledgeRowByGoal(goal.id)
  ensure(
    !row || now <= row.created_at + PLEDGE_CANCEL_MS,
    'Отмена цены слова доступна в течение 15 минут',
  )
}
function transition(row: PledgeRow, status: PledgeStatus, actor: string, now: number) {
  if (status === row.status) return false
  transaction(() => {
    // No automated reversal of externally confirmed transfers.
    const dropReceipt =
      row.receipt_file_id &&
      (status === 'cancelled' || status === 'released' || status === 'awaiting_appeal')
    db.prepare(
      `UPDATE goal_pledges SET status=?,version=version+1,updated_at=?,
      receipt_file_id=CASE WHEN ? THEN NULL ELSE receipt_file_id END,
      receipt_digest=CASE WHEN ? THEN NULL ELSE receipt_digest END WHERE id=?`,
    ).run(status, now, dropReceipt ? 1 : 0, dropReceipt ? 1 : 0, row.id)
    if (dropReceipt) stmtDeleteFile.run(row.receipt_file_id!)
    ledger(row, actor, 'status_' + status, now)
  })
  return true
}
export type PledgeNotify = (target: string, body: string, goal?: Goal) => void
export function syncPledges(s: Store, now: number, notify?: PledgeNotify) {
  if (!s.users.some((u) => !u.demo)) return false
  const goals = new Map(s.goals.filter((g) => g.commitmentMode === 'financial').map((g) => [g.id, g]))
  if (!goals.size) return false
  let changed = false
  for (const row of all.all() as unknown as PledgeRow[]) {
    const goal = goals.get(row.goal_id)
    if (!goal || goal.owner !== row.owner_id) continue
    // Receipt files are not kept indefinitely after settlement.
    if (row.status === 'settled') {
      if (row.receipt_file_id && row.settled_at && now >= row.settled_at + 30 * day) {
        transaction(() => {
          db.prepare(
            'UPDATE goal_pledges SET receipt_file_id=NULL,version=version+1,updated_at=? WHERE id=?',
          ).run(now, row.id)
          stmtDeleteFile.run(row.receipt_file_id!)
          ledger(row, 'system', 'receipt_expired', now)
        })
        changed = true
      }
      continue
    }
    let next: PledgeStatus = row.status
    if (goal.status === 'confirmed') next = 'released'
    else if (goal.status === 'void' || goal.status === 'cancelled') next = 'cancelled'
    else if (goal.status === 'appeal') next = 'awaiting_appeal'
    else if (goal.status === 'failed') {
      const final = finalFailure(goal, now)
      next = final ? (row.status === 'receipt_submitted' ? row.status : 'due') : 'awaiting_appeal'
    }
    if (transition(row, next, 'system', now)) {
      changed = true
      if (next === 'due') notify?.(row.owner_id, 'Цена слова: доступна загрузка чека', goal)
      if (next === 'released') notify?.(row.owner_id, 'Цена слова: перевод не требуется', goal)
    }
  }
  return changed
}
function authorizedRecipient(row: PledgeRow, viewer: Account) {
  return (
    !viewer.demo &&
    !viewer.blocked &&
    row.recipient_user_id === viewer.id &&
    !isBlockedBetween(row.owner_id, viewer.id)
  )
}
function verifier(row: PledgeRow, viewer: Account) {
  return (
    viewer.id !== row.owner_id &&
    !viewer.demo &&
    !viewer.blocked &&
    (row.beneficiary_kind === 'charity' ? Boolean(viewer.admin) : authorizedRecipient(row, viewer))
  )
}
export function canAccessReceipt(row: PledgeRow, viewer: Account) {
  return canViewPledgeReceipt({
    ownerId: row.owner_id,
    recipientId: row.recipient_user_id,
    viewerId: viewer.id,
    viewerIsAdmin: row.beneficiary_kind === 'charity' && !!viewer.admin && !viewer.demo,
    viewerBlocked: !!viewer.blocked,
    blockedBetween: isBlockedBetween(row.owner_id, viewer.id),
    status: row.status,
  })
}
export function projectPledgeForViewer(
  s: Store,
  row: PledgeRow | undefined,
  viewer: Account,
): PledgeView | undefined {
  if (
    !row ||
    viewer.demo ||
    !(viewer.id === row.owner_id || viewer.admin || authorizedRecipient(row, viewer))
  )
    return undefined
  return {
    goalId: row.goal_id,
    ownerId: row.owner_id,
    ownerName: s.users.find((u) => u.id === row.owner_id)?.name || 'Участник удалён',
    version: row.version,
    amountKzt: row.amount_kzt,
    currency: 'KZT',
    beneficiaryKind: row.beneficiary_kind,
    donationUrl: pledgeFunds.find((f) => f.key === row.charity_key)?.url,
    recipientName:
      pledgeFunds.find((f) => f.key === row.charity_key)?.name ||
      row.charity_key ||
      s.users.find((u) => u.id === row.recipient_user_id)?.name ||
      'Получатель недоступен',
    status: row.status,
    cancelUntil: row.created_at + PLEDGE_CANCEL_MS,
    ...(row.receipt_file_id && canAccessReceipt(row, viewer)
      ? { receiptFileId: row.receipt_file_id }
      : {}),
    canSubmitReceipt: viewer.id === row.owner_id && !viewer.blocked && row.status === 'due',
    canConfirmReceipt: row.status === 'receipt_submitted' && verifier(row, viewer),
  }
}
export function getPledgeSummary(s: Store, viewer: Account): UserPledgeSummary {
  const rows = byOwner.all(viewer.id) as unknown as PledgeRow[]
  return {
    activeKzt: rows
      .filter((p) => p.status === 'committed' || p.status === 'awaiting_appeal')
      .reduce((n, p) => n + p.amount_kzt, 0),
    outstandingKzt: rows.filter((p) => outstanding.has(p.status)).reduce((n, p) => n + p.amount_kzt, 0),
    settledKzt: rows.filter((p) => p.status === 'settled').reduce((n, p) => n + p.amount_kzt, 0),
    pending: rows.filter((p) => pending.has(p.status)).map((p) => projectPledgeForViewer(s, p, viewer)!),
  }
}
export function getPledgeReviews(s: Store, viewer: Account) {
  return (byRecipient.all(viewer.id) as unknown as PledgeRow[])
    .filter((p) => verifier(p, viewer))
    .map((p) => projectPledgeForViewer(s, p, viewer)!)
}
export function submitPledgeReceipt(
  s: Store,
  viewer: Account,
  space: string,
  raw: Record<string, unknown>,
  now: number,
  notify: PledgeNotify,
) {
  const row = getPledgeRowByGoal(z.string().max(100).parse(raw.id))
  ensure(
    row && row.owner_id === viewer.id && !viewer.demo && !viewer.blocked && space === 'live',
    'Цена слова недоступна',
    404,
  )
  ensure(
    row.version === raw.pledgeVersion && row.status === 'due',
    'Статус изменился. Обновите данные и повторите.',
    409,
  )
  ensure(
    s.goals.some((g) => g.id === row.goal_id && g.owner === row.owner_id && finalFailure(g, now)),
    'Статус изменился. Обновите данные и повторите.',
    409,
  )
  const fid = z.string().min(1).max(100).parse(raw.fileId)
  const file = fileDetails(fid, space, viewer.id)
  ensure(
    file && (file.type.startsWith('image/') || file.type === 'application/pdf'),
    'Загрузите изображение или PDF чека',
  )
  const digest = db.prepare('SELECT digest FROM files WHERE id=?').get(fid)?.digest
  ensure(
    typeof digest === 'string' &&
      !stmtCheckDigest.get(space, fid) &&
      !db.prepare('SELECT 1 FROM goal_pledges WHERE receipt_digest=?').get(digest),
    'Этот файл уже использован',
    409,
  )
  transaction(() => {
    stmtMarkFileUsed.run(fid)
    db.prepare(
      "UPDATE goal_pledges SET receipt_file_id=?,receipt_digest=?,receipt_at=?,status='receipt_submitted',version=version+1,updated_at=? WHERE id=?",
    ).run(fid, digest, now, now, row.id)
    ledger(row, viewer.id, 'receipt_submitted', now)
  })
  if (row.recipient_user_id && !isBlockedBetween(row.owner_id, row.recipient_user_id))
    notify(row.recipient_user_id, 'Цена слова: получен чек для подтверждения')
}
export function confirmPledgeReceipt(
  s: Store,
  viewer: Account,
  raw: Record<string, unknown>,
  now: number,
  notify: PledgeNotify,
) {
  const row = getPledgeRowByGoal(z.string().max(100).parse(raw.id))
  ensure(row && verifier(row, viewer), 'Цена слова недоступна', 404)
  ensure(
    row.version === raw.pledgeVersion && row.status === 'receipt_submitted' && row.receipt_file_id,
    'Статус изменился. Обновите данные и повторите.',
    409,
  )
  ensure(
    s.goals.some((g) => g.id === row.goal_id && g.owner === row.owner_id && finalFailure(g, now)),
    'Статус изменился. Обновите данные и повторите.',
    409,
  )
  const decision = z.enum(['confirm', 'reject']).parse(raw.decision)
  transaction(() => {
    if (decision === 'confirm') {
      db.prepare(
        "UPDATE goal_pledges SET status='settled',confirmed_by=?,settled_at=?,version=version+1,updated_at=? WHERE id=?",
      ).run(viewer.id, now, now, row.id)
    } else {
      db.prepare(
        "UPDATE goal_pledges SET status='due',receipt_file_id=NULL,receipt_digest=NULL,receipt_at=NULL,version=version+1,updated_at=? WHERE id=?",
      ).run(now, row.id)
      stmtDeleteFile.run(row.receipt_file_id!)
    }
    ledger(row, viewer.id, 'receipt_' + (decision === 'confirm' ? 'confirmed' : 'rejected'), now)
  })
  notify(
    row.owner_id,
    decision === 'confirm' ? 'Цена слова: чек подтверждён' : 'Цена слова: чек отклонён',
    s.goals.find((g) => g.id === row.goal_id),
  )
}
function finalFailure(g: Goal, now: number) {
  return (
    g.status === 'failed' &&
    Boolean(
      g.resolved ||
      (g.failedAt &&
        now >= g.failedAt + 2 * day &&
        !(g.commitmentMode === 'financial' && g.outcome === 'rejected')),
    )
  )
}
export function pledgeMetrics(s: Store, now: number) {
  const rows = all.all() as unknown as PledgeRow[]
  const ids = new Set(rows.map((p) => p.goal_id))
  const terminal = (g: Goal) => g.due <= now && (g.status === 'confirmed' || finalFailure(g, now))
  const withPledge = s.goals.filter((g) => ids.has(g.id) && terminal(g))
  const without = s.goals.filter(
    (g) => !ids.has(g.id) && g.commitmentMode !== 'financial' && terminal(g),
  )
  const rate = (goals: Goal[]) =>
    goals.length
      ? Math.round((100 * goals.filter((g) => g.status === 'confirmed').length) / goals.length) +
        '% (' +
        goals.length +
        ')'
      : 'Нет данных'
  return {
    'Цена слова · обязательства': rows.length,
    'Цена слова · ожидают расчёта, ₸': rows
      .filter((p) => outstanding.has(p.status))
      .reduce((n, p) => n + p.amount_kzt, 0),
    'Цена слова · подтверждено чеков': rows.filter((p) => p.status === 'settled').length,
    'Цена слова · подтверждено по чекам, ₸': rows
      .filter((p) => p.status === 'settled')
      .reduce((n, p) => n + p.amount_kzt, 0),
    'Выполнение с ценой слова': rate(withPledge),
    'Выполнение без цены слова': rate(without),
  }
}
