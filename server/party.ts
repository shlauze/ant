import { z } from 'zod'
import {
  categories,
  dateKey,
  day,
  hour,
  isOpen,
  type Goal,
  type GroupCommitmentStatus,
  type GroupCommitmentView,
  type GroupParticipantStatus,
  type GroupSuccessMode,
  type GroupSuccessPolicy,
  type Person,
  type PrivacySettings,
  type Proof,
} from '../shared.ts'
import { audit, db, id, logEvent, type Account, type Party, type Store } from './db.ts'
import { isFeatureEnabled } from './flags.ts'
import { projectGroupParticipantStatus } from './policy.ts'
import { buildAccessContext, isBlockedBetween } from './social.ts'

function fail(ok: unknown, message = 'Действие недоступно', code = 400): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode: code, public: true })
}

export interface PartyDeps {
  notify: (
    s: Store,
    uid: string,
    body: string,
    g?: Goal,
    reminder?: boolean,
    at?: number,
    actor?: string,
  ) => void
  record: (g: Goal, by: string, what: string, reason?: string, at?: number) => void
}

interface PartyRow {
  id: string
  name: string
  owner_id: string
  max_members: number
  closed_at: number | null
  created_at: number
}

interface GroupCommitmentRow {
  id: string
  party_id: string
  creator_id: string
  title: string
  criteria: string
  proof_type: Proof
  category: string
  due_at: number
  zone: string
  success_policy: GroupSuccessPolicy
  success_mode: GroupSuccessMode
  min_required: number | null
  initial_member_ids_json: string
  status: GroupCommitmentStatus
  created_at: number
  activated_at: number | null
  resolved_at: number | null
}

interface GroupParticipantRow {
  group_commitment_id: string
  user_id: string
  commitment_id: string | null
  status: GroupParticipantStatus
  joined_at: number
  completed_at: number | null
  left_at: number | null
}

const groupCreateSchema = z
  .object({
    title: z.string().trim().min(1).max(100),
    criteria: z.string().trim().min(3).max(600),
    proofType: z.enum(['text', 'link', 'photo', 'pdf']).default('text'),
    category: z.enum(categories).default('Личное'),
    dueAt: z.number().int(),
    zone: z
      .string()
      .max(80)
      .refine((v) => {
        try {
          Intl.DateTimeFormat('ru', { timeZone: v })
          return true
        } catch {
          return false
        }
      }),
    successPolicy: z.enum(['flexible', 'all_or_nothing']).optional(),
    successMode: z.enum(['all_or_nothing', 'min_n', 'individual']).optional(),
    minRequired: z.number().int().min(2).max(30).optional(),
    activateNow: z.boolean().optional(),
  })
  .strict()

const stmtGetPartyRow = db.prepare('SELECT * FROM parties WHERE id=?')
const stmtUpsertPartyRow = db.prepare(`
  INSERT INTO parties(id, name, owner_id, max_members, closed_at, created_at)
  VALUES(?, ?, ?, ?, NULL, ?)
  ON CONFLICT(id) DO UPDATE SET name=excluded.name, owner_id=excluded.owner_id, max_members=excluded.max_members, closed_at=NULL
`)
const stmtClosePartyRow = db.prepare('UPDATE parties SET closed_at=? WHERE id=?')
const stmtUpsertPartyMember = db.prepare(`
  INSERT INTO party_members(party_id, user_id, role, joined_at, left_at)
  VALUES(?, ?, ?, ?, NULL)
  ON CONFLICT(party_id, user_id) DO UPDATE SET role=excluded.role, joined_at=excluded.joined_at, left_at=NULL
`)
const stmtLeavePartyMember = db.prepare(
  'UPDATE party_members SET left_at=? WHERE party_id=? AND user_id=? AND left_at IS NULL',
)
const stmtCloseAllPartyMembers = db.prepare(
  'UPDATE party_members SET left_at=? WHERE party_id=? AND left_at IS NULL',
)
const stmtUpdateMemberRole = db.prepare(
  'UPDATE party_members SET role=? WHERE party_id=? AND user_id=? AND left_at IS NULL',
)
const stmtListOpenPartyIdsForUser = db.prepare(`
  SELECT pm.party_id
  FROM party_members pm
  JOIN parties p ON p.id = pm.party_id
  WHERE pm.user_id = ? AND pm.left_at IS NULL AND p.closed_at IS NULL
`)

