import { z } from 'zod'
import {
  DEFAULT_PRIVACY,
  day,
  isOpen,
  type FriendsState,
  type Goal,
  type InvitationKind,
  type InviteSummary,
  type Person,
  type PrivacySettings,
} from '../shared.ts'
import { db, id, logEvent, type Account, type Store } from './db.ts'
import {
  canSendFriendRequest,
  maskedCommitmentTitle,
  shouldMaskTitle,
  type AccessContext,
} from './policy.ts'

function fail(ok: unknown, message = 'Действие недоступно', code = 400): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode: code, public: true })
}

const privacySchema = z
  .object({
    defaultVisibility: z.enum(['private', 'partner', 'friends', 'party', 'link']),
    hideFailures: z.boolean(),
    hideTitles: z.boolean(),
    showInLeaderboards: z.boolean(),
    allowFriendRequests: z.boolean(),
  })
  .strict()

const goalPrivacySchema = z
  .object({
    visibility: z.enum(['private', 'partner', 'friends', 'party', 'link']).optional(),
    hideFailure: z.boolean().optional(),
    hideTitle: z.boolean().optional(),
  })
  .strict()

const inviteCreateSchema = z
  .object({
    kind: z.enum(['friend', 'party', 'partner', 'group_commitment', 'challenge', 'verify']),
    targetId: z.string().trim().min(1).max(64).optional(),
    maxUses: z.number().int().min(1).max(8).optional(),
    ttlHours: z.number().int().min(1).max(168).optional(),
  })
  .strict()

interface PrivacyRow {
  user_id: string
  default_visibility: PrivacySettings['defaultVisibility']
  hide_failures: number
  hide_titles: number
  show_in_leaderboards: number
  allow_friend_requests: number
}

interface FriendshipRow {
  id: string
  user_a: string
  user_b: string
  requested_by: string
  status: 'pending' | 'accepted' | 'blocked'
  blocked_by: string | null
  created_at: number
  updated_at: number
}

export interface InvitationRow {
  id: string
  code: string
  inviter_id: string
  kind: InvitationKind
  target_id: string | null
  max_uses: number
  uses_count: number
  expires_at: number
  revoked_at: number | null
  created_at: number
}

const stmtGetPrivacy = db.prepare('SELECT * FROM user_privacy_settings WHERE user_id=?')
const stmtUpsertPrivacy = db.prepare(`
  INSERT OR REPLACE INTO user_privacy_settings(user_id, default_visibility, hide_failures, hide_titles, show_in_leaderboards, allow_friend_requests, updated_at)
  VALUES(?, ?, ?, ?, ?, ?, ?)
`)

const stmtGetFriendship = db.prepare('SELECT * FROM friendships WHERE user_a=? AND user_b=?')
const stmtListFriendships = db.prepare('SELECT * FROM friendships WHERE user_a=? OR user_b=?')
const stmtCountFriends = db.prepare(
  "SELECT COUNT(*) AS n FROM friendships WHERE status='accepted' AND (user_a=? OR user_b=?)",
)
const stmtCountOutgoing = db.prepare(
  "SELECT COUNT(*) AS n FROM friendships WHERE status='pending' AND requested_by=?",
)
const stmtUpsertFriendship = db.prepare(`
  INSERT OR REPLACE INTO friendships(id, user_a, user_b, requested_by, status, blocked_by, created_at, updated_at)
  VALUES(?, ?, ?, ?, ?, ?, ?, ?)
`)
const stmtDeleteFriendship = db.prepare('DELETE FROM friendships WHERE user_a=? AND user_b=?')

