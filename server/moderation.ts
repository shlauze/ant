import type {
  AdminContentReport,
  AdminHiddenContent,
  ContentReportReason,
  Person,
  ReactionTargetType,
} from '../shared.ts'
import { audit, db, logEvent, type Store } from './db.ts'

function fail(ok: unknown, message = 'Действие недоступно', code = 400): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode: code, public: true })
}

interface ReportRow {
  id: string
  reporter_id: string
  target_type: ReactionTargetType
  target_id: string
  target_owner_id: string
  reason: ContentReportReason
  comment: string | null
  status: 'open' | 'resolved' | 'dismissed'
  created_at: number
  resolved_at: number | null
  reviewed_by: string | null
  resolution_note: string | null
}

interface HiddenRow {
  target_type: ReactionTargetType
  target_id: string
  hidden: number
  reason: string
  hidden_by: string
  hidden_at: number
}

const stmtGetHidden = db.prepare(
  'SELECT hidden FROM hidden_content WHERE target_type=? AND target_id=? AND hidden=1',
)
const stmtListHidden = db.prepare(
  'SELECT target_type, target_id, hidden, reason, hidden_by, hidden_at FROM hidden_content WHERE hidden=1 ORDER BY hidden_at DESC',
)
const stmtUpsertHidden = db.prepare(`
  INSERT INTO hidden_content(
    target_type, target_id, hidden, reason, hidden_by, hidden_at, restored_by, restored_at, restore_reason
  ) VALUES(?, ?, 1, ?, ?, ?, NULL, NULL, NULL)
  ON CONFLICT(target_type, target_id) DO UPDATE SET
    hidden=1,
    reason=excluded.reason,
    hidden_by=excluded.hidden_by,
    hidden_at=excluded.hidden_at,
    restored_by=NULL,
    restored_at=NULL,
    restore_reason=NULL
`)
const stmtRestoreHidden = db.prepare(`
  UPDATE hidden_content
  SET hidden=0, restored_by=?, restored_at=?, restore_reason=?
  WHERE target_type=? AND target_id=? AND hidden=1
`)
const stmtGetReport = db.prepare('SELECT * FROM content_reports WHERE id=?')
const stmtListReports = db.prepare('SELECT * FROM content_reports ORDER BY created_at DESC LIMIT 200')
const stmtUpdateReport = db.prepare(
  'UPDATE content_reports SET status=?, resolved_at=?, reviewed_by=?, resolution_note=? WHERE id=?',
)

const stmtGetGroupCommitmentTitle = db.prepare('SELECT title FROM group_commitments WHERE id=?')
const stmtGetChallengeTitle = db.prepare('SELECT title FROM challenges WHERE id=?')
const stmtGetCheckinTitle = db.prepare(`
  SELECT c.title, cc.day_key
  FROM challenge_checkins cc
  JOIN challenges c ON c.id = cc.challenge_id
  WHERE cc.id = ?
`)

function resolveTargetTitle(s: Store, targetType: ReactionTargetType, targetId: string): string {
  if (targetType === 'goal') {
    return s.goals.find((g) => g.id === targetId)?.title || targetId
  }
  if (targetType === 'group_commitment') {
    return (
      (stmtGetGroupCommitmentTitle.get(targetId) as { title: string } | undefined)?.title || targetId
    )
  }
  if (targetType === 'challenge') {
    return (stmtGetChallengeTitle.get(targetId) as { title: string } | undefined)?.title || targetId
  }
  const cc = stmtGetCheckinTitle.get(targetId) as { title: string; day_key: string } | undefined
  return cc ? cc.title + ' · ' + cc.day_key : targetId
}

export function isContentHidden(targetType: ReactionTargetType, targetId: string): boolean {
  return Boolean(stmtGetHidden.get(targetType, targetId))
}

export function getHiddenTargetKeys(): Set<string> {
  const rows = stmtListHidden.all() as unknown as HiddenRow[]
  return new Set(rows.map((r) => r.target_type + ':' + r.target_id))
}