const stmtGetGroupCommitment = db.prepare('SELECT * FROM group_commitments WHERE id=?')
const stmtListGroupCommitmentsByParty = db.prepare(
  'SELECT * FROM group_commitments WHERE party_id=? ORDER BY created_at DESC LIMIT 20',
)
const stmtListOpenGroupCommitmentsByParty = db.prepare(
  "SELECT * FROM group_commitments WHERE party_id=? AND status IN ('draft', 'active') ORDER BY created_at DESC",
)
const stmtListDueActiveGroupCommitments = db.prepare(
  "SELECT * FROM group_commitments WHERE status='active' AND due_at < ?",
)
const stmtInsertGroupCommitment = db.prepare(`
  INSERT INTO group_commitments(
    id, party_id, creator_id, title, criteria, proof_type, category, due_at, zone,
    success_policy, success_mode, min_required, initial_member_ids_json, status,
    created_at, activated_at, resolved_at
  ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, NULL, NULL)
`)
const stmtActivateGroupCommitment = db.prepare(
  "UPDATE group_commitments SET status='active', initial_member_ids_json=?, activated_at=? WHERE id=?",
)
const stmtUpdateDraftMembers = db.prepare(
  "UPDATE group_commitments SET initial_member_ids_json=? WHERE id=? AND status='draft'",
)
const stmtResolveGroupCommitment = db.prepare(
  'UPDATE group_commitments SET status=?, resolved_at=? WHERE id=?',
)

const stmtListParticipants = db.prepare(
  'SELECT * FROM group_commitment_participants WHERE group_commitment_id=? ORDER BY joined_at ASC',
)
const stmtGetParticipant = db.prepare(
  'SELECT * FROM group_commitment_participants WHERE group_commitment_id=? AND user_id=?',
)
const stmtUpsertParticipant = db.prepare(`
  INSERT INTO group_commitment_participants(
    group_commitment_id, user_id, commitment_id, status, joined_at, completed_at, left_at
  ) VALUES(?, ?, ?, ?, ?, ?, ?)
  ON CONFLICT(group_commitment_id, user_id) DO UPDATE SET
    commitment_id=excluded.commitment_id,
    status=excluded.status,
    joined_at=excluded.joined_at,
    completed_at=excluded.completed_at,
    left_at=excluded.left_at
`)
const stmtDeleteParticipant = db.prepare(
  'DELETE FROM group_commitment_participants WHERE group_commitment_id=? AND user_id=?',
)
const stmtPruneDraftParticipants = db.prepare(
  'DELETE FROM group_commitment_participants WHERE group_commitment_id=?',
)
const stmtUpdateParticipantGoalStatus = db.prepare(
  'UPDATE group_commitment_participants SET status=?, completed_at=? WHERE group_commitment_id=? AND user_id=?',
)
const stmtMarkParticipantLeft = db.prepare(
  'UPDATE group_commitment_participants SET status=?, left_at=? WHERE group_commitment_id=? AND user_id=?',
)
const stmtMarkParticipantLeftTimestamp = db.prepare(
  'UPDATE group_commitment_participants SET left_at=? WHERE group_commitment_id=? AND user_id=?',
)

const stmtInsertNudge = db.prepare(`
  INSERT OR IGNORE INTO group_nudges(group_commitment_id, target_user_id, nudged_by, day_key, created_at)
  VALUES(?, ?, ?, ?, ?)
`)
const stmtHasNudgeOnDay = db.prepare(
  'SELECT 1 FROM group_nudges WHERE group_commitment_id=? AND target_user_id=? AND day_key=?',
)