const stmtGetInviteByCode = db.prepare('SELECT * FROM invitations WHERE code=?')
const stmtGetInviteById = db.prepare('SELECT * FROM invitations WHERE id=?')
const stmtCountInvitesSince = db.prepare(
  'SELECT COUNT(*) AS n FROM invitations WHERE inviter_id=? AND created_at>=?',
)
const stmtCountActiveByKind = db.prepare(
  'SELECT COUNT(*) AS n FROM invitations WHERE inviter_id=? AND kind=? AND revoked_at IS NULL AND expires_at>? AND uses_count<max_uses',
)
const stmtListInvitesByInviter = db.prepare(
  'SELECT * FROM invitations WHERE inviter_id=? AND revoked_at IS NULL AND expires_at>? AND uses_count<max_uses ORDER BY created_at DESC LIMIT 30',
)
const stmtInsertInvite = db.prepare(`
  INSERT INTO invitations(id, code, inviter_id, kind, target_id, max_uses, uses_count, expires_at, revoked_at, created_at)
  VALUES(?, ?, ?, ?, ?, ?, 0, ?, NULL, ?)
`)
const stmtRevokeInvite = db.prepare('UPDATE invitations SET revoked_at=? WHERE id=? AND inviter_id=?')
const stmtRedeemInviteCount = db.prepare(`
  UPDATE invitations SET uses_count = uses_count + 1
  WHERE id=? AND revoked_at IS NULL AND expires_at>? AND uses_count<max_uses
`)
const stmtHasRedemption = db.prepare(
  'SELECT 1 FROM invitation_redemptions WHERE invitation_id=? AND user_id=?',
)
const stmtInsertRedemption = db.prepare(
  'INSERT INTO invitation_redemptions(id, invitation_id, user_id, redeemed_at) VALUES(?, ?, ?, ?)',
)
const stmtRevokePendingDirectBetween = db.prepare(`
  UPDATE invitations SET revoked_at=?
  WHERE revoked_at IS NULL AND kind IN ('friend', 'partner')
    AND ((inviter_id=? AND target_id=?) OR (inviter_id=? AND target_id=?))
`)
const stmtActivePartnerBetween = db.prepare(
  "SELECT 1 FROM accountability_partnerships WHERE user_a=? AND user_b=? AND status='active'",
)
const stmtHasActivePartner = db.prepare(
  "SELECT 1 FROM accountability_partnerships WHERE (user_a=? OR user_b=?) AND status='active' LIMIT 1",
)
const stmtGetGroupCommitmentSummary = db.prepare(
  'SELECT id, party_id, title, criteria, status FROM group_commitments WHERE id=?',
)
const stmtGetChallengeSummary = db.prepare(
  'SELECT id, party_id, creator_id, title, description, status FROM challenges WHERE id=?',
)
const stmtIsChallengeParticipant = db.prepare(
  'SELECT 1 FROM challenge_participants WHERE challenge_id=? AND user_id=?',
)

export function canonicalPair(a: string, b: string): [string, string] {
  return a < b ? [a, b] : [b, a]
}

export function getPrivacySettings(uid: string): PrivacySettings {
  const row = stmtGetPrivacy.get(uid) as PrivacyRow | undefined
  if (!row) return { ...DEFAULT_PRIVACY }
  return {
    defaultVisibility: row.default_visibility,
    hideFailures: row.hide_failures === 1,
    hideTitles: row.hide_titles === 1,
    showInLeaderboards: row.show_in_leaderboards === 1,
    allowFriendRequests: row.allow_friend_requests === 1,
  }
}

export function getPrivacyMap(uids: string[]): Map<string, PrivacySettings> {
  const out = new Map<string, PrivacySettings>()
  for (const uid of uids) {
    if (!out.has(uid)) out.set(uid, getPrivacySettings(uid))
  }
  return out
}

export function updatePrivacySettings(
  s: Store,
  uid: string,
  raw: unknown,
  now = Date.now(),
): PrivacySettings {
  const parsed = privacySchema.parse(raw)
  stmtUpsertPrivacy.run(
    uid,
    parsed.defaultVisibility,
    parsed.hideFailures ? 1 : 0,
    parsed.hideTitles ? 1 : 0,
    parsed.showInLeaderboards ? 1 : 0,
    parsed.allowFriendRequests ? 1 : 0,
    now,
  )
  logEvent(s, uid, 'privacy_changed', undefined, {
    scope: 'profile',
    defaultVisibility: parsed.defaultVisibility,
    hideFailures: parsed.hideFailures,
    hideTitles: parsed.hideTitles,
    showInLeaderboards: parsed.showInLeaderboards,
  })
  return parsed
}

