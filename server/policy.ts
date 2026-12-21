import {
  DEFAULT_PRIVACY,
  type Goal,
  type GroupParticipantStatus,
  type Person,
  type PrivacySettings,
  type Visibility,
  type VisibleGoal,
} from '../shared.ts'

export type Relation =
  'self' | 'moderator' | 'blocked' | 'partner' | 'party' | 'friend' | 'link' | 'none'

export interface AccessContext {
  viewerId: string | null
  viewerIsAdmin?: boolean
  ownerId: string
  ownerPrivacy: PrivacySettings
  isBlocked: boolean
  isPartner: boolean
  isFriend: boolean
  sharesParty: boolean
  hasValidLink: boolean
}

export function resolveRelation(ctx: AccessContext): Relation {
  if (ctx.viewerId && ctx.viewerId === ctx.ownerId) return 'self'
  if (ctx.viewerIsAdmin) return 'moderator'
  if (ctx.isBlocked) return 'blocked'
  if (ctx.isPartner) return 'partner'
  if (ctx.sharesParty) return 'party'
  if (ctx.isFriend) return 'friend'
  if (ctx.hasValidLink) return 'link'
  return 'none'
}

export function effectiveVisibility(
  goal: Pick<Goal, 'visibility' | 'shared'>,
  ownerPrivacy: PrivacySettings,
): Visibility {
  if (goal.visibility) return goal.visibility
  if (goal.shared) return 'party'
  return ownerPrivacy.defaultVisibility
}

function isAssignedOpenReviewer(goal: Pick<Goal, 'friend' | 'status' | 'commitmentMode'>, viewerId: string | null) {
  return Boolean(
    viewerId && goal.friend === viewerId && (['active', 'paused', 'submitted'].includes(goal.status) || (goal.status==='appeal'&&goal.commitmentMode==='financial')),
  )
}

export function canViewCommitment(
  goal: Pick<Goal, 'owner' | 'friend' | 'status' | 'shared' | 'visibility' | 'hideFailure'>,
  ctx: AccessContext,
): boolean {
  const rel = resolveRelation(ctx)
  if (rel === 'self' || rel === 'moderator') return true
  if (rel === 'blocked') return false
  const hideFailure = goal.hideFailure ?? ctx.ownerPrivacy.hideFailures
  if (goal.status === 'failed' && hideFailure) return false

  const assignedReviewer = isAssignedOpenReviewer(goal, ctx.viewerId)
  const vis = effectiveVisibility(goal, ctx.ownerPrivacy)
  switch (vis) {
    case 'private':
      return assignedReviewer
    case 'partner':
      return ctx.isPartner || assignedReviewer
    case 'friends':
      return ctx.isPartner || ctx.isFriend || assignedReviewer
    case 'party':
      return ctx.isPartner || ctx.sharesParty || assignedReviewer
    case 'link':
      return ctx.isPartner || ctx.isFriend || ctx.sharesParty || ctx.hasValidLink || assignedReviewer
  }
}

export function canViewProof(
  goal: Pick<Goal, 'owner' | 'friend' | 'status' | 'commitmentMode'>,
  ctx: AccessContext,
): boolean {
  const rel = resolveRelation(ctx)
  if (rel === 'self' || rel === 'moderator') return true
  if (rel === 'blocked') return false
  if (!ctx.viewerId || goal.friend !== ctx.viewerId) return false
  if (goal.status === 'submitted' || (goal.status==='appeal'&&goal.commitmentMode==='financial')) return true
  return ctx.isPartner && ['active', 'paused', 'submitted'].includes(goal.status)
}

export function canViewProfile(ctx: AccessContext): boolean {
  const rel = resolveRelation(ctx)
  return rel !== 'blocked' && rel !== 'none'
}

export function canSendFriendRequest(ctx: AccessContext): boolean {
  if (!ctx.viewerId || ctx.viewerId === ctx.ownerId || ctx.isBlocked) return false
  return ctx.ownerPrivacy.allowFriendRequests
}