export function getPartyLimits(userId?: string) {
  const minMembers = Math.max(2, Number(process.env.PARTY_MIN_MEMBERS) || 2)
  const maxMembers = Math.max(minMembers, Math.min(30, Number(process.env.PARTY_MAX_MEMBERS) || 8))
  const multiParty = isFeatureEnabled('ff_multi_party', userId)
  const configuredParties = Number(process.env.MAX_ACTIVE_PARTIES_PER_USER) || 1
  const maxActivePartiesPerUser = multiParty
    ? Math.max(2, configuredParties)
    : Math.max(1, configuredParties)
  return { minMembers, maxMembers, maxActivePartiesPerUser }
}

export function getGroupCommitmentById(gcId: string): GroupCommitmentRow | undefined {
  return stmtGetGroupCommitment.get(gcId) as GroupCommitmentRow | undefined
}

export function ensurePartySynced(p: Party, maxMembers = 8, now = Date.now()) {
  const existing = stmtGetPartyRow.get(p.id) as PartyRow | undefined
  stmtUpsertPartyRow.run(
    p.id,
    p.name,
    p.owner,
    existing?.max_members || maxMembers,
    existing?.created_at || now,
  )
  for (const mid of p.members) {
    stmtUpsertPartyMember.run(p.id, mid, mid === p.owner ? 'owner' : 'member', now)
  }
}

export function countActivePartiesForUser(s: Store, uid: string): number {
  const storePartyIds = new Set(s.parties.map((p) => p.id))
  const activeIds = new Set<string>()
  for (const p of s.parties) {
    if (p.members.includes(uid)) activeIds.add(p.id)
  }
  const dbRows = stmtListOpenPartyIdsForUser.all(uid) as { party_id: string }[]
  for (const row of dbRows) {
    if (storePartyIds.has(row.party_id)) activeIds.add(row.party_id)
  }
  return activeIds.size
}

export function computeGroupMetrics(participants: Pick<GroupParticipantRow, 'status'>[]) {
  const initialCount = participants.length
  const leftCount = participants.filter((p) => p.status === 'left').length
  const remainingCount = initialCount - leftCount
  const completedCount = participants.filter((p) => p.status === 'completed').length
  const remainingRate =
    remainingCount > 0 ? Math.min(100, Math.round((100 * completedCount) / remainingCount)) : null
  const originalRate = initialCount > 0 ? Math.round((100 * completedCount) / initialCount) : null
  const dropoutRate = initialCount > 0 ? Math.round((100 * leftCount) / initialCount) : 0
  return {
    initialCount,
    remainingCount,
    completedCount,
    leftCount,
    remainingRate,
    originalRate,
    dropoutRate,
  }
}

export function createPartyV2(s: Store, u: Account, name: string, t = Date.now()): Party {
  const limits = getPartyLimits(u.id)
  fail(
    countActivePartiesForUser(s, u.id) < limits.maxActivePartiesPerUser,
    limits.maxActivePartiesPerUser === 1
      ? 'Вы уже состоите в активной пати'
      : 'Достигнут лимит активных пати',
  )
  const p: Party = {
    id: id(),
    owner: u.id,
    name,
    members: [u.id],
    code: id(),
    expires: t + 7 * day,
    likes: {},
  }
  s.parties.push(p)
  stmtUpsertPartyRow.run(p.id, p.name, p.owner, limits.maxMembers, t)
  stmtUpsertPartyMember.run(p.id, u.id, 'owner', t)
  audit(s, u.id, 'Создана пати', p.id, p.name)
  logEvent(s, u.id, 'party_created', undefined, { partyId: p.id, maxMembers: limits.maxMembers })
  logEvent(s, u.id, 'invite_created', undefined, { kind: 'party', targetId: p.id })
  return p
}