export function parseGoalPrivacyPatch(raw: unknown) {
  return goalPrivacySchema.parse(raw)
}

export function getFriendship(a: string, b: string): FriendshipRow | undefined {
  if (!a || !b || a === b) return undefined
  const [ua, ub] = canonicalPair(a, b)
  return stmtGetFriendship.get(ua, ub) as FriendshipRow | undefined
}

export function isBlockedBetween(a: string, b: string): boolean {
  return getFriendship(a, b)?.status === 'blocked'
}

export function areFriends(a: string, b: string): boolean {
  return getFriendship(a, b)?.status === 'accepted'
}

export function isActivePartnershipBetween(a: string, b: string): boolean {
  if (!a || !b || a === b) return false
  const [ua, ub] = canonicalPair(a, b)
  return Boolean(stmtActivePartnerBetween.get(ua, ub))
}

export function getRelationshipSets(viewerId: string) {
  const friends = new Set<string>()
  const blocked = new Set<string>()
  const rows = stmtListFriendships.all(viewerId, viewerId) as unknown as FriendshipRow[]
  for (const row of rows) {
    const other = row.user_a === viewerId ? row.user_b : row.user_a
    if (row.status === 'accepted') friends.add(other)
    else if (row.status === 'blocked') blocked.add(other)
  }
  return { friends, blocked }
}

export function buildAccessContext(
  s: Store,
  viewer: Pick<Account, 'id' | 'admin'> | null,
  ownerId: string,
  opts?: {
    goal?: Goal
    hasValidLink?: boolean
    privacyMap?: Map<string, PrivacySettings>
    viewerRelations?: { friends: Set<string>; blocked: Set<string> }
    viewerPartyIds?: Set<string>
    activePartnerId?: string | null
  },
): AccessContext {
  const viewerId = viewer?.id ?? null
  const ownerPrivacy = opts?.privacyMap?.get(ownerId) ?? getPrivacySettings(ownerId)
  if (!viewerId || viewerId === ownerId) {
    return {
      viewerId,
      viewerIsAdmin: Boolean(viewer?.admin),
      ownerId,
      ownerPrivacy,
      isBlocked: false,
      isPartner: false,
      isFriend: false,
      sharesParty: false,
      hasValidLink: Boolean(opts?.hasValidLink),
    }
  }

  const isBlocked = opts?.viewerRelations
    ? opts.viewerRelations.blocked.has(ownerId)
    : isBlockedBetween(viewerId, ownerId)
  const isFriend = opts?.viewerRelations
    ? opts.viewerRelations.friends.has(ownerId)
    : areFriends(viewerId, ownerId)

  let sharesParty = false
  if (opts?.viewerPartyIds && opts.goal?.group) {
    sharesParty = opts.viewerPartyIds.has(opts.goal.group)
  } else {
    sharesParty = s.parties.some((p) => p.members.includes(viewerId) && p.members.includes(ownerId))
  }

  const hasActivePartnership =
    opts?.activePartnerId !== undefined
      ? opts.activePartnerId === ownerId
      : isActivePartnershipBetween(viewerId, ownerId)
  const isPartner =
    !isBlocked &&
    (hasActivePartnership || Boolean(opts?.goal && opts.goal.friend === viewerId && isOpen(opts.goal)))

  return {
    viewerId,
    viewerIsAdmin: Boolean(viewer?.admin),
    ownerId,
    ownerPrivacy,
    isBlocked,
    isPartner,
    isFriend,
    sharesParty,
    hasValidLink: Boolean(opts?.hasValidLink),
  }
}