export function canInteractWithCommitment(
  goal: Pick<Goal, 'owner' | 'friend' | 'status' | 'shared' | 'visibility' | 'hideFailure'>,
  ctx: AccessContext,
): boolean {
  const rel = resolveRelation(ctx)
  if (rel === 'blocked' || rel === 'none') return false
  return canViewCommitment(goal, ctx)
}

export function canAppearInLeaderboard(ctx: AccessContext): boolean {
  const rel = resolveRelation(ctx)
  if (rel === 'self' || rel === 'moderator') return true
  if (rel === 'blocked') return false
  return ctx.ownerPrivacy.showInLeaderboards
}

export function shouldMaskTitle(
  goal: Pick<Goal, 'owner' | 'friend' | 'status' | 'hideTitle'>,
  ctx: AccessContext,
): boolean {
  const rel = resolveRelation(ctx)
  if (rel === 'self' || rel === 'moderator') return false
  if (canViewProof(goal, ctx)) return false
  return Boolean(goal.hideTitle ?? ctx.ownerPrivacy.hideTitles)
}

export function maskedCommitmentTitle(category: string): string {
  return 'Личное обязательство · ' + category
}

export function projectCommitmentForViewer(
  goal: Goal,
  ctx: AccessContext,
  personResolver: (uid: string) => Person,
): VisibleGoal | null {
  if (!canViewCommitment(goal, ctx)) return null
  const rel = resolveRelation(ctx)
  const author = personResolver(goal.owner)
  const reviewer = goal.friend ? personResolver(goal.friend) : undefined

  if (rel === 'self') {
    return {
      ...goal,
      suspicious: ctx.viewerIsAdmin ? goal.suspicious : undefined,
      author,
      reviewer,
      applicant: goal.candidate ? personResolver(goal.candidate) : undefined,
    }
  }
  if (rel === 'moderator') {
    return {
      ...goal,
      invite: undefined,
      candidate: undefined,
      applicant: undefined,
      author,
      reviewer,
    }
  }

  const allowProof = canViewProof(goal, ctx)
  const masked = shouldMaskTitle(goal, ctx)
  return {
    ...goal,
    title: masked ? maskedCommitmentTitle(goal.category) : goal.title,
    result: masked ? '' : goal.result,
    ...(masked ? { titleMasked: true } : {}),
    invite: undefined,
    candidate: undefined,
    applicant: undefined,
    suspicious: undefined,
    submissions: allowProof ? goal.submissions : [],
    appeal: allowProof ? goal.appeal : undefined,
    audit: allowProof ? goal.audit : [],
    author,
    reviewer,
  }
}

export function emptyPrivacy(): PrivacySettings {
  return { ...DEFAULT_PRIVACY }
}

export function projectGroupParticipantStatus(
  status: GroupParticipantStatus,
  goalHideFailure: boolean | undefined,
  ctx: AccessContext,
): GroupParticipantStatus | 'unmarked' {
  const rel = resolveRelation(ctx)
  if (rel === 'self' || rel === 'moderator') return status
  if (rel === 'blocked') return 'unmarked'
  if (status === 'failed' && (goalHideFailure ?? ctx.ownerPrivacy.hideFailures)) return 'unmarked'
  return status
}

/** Never grants report/commitment access; receipts have their own narrow policy. */
export function canViewPledgeReceipt(ctx: {
  ownerId: string; recipientId: string | null; viewerId: string | null
  viewerIsAdmin: boolean; viewerBlocked: boolean; blockedBetween: boolean; status: string
}): boolean {
  if (!ctx.viewerId) return false
  if (ctx.viewerId === ctx.ownerId) return true
  if (ctx.viewerIsAdmin && !ctx.viewerBlocked) return true
  return !ctx.viewerBlocked && !ctx.blockedBetween && ctx.recipientId === ctx.viewerId &&
    ['receipt_submitted','settled'].includes(ctx.status)
}