export function joinPartyV2(s: Store, u: Account, p: Party, deps: PartyDeps, t = Date.now()) {
  const row = stmtGetPartyRow.get(p.id) as PartyRow | undefined
  fail(!row?.closed_at, 'Пати закрыта', 404)
  fail(!isBlockedBetween(u.id, p.owner), 'Приглашение недоступно', 403)
  if (p.members.includes(u.id)) {
    ensurePartySynced(p, getPartyLimits(p.owner).maxMembers, t)
    return
  }
  const memberLimits = getPartyLimits(u.id)
  const partyLimits = getPartyLimits(p.owner)
  const maxMembers = row?.max_members ?? partyLimits.maxMembers
  fail(
    countActivePartiesForUser(s, u.id) < memberLimits.maxActivePartiesPerUser,
    'Сначала выйдите из текущей пати',
  )
  fail(p.members.length < maxMembers, 'В пати уже максимум участников (' + maxMembers + ')')

  ensurePartySynced(p, maxMembers, t)
  p.members.push(u.id)
  stmtUpsertPartyMember.run(p.id, u.id, 'member', t)

  // Only enroll in draft group commitments; rejoining must never restore active commitments.
  const openGroups = stmtListOpenGroupCommitmentsByParty.all(p.id) as unknown as GroupCommitmentRow[]
  for (const gc of openGroups) {
    if (gc.status !== 'draft') continue
    stmtUpdateDraftMembers.run(JSON.stringify([...p.members]), gc.id)
    stmtUpsertParticipant.run(gc.id, u.id, null, 'active', t, null, null)
  }

  deps.notify(s, p.owner, u.name + ' теперь в пати', undefined, false, t, u.id)
  audit(s, u.id, 'Вступление в пати', p.id)
  logEvent(s, u.id, 'invite_accepted', undefined, { kind: 'party', targetId: p.id })
}

export function transferPartyOwnerV2(p: Party, newOwnerId: string, t = Date.now()) {
  ensurePartySynced(p, getPartyLimits(p.owner).maxMembers, t)
  const prevOwner = p.owner
  p.owner = newOwnerId
  p.code = id()
  p.expires = t + 7 * day
  stmtUpsertPartyRow.run(p.id, p.name, newOwnerId, getPartyLimits(newOwnerId).maxMembers, t)
  stmtUpdateMemberRole.run('member', p.id, prevOwner)
  stmtUpdateMemberRole.run('owner', p.id, newOwnerId)
}

export function closePartyV2(s: Store, u: Account, p: Party, deps: PartyDeps, t = Date.now()) {
  fail(p.owner === u.id, 'Закрыть пати может только владелец', 403)
  ensurePartySynced(p, getPartyLimits(p.owner).maxMembers, t)
  stmtClosePartyRow.run(t, p.id)
  stmtCloseAllPartyMembers.run(t, p.id)

  const openGroups = stmtListOpenGroupCommitmentsByParty.all(p.id) as unknown as GroupCommitmentRow[]
  const openGroupIds = new Set(openGroups.map((gc) => gc.id))
  for (const gc of openGroups) {
    stmtResolveGroupCommitment.run('cancelled', t, gc.id)
    audit(s, u.id, 'Групповое обязательство отменено при закрытии пати', gc.id)
    logEvent(s, u.id, 'group_commitment_resolved', undefined, {
      groupCommitmentId: gc.id,
      partyId: p.id,
      outcome: 'cancelled',
    })
  }

  for (const g of s.goals) {
    if (g.group !== p.id) continue
    g.shared = false
    delete g.group
    if (g.groupCommitmentId && openGroupIds.has(g.groupCommitmentId) && isOpen(g)) {
      g.status = 'cancelled'
      g.reason = 'Пати закрыта владельцем'
      deps.record(g, u.id, 'Пати закрыта владельцем', undefined, t)
    }
  }

  for (const mid of p.members) {
    if (mid !== u.id) {
      deps.notify(s, mid, u.name + ' закрыл(а) пати · ' + p.name, undefined, false, t, u.id)
    }
  }
  s.parties = s.parties.filter((x) => x.id !== p.id)
  audit(s, u.id, 'Закрытие пати', p.id, p.name)
  logEvent(s, u.id, 'party_closed', undefined, { partyId: p.id })
}