export function listFriends(s: Store, uid: string): FriendsState {
  const usersById = new Map(s.users.map((u) => [u.id, u]))
  const toPerson = (otherId: string): Person => {
    const u = usersById.get(otherId)
    return { id: otherId, name: u?.name || 'Участник удалён', avatar: u?.avatar }
  }
  const accepted: FriendsState['accepted'] = []
  const incoming: FriendsState['incoming'] = []
  const outgoing: FriendsState['outgoing'] = []
  const blocked: FriendsState['blocked'] = []

  const rows = stmtListFriendships.all(uid, uid) as unknown as FriendshipRow[]
  for (const row of rows) {
    const otherId = row.user_a === uid ? row.user_b : row.user_a
    const p = toPerson(otherId)
    if (row.status === 'accepted') accepted.push({ ...p, since: row.updated_at })
    else if (row.status === 'blocked') {
      if (row.blocked_by === uid) blocked.push(p)
    } else if (row.requested_by === uid) {
      outgoing.push({ ...p, since: row.created_at })
    } else {
      incoming.push({ ...p, since: row.created_at })
    }
  }

  return { accepted, incoming, outgoing, blocked }
}

export function requestFriend(s: Store, actorId: string, targetUserId: string, now = Date.now()) {
  fail(targetUserId && targetUserId !== actorId, 'Нельзя добавить себя в друзья')
  const actor = s.users.find((u) => u.id === actorId)
  const target = s.users.find((u) => u.id === targetUserId && !u.demo)
  fail(actor && !actor.demo && !actor.blocked, 'Действие недоступно', 403)
  fail(target, 'Пользователь не найден', 404)

  const existing = getFriendship(actorId, targetUserId)
  const targetPrivacy = getPrivacySettings(targetUserId)
  const ctx: AccessContext = {
    viewerId: actorId,
    ownerId: targetUserId,
    ownerPrivacy: targetPrivacy,
    isBlocked: existing?.status === 'blocked',
    isPartner: false,
    isFriend: existing?.status === 'accepted',
    sharesParty: false,
    hasValidLink: false,
  }
  fail(canSendFriendRequest(ctx), 'Невозможно отправить запрос этому пользователю', 403)

  if (existing?.status === 'accepted') return { status: 'accepted' as const }
  if (existing?.status === 'pending') {
    if (existing.requested_by === actorId) return { status: 'pending' as const }
    const countA = Number((stmtCountFriends.get(actorId, actorId) as { n: number }).n)
    const countB = Number((stmtCountFriends.get(targetUserId, targetUserId) as { n: number }).n)
    fail(countA < 100 && countB < 100, 'Достигнут лимит друзей (100)')
    stmtUpsertFriendship.run(
      existing.id,
      existing.user_a,
      existing.user_b,
      existing.requested_by,
      'accepted',
      null,
      existing.created_at,
      now,
    )
    logEvent(s, actorId, 'friend_added', undefined, { peerId: targetUserId, via: 'reciprocal' })
    logEvent(s, targetUserId, 'friend_added', undefined, { peerId: actorId, via: 'reciprocal' })
    return { status: 'accepted' as const, autoAccepted: true, targetName: target.name }
  }

  const outCount = Number((stmtCountOutgoing.get(actorId) as { n: number }).n)
  fail(outCount < 20, 'Слишком много исходящих заявок в друзья')
  const countA = Number((stmtCountFriends.get(actorId, actorId) as { n: number }).n)
  fail(countA < 100, 'Достигнут лимит друзей (100)')
  const [ua, ub] = canonicalPair(actorId, targetUserId)
  stmtUpsertFriendship.run(id(), ua, ub, actorId, 'pending', null, now, now)
  logEvent(s, actorId, 'friend_requested', undefined, { peerId: targetUserId })
  return { status: 'pending' as const, targetName: target.name }
}