export function hideContent(
  s: Store,
  adminUid: string,
  targetType: ReactionTargetType,
  targetId: string,
  reason: string,
  now = Date.now(),
) {
  const cleanReason = reason.trim().slice(0, 400)
  fail(cleanReason.length >= 3, 'Укажите причину скрытия (минимум 3 символа)')
  stmtUpsertHidden.run(targetType, targetId, cleanReason, adminUid, now)
  audit(s, adminUid, 'Контент скрыт', targetType + ':' + targetId, cleanReason)
  logEvent(s, adminUid, 'content_hidden', undefined, {
    targetType,
    targetId,
    reason: cleanReason,
  })
}

export function restoreContent(
  s: Store,
  adminUid: string,
  targetType: ReactionTargetType,
  targetId: string,
  reason: string,
  now = Date.now(),
) {
  const cleanReason = reason.trim().slice(0, 400)
  fail(cleanReason.length >= 3, 'Укажите причину восстановления (минимум 3 символа)')
  const res = stmtRestoreHidden.run(adminUid, now, cleanReason, targetType, targetId)
  fail(Number(res.changes) > 0, 'Скрытый объект не найден', 404)
  audit(s, adminUid, 'Контент восстановлен', targetType + ':' + targetId, cleanReason)
  logEvent(s, adminUid, 'content_restored', undefined, {
    targetType,
    targetId,
    reason: cleanReason,
  })
}

export function reviewContentReport(
  s: Store,
  adminUid: string,
  reportId: string,
  decision: 'resolved' | 'dismissed',
  reason: string,
  hideObject: boolean,
  now = Date.now(),
) {
  const cleanReason = reason.trim().slice(0, 400)
  fail(cleanReason.length >= 3, 'Укажите решение (минимум 3 символа)')
  const rep = stmtGetReport.get(reportId) as ReportRow | undefined
  fail(rep, 'Жалоба не найдена', 404)

  stmtUpdateReport.run(decision, now, adminUid, cleanReason, reportId)
  if (hideObject) {
    hideContent(s, adminUid, rep.target_type, rep.target_id, cleanReason, now)
  }

  audit(
    s,
    adminUid,
    decision === 'dismissed' ? 'Жалоба отклонена' : 'Жалоба закрыта',
    reportId,
    cleanReason,
  )
  logEvent(s, adminUid, 'content_report_reviewed', undefined, {
    reportId,
    decision,
    hideObject,
    targetType: rep.target_type,
    targetId: rep.target_id,
  })
}

export function listAdminReports(s: Store, person: (uid: string) => Person): AdminContentReport[] {
  const hiddenSet = getHiddenTargetKeys()
  const rows = stmtListReports.all() as unknown as ReportRow[]
  return rows.map((r) => ({
    id: r.id,
    reporter: person(r.reporter_id),
    targetType: r.target_type,
    targetId: r.target_id,
    targetOwner: person(r.target_owner_id),
    targetTitle: resolveTargetTitle(s, r.target_type, r.target_id),
    reason: r.reason,
    ...(r.comment ? { comment: r.comment } : {}),
    status: r.status,
    createdAt: r.created_at,
    ...(r.resolved_at ? { resolvedAt: r.resolved_at } : {}),
    ...(r.reviewed_by ? { reviewedBy: r.reviewed_by } : {}),
    ...(r.resolution_note ? { resolutionNote: r.resolution_note } : {}),
    isHidden: hiddenSet.has(r.target_type + ':' + r.target_id),
  }))
}

export function listAdminHiddenContent(s: Store): AdminHiddenContent[] {
  const rows = stmtListHidden.all() as unknown as HiddenRow[]
  return rows.map((r) => ({
    targetType: r.target_type,
    targetId: r.target_id,
    targetTitle: resolveTargetTitle(s, r.target_type, r.target_id),
    reason: r.reason,
    hiddenBy: r.hidden_by,
    hiddenAt: r.hidden_at,
  }))
}