export function createGroupCommitment(
  s: Store,
  u: Account,
  p: Party,
  raw: unknown,
  deps: PartyDeps,
  t = Date.now(),
): string {
  fail(p.members.includes(u.id), 'Вы не состоите в этой пати', 403)
  ensurePartySynced(p, getPartyLimits(p.owner).maxMembers, t)
  const payload = Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(([k]) => k !== 'action'),
  )
  const parsed = groupCreateSchema.parse(payload)
  fail(parsed.dueAt >= t + hour && parsed.dueAt <= t + 30 * day, 'Выберите срок от 1 часа до 30 суток')

  const limits = getPartyLimits(u.id)
  const existingOpen = stmtListOpenGroupCommitmentsByParty.all(p.id) as unknown as GroupCommitmentRow[]
  fail(existingOpen.length < 3, 'В пати уже открыто максимум 3 групповых обязательства')

  const isStrict = parsed.successPolicy === 'all_or_nothing' || parsed.successMode === 'all_or_nothing'
  const successPolicy: GroupSuccessPolicy = isStrict ? 'all_or_nothing' : 'flexible'
  const successMode: GroupSuccessMode = isStrict
    ? 'all_or_nothing'
    : (parsed.successMode ?? (parsed.minRequired ? 'min_n' : 'individual'))
  const minRequired = successMode === 'min_n' ? (parsed.minRequired ?? 2) : null
  if (minRequired !== null) fail(minRequired >= 2, 'Минимум должно быть не меньше 2')

  const shouldActivate = parsed.activateNow ?? p.members.length >= limits.minMembers
  if (shouldActivate) {
    fail(
      p.members.length >= limits.minMembers,
      'Для запуска группового обязательства нужно минимум ' + limits.minMembers + ' участника',
    )
    if (minRequired !== null) {
      fail(minRequired <= p.members.length, 'Порог превышает число участников в пати')
    }
  }

  const gcId = id()
  stmtInsertGroupCommitment.run(
    gcId,
    p.id,
    u.id,
    parsed.title,
    parsed.criteria,
    parsed.proofType,
    parsed.category,
    parsed.dueAt,
    parsed.zone,
    successPolicy,
    successMode,
    minRequired,
    JSON.stringify([...p.members]),
    'draft',
    t,
  )
  for (const mid of p.members) {
    stmtUpsertParticipant.run(gcId, mid, null, 'active', t, null, null)
  }
  audit(s, u.id, 'Создано групповое обязательство', gcId, parsed.title)
  logEvent(s, u.id, 'group_commitment_created', undefined, {
    groupCommitmentId: gcId,
    partyId: p.id,
    successPolicy,
    successMode,
  })

  if (shouldActivate) activateGroupCommitment(s, u.id, gcId, p, deps, t)
  return gcId
}

export function activateGroupCommitment(
  s: Store,
  actorId: string,
  gcId: string,
  p: Party,
  deps: PartyDeps,
  t = Date.now(),
) {
  const gc = getGroupCommitmentById(gcId)
  fail(gc && gc.party_id === p.id, 'Групповое обязательство не найдено', 404)
  fail(gc.status === 'draft', 'Групповое обязательство уже запущено')
  fail(p.members.includes(actorId), 'Доступ только участникам пати', 403)
  const limits = getPartyLimits(actorId)
  fail(
    p.members.length >= limits.minMembers,
    'Для запуска нужно минимум ' + limits.minMembers + ' участника',
  )
  fail(gc.due_at > t, 'Срок выполнения уже прошёл')
  if (gc.success_mode === 'min_n' && gc.min_required) {
    fail(gc.min_required <= p.members.length, 'Порог превышает число участников в пати')
  }

  ensurePartySynced(p, limits.maxMembers, t)
  const initialMembers = [...p.members]
  stmtActivateGroupCommitment.run(JSON.stringify(initialMembers), t, gc.id)
  stmtPruneDraftParticipants.run(gc.id)

  for (const mid of initialMembers) {
    const personalGoal: Goal = {
      id: id(),
      owner: mid,
      title: gc.title,
      result: gc.criteria,
      category: gc.category || 'Личное',
      proof: gc.proof_type,
      mode: 'free',
      scope: 'party',
      commitmentMode: 'free',
      verificationMethod: isFeatureEnabled('ff_self_verify', mid) ? 'self' : 'admin',
      due: gc.due_at,
      original: gc.due_at,
      zone: gc.zone,
      shared: true,
      visibility: 'party',
      group: p.id,
      groupCommitmentId: gc.id,
      status: 'active',
      version: 0,
      submissions: [],
      audit: [],
      created: t,
      changed: t,
      policy: 'v1',
    }
    deps.record(personalGoal, actorId, 'Групповое обязательство запущено', undefined, t)
    s.goals.unshift(personalGoal)
    stmtUpsertParticipant.run(gc.id, mid, personalGoal.id, 'active', t, null, null)
    logEvent(s, mid, 'contract_activated', personalGoal, {
      cohort: 'party',
      scope: 'party',
      groupCommitmentId: gc.id,
      successPolicy: gc.success_policy,
      successMode: gc.success_mode,
    })
    if (mid !== actorId) {
      deps.notify(
        s,
        mid,
        'Групповое обязательство в пати · ' + gc.title,
        personalGoal,
        false,
        t,
        actorId,
      )
    }
  }

  audit(s, actorId, 'Запущено групповое обязательство', gc.id, gc.success_mode)
  logEvent(s, actorId, 'group_commitment_activated', undefined, {
    groupCommitmentId: gc.id,
    partyId: p.id,
    initialCount: initialMembers.length,
    successPolicy: gc.success_policy,
    successMode: gc.success_mode,
  })
}