export function respondFriend(
  s: Store,
  actorId: string,
  otherUserId: string,
  decision: 'accept' | 'decline',
  now = Date.now(),
) {
  const row = getFriendship(actorId, otherUserId)
  fail(row && row.status === 'pending' && row.requested_by === otherUserId, 'Заявка не найдена', 404)
  if (decision === 'decline') {
    stmtDeleteFriendship.run(row.user_a, row.user_b)
    logEvent(s, actorId, 'friend_declined', undefined, { peerId: otherUserId })
    return { status: 'declined' as const }
  }
  const countA = Number((stmtCountFriends.get(actorId, actorId) as { n: number }).n)
  const countB = Number((stmtCountFriends.get(otherUserId, otherUserId) as { n: number }).n)
  fail(countA < 100 && countB < 100, 'Достигнут лимит друзей (100)')
  stmtUpsertFriendship.run(
    row.id,
    row.user_a,
    row.user_b,
    row.requested_by,
    'accepted',
    null,
    row.created_at,
    now,
  )
  logEvent(s, actorId, 'friend_added', undefined, { peerId: otherUserId, via: 'request' })
  logEvent(s, otherUserId, 'friend_added', undefined, { peerId: actorId, via: 'request' })
  return { status: 'accepted' as const }
}

export function removeFriend(s: Store, actorId: string, otherUserId: string) {
  const row = getFriendship(actorId, otherUserId)
  fail(row && row.status === 'accepted', 'Дружба не найдена', 404)
  stmtDeleteFriendship.run(row.user_a, row.user_b)
  logEvent(s, actorId, 'friend_removed', undefined, { peerId: otherUserId })
}

export function blockUser(s: Store, actorId: string, targetUserId: string, now = Date.now()) {
  fail(targetUserId && targetUserId !== actorId, 'Нельзя заблокировать себя')
  const target = s.users.find((u) => u.id === targetUserId && !u.demo)
  fail(target, 'Пользователь не найден', 404)
  const existing = getFriendship(actorId, targetUserId)
  const [ua, ub] = canonicalPair(actorId, targetUserId)
  stmtUpsertFriendship.run(
    existing?.id || id(),
    ua,
    ub,
    actorId,
    'blocked',
    actorId,
    existing?.created_at || now,
    now,
  )
  stmtRevokePendingDirectBetween.run(now, actorId, targetUserId, targetUserId, actorId)

  const goalsNeedingFallback: Goal[] = []
  for (const g of s.goals) {
    if (
      (g.owner === actorId && g.candidate === targetUserId) ||
      (g.owner === targetUserId && g.candidate === actorId)
    ) {
      delete g.candidate
    }
    if (
      isOpen(g) &&
      ((g.owner === actorId && g.friend === targetUserId) ||
        (g.owner === targetUserId && g.friend === actorId))
    ) {
      goalsNeedingFallback.push(g)
    }
  }
  const affectedIds = new Set(
    s.goals.filter((g) => g.owner === actorId || g.owner === targetUserId).map((g) => g.id),
  )
  for (const p of s.parties) {
    for (const gid of affectedIds) {
      if (p.likes[gid]) {
        p.likes[gid] = p.likes[gid].filter((uid) => uid !== actorId && uid !== targetUserId)
      }
    }
  }
  for (const u of [s.users.find((a) => a.id === actorId), target]) {
    if (!u) continue
    u.alerts = u.alerts.filter((a) => a.actor !== (u.id === actorId ? targetUserId : actorId))
  }
  logEvent(s, actorId, 'user_blocked', undefined, { targetId: targetUserId })
  return goalsNeedingFallback
}

export function unblockUser(s: Store, actorId: string, targetUserId: string) {
  const row = getFriendship(actorId, targetUserId)
  fail(row && row.status === 'blocked', 'Блокировка не найдена', 404)
  fail(row.blocked_by === actorId, 'Снять блокировку может только тот, кто её установил', 403)
  stmtDeleteFriendship.run(row.user_a, row.user_b)
  logEvent(s, actorId, 'user_unblocked', undefined, { targetId: targetUserId })
}