export function evaluateGroupCommitment(s: Store, gcId: string, t = Date.now()): boolean {
  const gc = getGroupCommitmentById(gcId)
  if (!gc || gc.status !== 'active') return false

  const participants = stmtListParticipants.all(gcId) as unknown as GroupParticipantRow[]
  const metrics = computeGroupMetrics(participants)
  const present = participants.filter((r) => r.left_at === null)
  const limits = getPartyLimits(gc.creator_id)
  const pastDueWithoutPending = t > gc.due_at && !present.some((r) => r.status === 'submitted')

  let nextStatus: 'succeeded' | 'failed' | 'cancelled' | null = null

  if (gc.success_policy === 'all_or_nothing' || gc.success_mode === 'all_or_nothing') {
    if (participants.some((r) => r.status === 'left' || r.status === 'failed')) {
      nextStatus = 'failed'
    } else if (present.length < limits.minMembers && metrics.completedCount < metrics.initialCount) {
      nextStatus = 'cancelled'
    } else if (metrics.initialCount > 0 && metrics.completedCount === metrics.initialCount) {
      nextStatus = 'succeeded'
    } else if (pastDueWithoutPending) {
      nextStatus = 'failed'
    }
  } else {
    const presentSettled =
      present.length >= limits.minMembers &&
      present.every((r) => r.status === 'completed' || r.status === 'failed')

    if (presentSettled || (present.length >= limits.minMembers && pastDueWithoutPending)) {
      if (gc.success_mode === 'min_n') {
        const minReq = gc.min_required ?? 2
        nextStatus = metrics.completedCount >= minReq ? 'succeeded' : 'failed'
      } else {
        nextStatus = metrics.completedCount > 0 ? 'succeeded' : 'failed'
      }
    } else if (present.length < limits.minMembers) {
      nextStatus = 'cancelled'
    }
  }

  if (!nextStatus) return false

  stmtResolveGroupCommitment.run(nextStatus, t, gc.id)
  if (nextStatus === 'cancelled') {
    for (const r of present) {
      if (!r.commitment_id) continue
      const g = s.goals.find((x) => x.id === r.commitment_id)
      if (g && isOpen(g)) {
        g.shared = false
        delete g.group
      }
    }
  }

  audit(s, 'system', 'Итог группового обязательства', gc.id, nextStatus)
  logEvent(s, gc.creator_id, 'group_commitment_resolved', undefined, {
    groupCommitmentId: gc.id,
    partyId: gc.party_id,
    outcome: nextStatus,
    successPolicy: gc.success_policy,
    successMode: gc.success_mode,
    ...metrics,
  })
  return true
}

export function syncGroupParticipantFromGoal(s: Store, g: Goal, t = Date.now()): boolean {
  if (!g.groupCommitmentId) return false
  const row = stmtGetParticipant.get(g.groupCommitmentId, g.owner) as GroupParticipantRow | undefined
  if (!row || row.status === 'left') return false

  const nextStatus: GroupParticipantStatus =
    g.status === 'confirmed'
      ? 'completed'
      : g.status === 'submitted'
        ? 'submitted'
        : g.status === 'failed' || g.status === 'cancelled' || g.status === 'void'
          ? 'failed'
          : 'active'

  const completedAt = nextStatus === 'completed' ? (g.acceptedAt ?? t) : null
  if (row.status !== nextStatus || row.completed_at !== completedAt) {
    stmtUpdateParticipantGoalStatus.run(nextStatus, completedAt, g.groupCommitmentId, g.owner)
  }
  return evaluateGroupCommitment(s, g.groupCommitmentId, t)
}

export function handleMemberExitFromParty(
  s: Store,
  p: Party,
  whom: string,
  actorId: string,
  deps: PartyDeps,
  t = Date.now(),
) {
  ensurePartySynced(p, getPartyLimits(p.owner).maxMembers, t)
  stmtLeavePartyMember.run(t, p.id, whom)

  const openGroups = stmtListOpenGroupCommitmentsByParty.all(p.id) as unknown as GroupCommitmentRow[]
  for (const gc of openGroups) {
    if (gc.status === 'draft') {
      stmtDeleteParticipant.run(gc.id, whom)
      const nextInitial = p.members.filter((m) => m !== whom)
      stmtUpdateDraftMembers.run(JSON.stringify(nextInitial), gc.id)
      audit(s, actorId, 'Выход до запуска группового обязательства', gc.id, whom)
      continue
    }

    const participant = stmtGetParticipant.get(gc.id, whom) as GroupParticipantRow | undefined
    if (!participant) continue

    if (participant.status === 'completed') {
      stmtMarkParticipantLeftTimestamp.run(t, gc.id, whom)
      audit(s, actorId, 'Выход из пати после выполнения', gc.id, whom)
      evaluateGroupCommitment(s, gc.id, t)
      continue
    }

    if (participant.status !== 'left') {
      stmtMarkParticipantLeft.run('left', t, gc.id, whom)
      const personalGoal = participant.commitment_id
        ? s.goals.find((g) => g.id === participant.commitment_id)
        : undefined
      if (personalGoal) {
        personalGoal.shared = false
        delete personalGoal.group
        personalGoal.leftAt = t
        if (isOpen(personalGoal)) {
          personalGoal.status = 'failed'
          personalGoal.failedAt = t
          personalGoal.outcome = 'missed'
          personalGoal.reason = 'Выход из пати до завершения'
          delete personalGoal.invite
          delete personalGoal.candidate
          deps.record(personalGoal, whom, 'Выход из пати до завершения', undefined, t)
          logEvent(s, whom, 'contract_failed', personalGoal, {
            cohort: 'party',
            scope: 'party',
            reason: 'party_left',
            groupCommitmentId: gc.id,
          })
        }
        logEvent(s, whom, 'contract_left', personalGoal, {
          cohort: 'party',
          scope: 'party',
          groupCommitmentId: gc.id,
        })
      }
      audit(s, actorId, 'Выход участника из группового обязательства', gc.id, whom)
      evaluateGroupCommitment(s, gc.id, t)
    }
  }
}

export function tickGroupCommitments(s: Store, t = Date.now()): boolean {
  if (!s.parties.length || s.users.some((u) => u.demo)) return false
  const storePartyIds = new Set(s.parties.map((p) => p.id))
  const dueRows = stmtListDueActiveGroupCommitments.all(t) as unknown as GroupCommitmentRow[]
  let dirty = false
  for (const gc of dueRows) {
    if (!storePartyIds.has(gc.party_id)) continue
    if (evaluateGroupCommitment(s, gc.id, t)) dirty = true
  }
  return dirty
}