function toSummary(row: InvitationRow, baseUrl?: string, botName?: string): InviteSummary {
  const webUrl = baseUrl ? baseUrl.replace(/\/$/, '') + '/?join=' + row.code : '/?join=' + row.code
  const deepLink = botName
    ? 'https://t.me/' + botName.replace(/^@/, '') + '?startapp=inv_' + row.code
    : undefined
  return {
    id: row.id,
    code: row.code,
    kind: row.kind,
    targetId: row.target_id || undefined,
    maxUses: row.max_uses,
    usesCount: row.uses_count,
    expiresAt: row.expires_at,
    webUrl,
    deepLink,
  }
}

export function createInvitation(
  s: Store,
  actorId: string,
  raw: unknown,
  opts?: { baseUrl?: string; botName?: string; now?: number },
): InviteSummary {
  const now = opts?.now ?? Date.now()
  const actor = s.users.find((u) => u.id === actorId)
  fail(actor && !actor.demo, 'Для приглашений нужен личный аккаунт', 403)
  fail(!actor.blocked, 'Создание и приглашения приостановлены', 403)
  fail(s.flags.invites, 'Приглашения приостановлены')

  const parsed = inviteCreateSchema.parse(raw)
  const dayCount = Number((stmtCountInvitesSince.get(actorId, now - day) as { n: number }).n)
  fail(dayCount < 10, 'Дневной лимит приглашений исчерпан')
  const activeKindCount = Number(
    (stmtCountActiveByKind.get(actorId, parsed.kind, now) as { n: number }).n,
  )
  fail(activeKindCount < 5, 'Слишком много активных приглашений этого типа')

  let targetId = parsed.targetId || null
  if (parsed.kind === 'party') {
    const p = s.parties.find((x) => (targetId ? x.id === targetId : x.members.includes(actorId)))
    fail(p && p.owner === actorId, 'Только владелец пати может создать приглашение', 403)
    targetId = p.id
  } else if (parsed.kind === 'verify') {
    const g = s.goals.find((x) => x.id === targetId && x.owner === actorId && !x.autoWords && isOpen(x))
    fail(g, 'Обязательство не найдено', 404)
    targetId = g.id
  } else if (parsed.kind === 'partner') {
    fail(!stmtHasActivePartner.get(actorId, actorId), 'У вас уже есть активный партнёр ответственности')
  } else if (parsed.kind === 'group_commitment') {
    const gc = targetId
      ? (stmtGetGroupCommitmentSummary.get(targetId) as
          { id: string; party_id: string; status: string } | undefined)
      : undefined
    const p = gc ? s.parties.find((x) => x.id === gc.party_id && x.members.includes(actorId)) : undefined
    fail(gc && p && ['draft', 'active'].includes(gc.status), 'Групповое обязательство не найдено', 404)
    targetId = gc.id
  } else if (parsed.kind === 'challenge') {
    const c = targetId
      ? (stmtGetChallengeSummary.get(targetId) as
          { id: string; party_id: string | null; creator_id: string; status: string } | undefined)
      : undefined
    const isParticipant = Boolean(c && stmtIsChallengeParticipant.get(c.id, actorId))
    const allowedParty =
      !c?.party_id || s.parties.some((p) => p.id === c.party_id && p.members.includes(actorId))
    fail(
      c &&
        c.status === 'active' &&
        !isBlockedBetween(actorId, c.creator_id) &&
        (c.creator_id === actorId || isParticipant) &&
        allowedParty,
      'Челлендж не найден',
      404,
    )
    targetId = c.id
  }

  const maxUses =
    parsed.kind === 'verify' || parsed.kind === 'partner'
      ? 1
      : parsed.kind === 'group_commitment' || parsed.kind === 'challenge'
        ? Math.min(parsed.maxUses ?? 8, 8)
        : (parsed.maxUses ?? (parsed.kind === 'friend' ? 1 : 8))
  const ttlHours = parsed.ttlHours ?? (parsed.kind === 'verify' ? 24 : 168)
  const inv: InvitationRow = {
    id: id(),
    code: id(),
    inviter_id: actorId,
    kind: parsed.kind,
    target_id: targetId,
    max_uses: maxUses,
    uses_count: 0,
    expires_at: now + ttlHours * 3600000,
    revoked_at: null,
    created_at: now,
  }
  stmtInsertInvite.run(
    inv.id,
    inv.code,
    inv.inviter_id,
    inv.kind,
    inv.target_id,
    inv.max_uses,
    inv.expires_at,
    inv.created_at,
  )
  logEvent(s, actorId, 'invite_created', undefined, {
    invitationId: inv.id,
    kind: inv.kind,
    targetId: inv.target_id,
    maxUses: inv.max_uses,
  })
  return toSummary(inv, opts?.baseUrl, opts?.botName)
}