export function nudgeLaggingMember(
  s: Store,
  actor: Account,
  p: Party,
  gcId: string,
  targetUserId: string,
  deps: PartyDeps,
  t = Date.now(),
) {
  fail(targetUserId && targetUserId !== actor.id, 'Нельзя напомнить самому себе')
  fail(p.members.includes(actor.id) && p.members.includes(targetUserId), 'Участник не в пати', 403)
  fail(!isBlockedBetween(actor.id, targetUserId), 'Действие недоступно', 403)

  const gc = getGroupCommitmentById(gcId)
  fail(gc && gc.party_id === p.id && gc.status === 'active', 'Групповое обязательство неактивно', 404)

  const targetRow = stmtGetParticipant.get(gcId, targetUserId) as GroupParticipantRow | undefined
  fail(
    targetRow && targetRow.left_at === null && targetRow.status === 'active',
    'Участник уже отправил отчёт или завершил этап',
  )

  const targetUser = s.users.find((u) => u.id === targetUserId && !u.demo)
  fail(targetUser, 'Участник не найден', 404)

  const dayKey = dateKey(t, targetUser.zone)
  const inserted = stmtInsertNudge.run(gcId, targetUserId, actor.id, dayKey, t)
  fail(Number(inserted.changes) > 0, 'Этому участнику уже отправляли напоминание сегодня')

  const targetGoal = targetRow.commitment_id
    ? s.goals.find((g) => g.id === targetRow.commitment_id)
    : undefined
  deps.notify(
    s,
    targetUserId,
    actor.name + ' напоминает о совместном обязательстве · ' + gc.title,
    targetGoal,
    true,
    t,
    actor.id,
  )
  audit(s, actor.id, 'Напоминание участнику пати', gc.id, targetUserId)
  logEvent(s, actor.id, 'group_nudge_sent', targetGoal, {
    groupCommitmentId: gc.id,
    targetUserId,
    dayKey,
  })
}

export function listGroupCommitmentsForViewer(
  s: Store,
  u: Account,
  p: Party,
  personResolver: (uid: string) => Person,
  privacyMap: Map<string, PrivacySettings>,
  viewerRelations: { friends: Set<string>; blocked: Set<string> },
  viewerPartyIds: Set<string>,
  now = Date.now(),
  activePartnerId: string | null = null,
): GroupCommitmentView[] {
  const rows = stmtListGroupCommitmentsByParty.all(p.id) as unknown as GroupCommitmentRow[]
  const goalsById = new Map(s.goals.map((g) => [g.id, g]))
  const usersById = new Map(s.users.map((x) => [x.id, x]))

  return rows.map((gc) => {
    const participants = stmtListParticipants.all(gc.id) as unknown as GroupParticipantRow[]
    const metrics = computeGroupMetrics(participants)

    const projectedParticipants = participants.map((pr) => {
      const targetUser = usersById.get(pr.user_id)
      const g = pr.commitment_id ? goalsById.get(pr.commitment_id) : undefined
      const ctx = buildAccessContext(s, u, pr.user_id, {
        goal: g,
        privacyMap,
        viewerRelations,
        viewerPartyIds,
        activePartnerId,
      })
      const status = projectGroupParticipantStatus(pr.status, g?.hideFailure, ctx)
      const dayKey = targetUser ? dateKey(now, targetUser.zone) : dateKey(now, u.zone)
      const nudgedToday = Boolean(stmtHasNudgeOnDay.get(gc.id, pr.user_id, dayKey))

      return {
        user: personResolver(pr.user_id),
        ...(pr.commitment_id && (pr.user_id === u.id || u.admin)
          ? { commitmentId: pr.commitment_id }
          : {}),
        status,
        ...(pr.completed_at ? { completedAt: pr.completed_at } : {}),
        ...(pr.left_at ? { leftAt: pr.left_at } : {}),
        nudgedToday,
      }
    })

    return {
      id: gc.id,
      partyId: gc.party_id,
      creatorId: gc.creator_id,
      title: gc.title,
      criteria: gc.criteria,
      proofType: gc.proof_type,
      category: gc.category || 'Личное',
      dueAt: gc.due_at,
      zone: gc.zone,
      successPolicy: gc.success_policy,
      successMode: gc.success_mode,
      ...(gc.min_required ? { minRequired: gc.min_required } : {}),
      status: gc.status,
      createdAt: gc.created_at,
      ...(gc.activated_at ? { activatedAt: gc.activated_at } : {}),
      ...(gc.resolved_at ? { resolvedAt: gc.resolved_at } : {}),
      ...metrics,
      participants: projectedParticipants,
    }
  })
}