export function listInvitations(
  uid: string,
  baseUrl?: string,
  botName?: string,
  now = Date.now(),
): InviteSummary[] {
  const rows = stmtListInvitesByInviter.all(uid, now) as unknown as InvitationRow[]
  return rows.map((r) => toSummary(r, baseUrl, botName))
}

export function revokeInvitation(s: Store, actorId: string, invitationId: string, now = Date.now()) {
  const row = stmtGetInviteById.get(invitationId) as InvitationRow | undefined
  fail(row && row.inviter_id === actorId, 'Приглашение не найдено', 404)
  stmtRevokeInvite.run(now, invitationId, actorId)
  logEvent(s, actorId, 'invite_revoked', undefined, { invitationId, kind: row.kind })
}

export function getInvitationByCode(code: string): InvitationRow | undefined {
  return stmtGetInviteByCode.get(code) as InvitationRow | undefined
}

export function previewInvitation(
  s: Store,
  code: string,
  viewer: Pick<Account, 'id' | 'admin'> | null,
  now = Date.now(),
) {
  const row = getInvitationByCode(code)
  if (!row || row.revoked_at || row.expires_at <= now || row.uses_count >= row.max_uses) return null
  if (viewer && isBlockedBetween(viewer.id, row.inviter_id)) return null
  const inviter = s.users.find((u) => u.id === row.inviter_id)
  if (!inviter) return null

  if (row.kind === 'party') {
    const p = s.parties.find((x) => x.id === row.target_id)
    if (!p) return null
    return {
      kind: 'group' as const,
      name: p.name,
      inviterName: inviter.name,
      code: row.code,
      targetId: p.id,
      partyId: p.id,
    }
  }
  if (row.kind === 'verify') {
    const g = s.goals.find((x) => x.id === row.target_id && isOpen(x))
    if (!g) return null
    const ctx = buildAccessContext(s, viewer, g.owner, { goal: g, hasValidLink: true })
    if (ctx.isBlocked) return null
    const masked = shouldMaskTitle(g, ctx)
    return {
      kind: 'friend' as const,
      name: inviter.name,
      inviterName: inviter.name,
      code: row.code,
      targetId: g.id,
      terms: masked
        ? maskedCommitmentTitle(g.category)
        : g.title +
          ' · ' +
          g.result +
          ' · ' +
          new Date(g.due).toLocaleString('ru', { timeZone: g.zone }) +
          ' (' +
          g.zone +
          ')',
    }
  }
  if (row.kind === 'friend') {
    return {
      kind: 'user_friend' as const,
      name: inviter.name,
      inviterName: inviter.name,
      code: row.code,
      targetId: inviter.id,
    }
  }
  if (row.kind === 'partner') {
    return {
      kind: 'partner' as const,
      name: inviter.name,
      inviterName: inviter.name,
      code: row.code,
      targetId: inviter.id,
    }
  }
  if (row.kind === 'group_commitment') {
    const gc = row.target_id
      ? (stmtGetGroupCommitmentSummary.get(row.target_id) as
          { id: string; party_id: string; title: string; criteria: string; status: string } | undefined)
      : undefined
    const p = gc ? s.parties.find((x) => x.id === gc.party_id) : undefined
    if (!gc || !p || !['draft', 'active'].includes(gc.status)) return null
    return {
      kind: 'group_commitment' as const,
      name: gc.title,
      terms: gc.criteria,
      inviterName: inviter.name,
      code: row.code,
      targetId: gc.id,
      partyId: gc.party_id,
    }
  }
  if (row.kind === 'challenge') {
    const c = row.target_id
      ? (stmtGetChallengeSummary.get(row.target_id) as
          | { id: string; party_id: string | null; title: string; description: string; status: string }
          | undefined)
      : undefined
    if (!c || c.status !== 'active') return null
    return {
      kind: 'challenge' as const,
      name: c.title,
      terms: c.description || undefined,
      inviterName: inviter.name,
      code: row.code,
      targetId: c.id,
      ...(c.party_id ? { partyId: c.party_id } : {}),
    }
  }
  return null
}

export function acceptInvitation(s: Store, actorId: string, code: string, now = Date.now()) {
  const actor = s.users.find((u) => u.id === actorId)
  fail(actor && !actor.demo, 'Для приглашений нужен личный аккаунт', 403)
  fail(!actor.blocked, 'Создание и приглашения приостановлены', 403)
  fail(s.flags.invites, 'Приглашения приостановлены')

  const row = getInvitationByCode(code)
  fail(row && !row.revoked_at, 'Приглашение недоступно', 404)
  fail(row.inviter_id !== actorId, 'Нельзя принять собственное приглашение')
  fail(!isBlockedBetween(actorId, row.inviter_id), 'Приглашение недоступно', 403)

  if (stmtHasRedemption.get(row.id, actorId)) {
    return {
      kind: row.kind,
      targetId: row.target_id || undefined,
      inviterId: row.inviter_id,
      alreadyRedeemed: true,
    }
  }

  fail(
    row.expires_at > now && row.uses_count < row.max_uses,
    'Срок приглашения истёк или лимит исчерпан',
  )
  const updated = stmtRedeemInviteCount.run(row.id, now)
  fail(Number(updated.changes) > 0, 'Срок приглашения истёк или лимит исчерпан')
  stmtInsertRedemption.run(id(), row.id, actorId, now)

  if (!actor.invitedBy) actor.invitedBy = row.inviter_id
  logEvent(s, actorId, 'invite_accepted', undefined, {
    invitationId: row.id,
    inviterId: row.inviter_id,
    kind: row.kind,
    targetId: row.target_id,
  })

  if (row.kind === 'friend') {
    const existing = getFriendship(actorId, row.inviter_id)
    if (existing?.status !== 'accepted') {
      const countA = Number((stmtCountFriends.get(actorId, actorId) as { n: number }).n)
      const countB = Number((stmtCountFriends.get(row.inviter_id, row.inviter_id) as { n: number }).n)
      fail(countA < 100 && countB < 100, 'Достигнут лимит друзей (100)')
      const [ua, ub] = canonicalPair(actorId, row.inviter_id)
      stmtUpsertFriendship.run(
        existing?.id || id(),
        ua,
        ub,
        row.inviter_id,
        'accepted',
        null,
        existing?.created_at || now,
        now,
      )
      logEvent(s, actorId, 'friend_added', undefined, { peerId: row.inviter_id, via: 'invite' })
      logEvent(s, row.inviter_id, 'friend_added', undefined, { peerId: actorId, via: 'invite' })
    }
  }

  return {
    kind: row.kind,
    targetId: row.target_id || undefined,
    inviterId: row.inviter_id,
    alreadyRedeemed: false,
  }
}
