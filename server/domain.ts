import { disconnect, notificationChat, pair } from './telegram-links.ts'
import { notificationBot } from './telegram-config.ts'
import {accessFor,billingOverview,membershipAction} from './membership.ts'
import {insights} from './insights.ts'
import {wordCount} from '../shared.ts'
import { z } from 'zod'
import {
  createPledge, getPledgeRowByGoal, projectPledgeForViewer, getPledgeSummary,
  getPledgeReviews, syncPledges, assertPledgeCancellation, assertAssignedReviewer,
  submitPledgeReceipt, confirmPledgeReceipt, pledgeMetrics,
} from './pledges.ts'
import {
  categories,
  dateKey,
  day,
  hour,
  inviteUntil,
  isOpen,
  localTime,
  nextDeadline,
  rangeDays,
  week,
  type AdminData,
  type Data,
  type Goal,
  type NotificationCategory,
  type NotificationPriority,
  type Person,
  type ReactionTargetType,
  type Submission,
  type VisibleGoal,
} from '../shared.ts'
import {
  audit,
  db,
  deleteUserFoundationData,
  fileDetails,
  id,
  logEvent,
  type Account,
  type Store,
} from './db.ts'
import {
  FEATURE_FLAGS,
  clientFeatures,
  getAdminExperiments,
  isFeatureEnabled,
  isFlagOverridable,
  listAdminExperimentExclusions,
  setExperimentExclusion,
  setFeatureFlag,
  setUserFeatureOverride,
  type FeatureFlagKey,
} from './flags.ts'
import {
  canViewCommitment,
  maskedCommitmentTitle,
  projectCommitmentForViewer,
  shouldMaskTitle,
} from './policy.ts'
import {
  acceptInvitation,
  blockUser,
  buildAccessContext,
  createInvitation,
  getInvitationByCode,
  getPrivacyMap,
  getPrivacySettings,
  getRelationshipSets,
  isActivePartnershipBetween,
  isBlockedBetween,
  areFriends,
  listFriends,
  listInvitations,
  parseGoalPrivacyPatch,
  previewInvitation,
  removeFriend,
  requestFriend,
  respondFriend,
  revokeInvitation,
  unblockUser,
  updatePrivacySettings,
} from './social.ts'
import {
  acceptPartnerInvite,
  checkPartnerConflictOfInterest,
  countActivePartnerships,
  endPartner,
  endPartnershipOnBlock,
  getActivePartnerId,
  getPartnershipState,
  requestPartner,
  respondPartner,
} from './partner.ts'
import {
  activateGroupCommitment,
  closePartyV2,
  createGroupCommitment,
  createPartyV2,
  getGroupCommitmentById,
  getPartyLimits,
  handleMemberExitFromParty,
  joinPartyV2,
  listGroupCommitmentsForViewer,
  nudgeLaggingMember,
  syncGroupParticipantFromGoal,
  tickGroupCommitments,
  transferPartyOwnerV2,
} from './party.ts'
import {
  checkinChallenge,
  createChallenge,
  freezeChallengeDay,
  getChallengeById,
  joinChallenge,
  listChallengesForViewer,
  tickChallenges,
} from './challenges.ts'
import {
  countOpenContentReports,
  getReactionMapForTargets,
  getReportedTargetKeys,
  reportContent,
  toggleReaction,
} from './reactions.ts'
import {
  ackStreakMilestone,
  getStreakSummary,
  recordStreakActivity,
  useWeeklyStreakFreeze,
} from './streaks.ts'
import { dispatchNotification, getNotificationPrefs, updateNotificationPrefs } from './notifications.ts'
import {
  getLatestWeeklyReportView,
  getWeeklyReportOpenStats,
  markWeeklyReportOpened,
  tickWeeklyReports,
} from './weekly-report.ts'
import {
  getHiddenTargetKeys,
  hideContent,
  listAdminHiddenContent,
  listAdminReports,
  restoreContent,
  reviewContentReport,
} from './moderation.ts'
export function check(ok: unknown, message = 'Действие недоступно', code = 400): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode: code, public: true })
}
export const str = (max: number, min = 1) => z.string().trim().min(min).max(max)
export const zone = z
  .string()
  .max(80)
  .refine((v) => {
    try {
      Intl.DateTimeFormat('ru', { timeZone: v })
      return true
    } catch {
      return false
    }
  })
const token = str(40),
  mode = z.enum(['free', 'social'])
const terms = z
  .object({
    title: str(100),
    result: str(600, 3),
    proof: z.enum(['text', 'link', 'photo', 'pdf']),
    mode,
    category: z.enum(categories),
    shared: z.boolean(),
    repeat: z
      .object({
        days: z
          .array(z.number().int().min(1).max(7))
          .min(1)
          .max(7)
          .refine((days) => new Set(days).size === days.length)
          .transform((days) => days.sort((a, b) => a - b)),
        time: z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/),
      })
      .strict()
      .optional(),
    due: z.number().int(),
    zone,
    visibility: z.enum(['private', 'partner', 'friends', 'party', 'link']).optional(),
    hideFailure: z.boolean().optional(),
    hideTitle: z.boolean().optional(),
  })
  .strict()
const report = z.object({
  text: str(4000, 0),
  links: z.array(z.url({ protocol: /^https$/ }).max(1500)).max(3),
  files: z.array(token).max(3),
})
const stmtDeleteFile = db.prepare('DELETE FROM files WHERE id=?')
const stmtCheckDigest = db.prepare(
  'SELECT 1 FROM files WHERE space=? AND used=1 AND digest=(SELECT digest FROM files WHERE id=?)',
)
const stmtMarkFileUsed = db.prepare('UPDATE files SET used=1 WHERE id=?')
const stmtAllEvents = db.prepare('SELECT uid, at, name FROM events')
const deleteByUidStmts = ['files', 'sessions', 'events', 'receipts'].map((table) =>
  db.prepare('DELETE FROM ' + table + ' WHERE uid=?'),
)
export function notify(
  s: Store,
  uid: string,
  body: string,
  g?: Goal,
  reminder = false,
  at = Date.now(),
  actor?: string,
  groupKey?: string,
  category?: NotificationCategory,
  priority?: NotificationPriority,
) {
  dispatchNotification(s, {
    uid,
    body,
    goal: g,
    reminder,
    at,
    actor,
    groupKey,
    category,
    priority,
  })
}
const systemNotify: typeof notify = (s, uid, body, g, reminder, at, actor) =>
  notify(s, uid, body, g, reminder, at, actor, undefined, 'system', 'critical')
function cohortProps(g: Goal) {
  const cohort =
    g.groupCommitmentId || g.scope === 'party' ? 'party' : g.mode === 'social' ? 'friend' : 'solo'
  const scope = g.scope ?? (g.groupCommitmentId ? 'party' : 'solo')
  const verificationMethod =
    g.verificationMethod ??
    (g.verified === 'self'
      ? 'self'
      : g.verified === 'moderator'
        ? 'admin'
        : g.mode === 'social'
          ? 'friend'
          : 'admin')
  return {
    cohort,
    scope,
    verificationMethod,
    ...(g.groupCommitmentId ? { groupCommitmentId: g.groupCommitmentId } : {}),
  }
}
export function record(g: Goal, by: string, what: string, reason?: string, at = Date.now()) {
  g.version++
  g.changed = at
  g.audit.unshift({ by, what, reason, at })
}
export function fallback(s: Store, g: Goal, why: string, t = Date.now()) {
  if(g.commitmentMode==='financial'){
    g.status='void'
    delete g.friend
    delete g.invite
    delete g.candidate
    record(g,'system','Проверка прекращена без перевода',why,t)
    systemNotify(s,g.owner,'Проверка прекращена без перевода',g,false,t)
    return
  }
  g.fallback = why
  delete g.friend
  delete g.invite
  delete g.candidate
  delete g.assignedAt
  g.mode='social'
  g.verificationMethod='friend'
  record(g, 'system', 'Нужен другой проверяющий', why, t)
  systemNotify(s, g.owner, 'Выберите друга для проверки', g, false, t)
  logEvent(s, g.owner, 'partner_fallback', g)
}
export function reviewDeadline(g: Goal) {
  return Math.max(g.submissions[0].at, g.assignedAt ?? 0) + day
}
function checkFriend(s: Store, owner: string, reviewer: string) {
  check(reviewer!==owner && areFriends(owner,reviewer) && !isBlockedBetween(owner,reviewer) &&
    s.users.some(a=>a.id===reviewer && !a.demo && !a.blocked), 'Выберите друга для проверки',403)
}
export function quiet(u: Account, t: number) {
  if (u.quiet === u.endQuiet) return false
  const h = localTime(t, u.zone)
  return u.quiet < u.endQuiet ? h >= u.quiet && h < u.endQuiet : h >= u.quiet || h < u.endQuiet
}
// Only the latest occurrence owns nextDue. Moving it and inserting the next goal
// happen inside the same store transaction. Earlier reports remain independent.
function rollSchedules(s: Store, t: number) {
  const created: Goal[] = []
  const usersById = new Map(s.users.map((u) => [u.id, u]))
  for (const first of s.goals) {
    if (!first.nextDue || !first.repeat || !first.seriesId || t <= first.original) continue
    const owner = usersById.get(first.owner)
    if (owner?.blocked) continue
    let current = first
    const {
      owner: ownerId,
      title,
      result,
      proof,
      category,
      zone,
      shared,
      group,
      repeat,
      seriesId,
      visibility,
      hideFailure,
      hideTitle,
    } = first
    while (current.nextDue && t > current.original) {
      const due = current.nextDue
      const start = current.original + 1
      const createdAt = due >= t ? Math.max(start, t) : start
      delete current.nextDue
      const g: Goal = {
        id: id(),
        owner: ownerId,
        title,
        result,
        proof,
        mode:'social',
        verificationMethod:'friend',
        category,
        zone,
        shared,
        group,
        repeat,
        seriesId,
        ...(visibility ? { visibility } : {}),
        ...(hideFailure !== undefined ? { hideFailure } : {}),
        ...(hideTitle !== undefined ? { hideTitle } : {}),
        due,
        original: due,
        created: createdAt,
        changed: createdAt,
        policy: first.policy,
        status: 'active',
        version: 0,
        submissions: [],
        audit: [],
        nextDue: nextDeadline(repeat, zone, due + 1),
      }
      if (s.flags.invites && !owner?.blocked) g.invite = id()
      record(g, 'system', 'Новый повтор', undefined, createdAt)
      created.push(g)
      current = g
    }
  }
  if (created.length) s.goals.unshift(...created.reverse())
  return created.length > 0
}
export function tick(s: Store, t: number) {
  let dirty = rollSchedules(s, t)
  if(s.telegramCodes?.some(c=>c.expires<=t)){
    s.telegramCodes=s.telegramCodes.filter(c=>c.expires>t)
    dirty=true
  }
  const reminderGoals = new Map<string, Goal[]>()
  for (const g of s.goals) {
    if (!isOpen(g)) {
      if (!g.purged && t > Math.max(g.changed, (g.failedAt || 0) + 2 * day) + 30 * day) {
        for (const r of [...g.submissions, ...(g.appeal ? [g.appeal] : [])]) {
          for (const f of r.files) stmtDeleteFile.run(f.id)
          r.files = []
          r.text = ''
          r.links = []
        }
        g.purged = true
        dirty = true
      }
      continue
    }
    if (g.status === 'paused' && g.pause! + day <= t) {
      g.status = 'active'
      record(g, 'system', 'Пауза завершена', undefined, g.pause! + day)
      dirty = true
    }
    if (g.status === 'active' && g.due < t) {
      g.status = 'failed'
      g.failedAt = t
      g.outcome = 'missed'
      g.reason = 'Пропущен срок'
      delete g.invite
      delete g.candidate
      record(g, 'system', g.reason, undefined, t)
      logEvent(s, g.owner, 'contract_failed', g, { ...cohortProps(g), reason: 'missed_deadline' })
      notify(s, g.owner, g.reason + ' · ' + g.title, g)
      syncGroupParticipantFromGoal(s, g, t)
      dirty = true
    }
    if (g.invite && t >= inviteUntil(g)) {
      fallback(s, g, 'Время приглашения истекло', t)
      dirty = true
    }
    if (g.status === 'submitted' && g.friend && reviewDeadline(g) <= t) {
      fallback(s, g, 'Друг не ответил за 24 часа', t)
      dirty = true
    }
    if (g.status === 'active') {
      let list = reminderGoals.get(g.owner)
      if (!list) reminderGoals.set(g.owner, (list = []))
      list.push(g)
    } else if (g.status === 'submitted' && g.friend) {
      let list = reminderGoals.get(g.friend)
      if (!list) reminderGoals.set(g.friend, (list = []))
      list.push(g)
    }
  }
  if (s.flags.reminders && reminderGoals.size) {
    for (const u of s.users) {
      const candidates = reminderGoals.get(u.id)
      if (!candidates || !u.reminders || quiet(u, t)) continue
      const today = dateKey(t, u.zone)
      const count = u.alerts.filter(
        (a) => a.body.startsWith('Напоминание') && dateKey(a.at, u.zone) === today,
      ).length
      let left = 3 - count
      if (left <= 0) continue
      const whenOf = (g: Goal) => (g.friend === u.id ? reviewDeadline(g) : g.due)
      candidates.sort((a, b) => whenOf(a) - whenOf(b))
      for (const g of candidates) {
        if (left <= 0) break
        const review = g.friend === u.id,
          when = whenOf(g)
        const triggers = review
          ? [12 * hour]
          : g.original - g.created <= 2 * hour
            ? [hour / 4]
            : [2 * hour, day]
        const key = triggers.find((x) => when - x > g.created && when - x <= t && when > t)
        const k = when + '-' + key
        if (!key || g.notified?.includes(k)) continue
        ;(g.notified ??= []).push(k)
        notify(
          s,
          u.id,
          'Напоминание · ' + (review ? 'Проверьте результат друга' : g.title),
          g,
          true,
          t,
          undefined,
          undefined,
          'reminders',
          'standard',
        )
        left--
        dirty = true
        logEvent(s, u.id, 'reminder_sent', g)
      }
    }
  }
  if (s.jobs.some((j) => j.dead && j.at < t - 7 * day)) {
    s.jobs = s.jobs.filter((j) => !(j.dead && j.at < t - 7 * day))
    dirty = true
  }
  if (s.logs.length && s.logs.at(-1)!.at < t - 90 * day) {
    s.logs = s.logs.filter((l) => l.at >= t - 90 * day)
    dirty = true
  }
  if (tickGroupCommitments(s, t)) dirty = true
  if (tickChallenges(s, t)) dirty = true
  if (tickWeeklyReports(s, { notify }, t)) dirty = true
  if (syncPledges(s, t, (target, body, goal) => notify(s, target, body, goal, false, t))) dirty = true
  return dirty
}
export function canReview(g: Goal, u: Account) {
  return g.owner!==u.id && g.friend===u.id && !u.blocked && !isBlockedBetween(g.owner,u.id) &&
    (g.status==='submitted'||g.status==='appeal')
}
export function view(s: Store, u: Account, code?: string, now = Date.now()): Data {
  const usersById = new Map(s.users.map((a) => [a.id, a]))
  const person = (uid: string): Person => {
    const v = usersById.get(uid)
    return { id: uid, name: v?.name || 'Участник удалён', avatar: v?.avatar }
  }
  const p = s.parties.find((p) => p.members.includes(u.id))
  const features = clientFeatures(u.id, {
    partyId: p?.id ?? null,
    recordExposure: !u.demo,
    now,
  })
  const memberSet = p ? new Set(p.members) : null
  const activePartnerId = !u.demo ? getActivePartnerId(u.id) : null
  const relevantOwnerIds = new Set<string>([u.id])
  if (activePartnerId) relevantOwnerIds.add(activePartnerId)
  if (p) for (const mid of p.members) relevantOwnerIds.add(mid)
  const reviewCandidates = s.goals.filter(
    (g) => g.friend === u.id && (['active', 'paused', 'submitted'].includes(g.status) || g.status==='appeal'),
  )
  for (const g of reviewCandidates) relevantOwnerIds.add(g.owner)
  const privacyMap = getPrivacyMap([...relevantOwnerIds])
  const viewerRelations = getRelationshipSets(u.id)
  const viewerPartyIds = p ? new Set([p.id]) : new Set<string>()
  const partyV2On = Boolean(features.ff_party_v2)
  const reactionsOn = !u.demo && Boolean(features.ff_reactions)
  const challengesOn = !u.demo && Boolean(features.ff_challenges)
  const streaksV2On = !u.demo && Boolean(features.ff_streaks_v2)
  const weeklyReportOn = !u.demo && Boolean(features.ff_weekly_report)
  const notificationsV2On = !u.demo && Boolean(features.ff_notifications_v2)
  const reportedSet = reactionsOn ? getReportedTargetKeys(u.id) : null
  const hiddenSet = !u.demo ? getHiddenTargetKeys() : null
  const partyLimits = getPartyLimits(u.id)
  function expose(g: Goal): VisibleGoal {
    const ctx = buildAccessContext(s, u, g.owner, {
      goal: g,
      privacyMap,
      viewerRelations,
      viewerPartyIds,
      activePartnerId,
    })
    const projected = projectCommitmentForViewer(g, ctx, person) as VisibleGoal
    const pledge = !u.demo && g.commitmentMode === 'financial' ? projectPledgeForViewer(s, getPledgeRowByGoal(g.id), u) : undefined
    return pledge ? { ...projected, pledge } : projected
  }
  const { hash, alerts, tg, ...me } = u
  const team = p && {
    id: p.id,
    name: p.name,
    members: p.members.map(person),
    owner: p.owner,
    code: p.owner === u.id && p.expires > now ? p.code : undefined,
    ...(partyV2On ? { maxMembers: partyLimits.maxMembers, minMembers: partyLimits.minMembers } : {}),
    feed: s.goals
      .filter((g) => g.group === p.id && g.shared && memberSet!.has(g.owner))
      .map((g) => {
        if (reportedSet?.has('goal:' + g.id) || hiddenSet?.has('goal:' + g.id)) return null
        const ctx = buildAccessContext(s, u, g.owner, {
          goal: g,
          privacyMap,
          viewerRelations,
          viewerPartyIds,
          activePartnerId,
        })
        if (!canViewCommitment(g, ctx)) return null
        return {
          id: g.id,
          title: shouldMaskTitle(g, ctx) ? maskedCommitmentTitle(g.category) : g.title,
          author: person(g.owner),
          status: g.status,
          changed: g.changed,
          ...(g.status==='failed' && g.commitmentMode==='financial' && ['due','receipt_submitted'].includes(getPledgeRowByGoal(g.id)?.status||'') ? {pendingSettlement:true}:{}),
          count: p.likes[g.id]?.length || 0,
          liked: p.likes[g.id]?.includes(u.id) || false,
        }
      })
      .filter((item): item is NonNullable<typeof item> => item !== null)
      .sort((a, b) => b.changed - a.changed),
  }
  const groupCommitments =
    partyV2On && p
      ? listGroupCommitmentsForViewer(
          s,
          u,
          p,
          person,
          privacyMap,
          viewerRelations,
          viewerPartyIds,
          now,
          activePartnerId,
        ).filter(
          (gc) =>
            !reportedSet?.has('group_commitment:' + gc.id) &&
            !hiddenSet?.has('group_commitment:' + gc.id),
        )
      : undefined
  const streaks = streaksV2On ? getStreakSummary(u.id, u.reporting || u.zone, now) : undefined
  const challenges = challengesOn
    ? listChallengesForViewer(
        s,
        u,
        p,
        person,
        privacyMap,
        viewerRelations,
        viewerPartyIds,
        activePartnerId,
        streaks?.byChallenge ?? {},
        now,
      ).filter((c) => !reportedSet?.has('challenge:' + c.id) && !hiddenSet?.has('challenge:' + c.id))
    : undefined
  const reactionTargets: Array<{ type: ReactionTargetType; id: string }> = []
  if (reactionsOn) {
    if (team) for (const post of team.feed) reactionTargets.push({ type: 'goal', id: post.id })
    if (groupCommitments) {
      for (const gc of groupCommitments) reactionTargets.push({ type: 'group_commitment', id: gc.id })
    }
    if (challenges) for (const ch of challenges) reactionTargets.push({ type: 'challenge', id: ch.id })
  }
  const data: Data = {
    access: accessFor(s,u,now),
    me: { ...me, tg: tg ? 'connected' : undefined },
    team,
    alerts,
    mine: s.goals.filter((g) => g.owner === u.id).map(expose),
    reviews: reviewCandidates
      .map((g) => {
        const ctx = buildAccessContext(s, u, g.owner, {
          goal: g,
          privacyMap,
          viewerRelations,
          viewerPartyIds,
          activePartnerId,
        })
        return projectCommitmentForViewer(g, ctx, person)
      })
      .filter((g): g is VisibleGoal => g !== null),
    flags: s.flags,
    features,
    ...(!u.demo ? { pledgeSummary: getPledgeSummary(s,u), pledgeReviews: getPledgeReviews(s,u) } : {}),
    ...(features.ff_privacy_v2 ? { privacy: getPrivacySettings(u.id) } : {}),
    ...(features.ff_friends ? { friends: listFriends(s, u.id) } : {}),
    ...(features.ff_invitations_v2
      ? { invitations: listInvitations(u.id, process.env.PUBLIC_URL, process.env.BOT_NAME, now) }
      : {}),
    ...(groupCommitments ? { groupCommitments } : {}),
    ...(!u.demo && features.ff_accountability_partner
      ? {
          partner: getPartnershipState(s, u, person, privacyMap, viewerRelations, viewerPartyIds),
        }
      : {}),
    ...(challenges ? { challenges } : {}),
    ...(streaks ? { streaks } : {}),
    ...(reactionsOn
      ? {
          reactions: getReactionMapForTargets(reactionTargets, u.id, viewerRelations.blocked),
          reportedTargets: [...reportedSet!],
        }
      : {}),
    ...(weeklyReportOn ? { weeklyReport: getLatestWeeklyReportView(s, u, now) } : {}),
    ...(notificationsV2On ? { notificationPrefs: getNotificationPrefs(u.id) } : {}),
    now,
    telegramBot: notificationBot(),
    botName: process.env.BOT_NAME?.replace(/^@/, '') || undefined,
    googleClientId: process.env.GOOGLE_CLIENT_ID || undefined,
    pushVapidPublicKey: process.env.VAPID_PUBLIC_KEY || undefined,
    installUrl: process.env.PUBLIC_URL,
  }
  if (code) {
    const v2Pending = features.ff_invitations_v2 ? previewInvitation(s, code, u, now) : undefined
    if (v2Pending) {
      data.pending = v2Pending
    } else {
      const party = s.parties.find(
        (p) => p.code === code && p.expires > now && !isBlockedBetween(u.id, p.owner),
      )
      const goal = s.goals.find((g) => g.invite === code && inviteUntil(g) > now)
      if (party)
        data.pending = { kind: 'group', name: party.name, code, targetId: party.id, partyId: party.id }
      if (goal) {
        const ctx = buildAccessContext(s, u, goal.owner, { goal, hasValidLink: true })
        if (!ctx.isBlocked) {
          const masked = shouldMaskTitle(goal, ctx)
          data.pending = {
            kind: 'friend',
            name: person(goal.owner).name,
            code,
            targetId: goal.id,
            terms: masked
              ? maskedCommitmentTitle(goal.category)
              : goal.title +
                ' · ' +
                goal.result +
                ' · ' +
                new Date(goal.due).toLocaleString('ru', { timeZone: goal.zone }) +
                ' (' +
                goal.zone +
                ')',
          }
        }
      }
    }
  }
  if(data.access && data.access.plan!=="free") data.insights=insights(data,now)
  return data
}
function submission(
  space: string,
  uid: string,
  raw: unknown,
  t: number,
  g: Goal,
  appeal = false,
  requireProof = true,
): Submission {
  const b = report.parse(raw)
  const files = [...new Set(b.files)].map((fid) => {
    const f = fileDetails(fid, space, uid)
    check(f, 'Файл недоступен. Загрузите его снова.')
    const prev = stmtCheckDigest.get(space, fid)
    if (prev) g.suspicious = true
    stmtMarkFileUsed.run(fid)
    return f
  })
  if (requireProof) {
    const enough = {
      text: !!b.text,
      link: !!b.links.length,
      photo: files.some((f) => f.type.startsWith('image/')),
      pdf: files.some((f) => f.type === 'application/pdf'),
    }
    check(
      appeal ? b.text.length >= 3 : enough[g.proof],
      'Добавьте доказательство в согласованном формате',
    )
  }
  return { at: t, text: b.text, links: b.links, files }
}
function redeemV2Invitation(s: Store, u: Account, code: string, t: number) {
  const uid = u.id
  const party = s.parties.find((p) => p.members.includes(uid))
  const redeemed = acceptInvitation(s, uid, code, t)
  if (redeemed.kind === 'party') {
    const p = s.parties.find((x) => x.id === redeemed.targetId)
    check(p, 'Пати закрыта или не найдена', 404)
    if (isFeatureEnabled('ff_party_v2', uid) || isFeatureEnabled('ff_party_v2', p.owner)) {
      joinPartyV2(s, u, p, { notify, record }, t)
    } else if (!p.members.includes(uid)) {
      check(!party, 'Сначала выйдите из текущей пати')
      check(p.members.length < 10, 'В пати уже 10 участников')
      p.members.push(uid)
      notify(s, p.owner, u.name + ' теперь в пати', undefined, false, t, uid)
    }
  } else if (redeemed.kind === 'group_commitment') {
    check(isFeatureEnabled('ff_party_v2', uid), 'Групповые обязательства недоступны', 403)
    const gc = redeemed.targetId ? getGroupCommitmentById(redeemed.targetId) : undefined
    const p = gc ? s.parties.find((x) => x.id === gc.party_id) : undefined
    check(gc && p, 'Групповое обязательство не найдено', 404)
    joinPartyV2(s, u, p, { notify, record }, t)
    return { ...redeemed, partyId: p.id, groupCommitmentId: gc.id }
  } else if (redeemed.kind === 'partner') {
    check(isFeatureEnabled('ff_accountability_partner', uid), 'Режим партнёра недоступен', 403)
    acceptPartnerInvite(s, uid, redeemed.inviterId, { notify: systemNotify, fallback }, t)
  } else if (redeemed.kind === 'challenge') {
    check(isFeatureEnabled('ff_challenges', uid), 'Челленджи недоступны', 403)
    const c = redeemed.targetId ? getChallengeById(redeemed.targetId) : undefined
    check(c, 'Челлендж не найден', 404)
    if (c.party_id) {
      const p = s.parties.find((x) => x.id === c.party_id)
      check(p, 'Пати закрыта или не найдена', 404)
      joinPartyV2(s, u, p, { notify, record }, t)
    }
    joinChallenge(s, u, c.id, t, true)
    return { ...redeemed, challengeId: c.id, ...(c.party_id ? { partyId: c.party_id } : {}) }
  } else if (redeemed.kind === 'verify') {
    const g = s.goals.find((x) => x.id === redeemed.targetId && isOpen(x))
    check(g && g.owner !== uid, 'Приглашение недоступно')
    check(!g.candidate || g.candidate === uid, 'Другой участник уже принял приглашение')
    if (g.candidate !== uid) {
      g.candidate = uid
      record(g, uid, 'Друг принял приглашение', undefined, t)
      notify(
        s,
        g.owner,
        u.name + ' готов проверить результат. Подтвердите назначение.',
        g,
        false,
        t,
        uid,
      )
    }
  } else if (redeemed.kind === 'friend' && !redeemed.alreadyRedeemed) {
    notify(s, redeemed.inviterId, u.name + ' теперь в вашем списке друзей', undefined, false, t, uid)
  }
  return redeemed
}
export function perform(s: Store, u: Account, space: string, raw: unknown, t = Date.now()) {
  const result = performCore(s,u,space,raw,t)
  if (space === 'live') syncPledges(s,t,(target,body,goal)=>notify(s,target,body,goal,false,t))
  return result
}
function performCore(s: Store, u: Account, space: string, raw: unknown, t: number) {
  const b = z.record(z.string(), z.unknown()).parse(raw)
  const action = str(40).parse(b.action),
    uid = u.id
  const party = s.parties.find((p) => p.members.includes(uid))
  const event = (
    name: string,
    g?: Goal,
    props?: Record<string, string | number | boolean | null | undefined>,
  ) => logEvent(s, uid, name, g, props)
  const allowed = () => check(!u.blocked, 'Создание и приглашения приостановлены', 403)
  const personal = () => check(!u.demo, 'Для приглашений нужен личный аккаунт', 403)
  const admin = () => check(u.admin, 'Нужны права администратора', 403)
  const reason = () => str(600, 3).parse(b.reason)
  switch (action) {
    case 'telegramConnect':
    case 'telegramDisconnect':
    case 'telegramTest': {
      personal()
      check(space==='live')
      if(action==='telegramDisconnect'){
        disconnect(s,u)
        return
      }
      allowed()
      check(notificationBot(),'Бот пока недоступен',409)
      if(action==='telegramConnect'){
        check(pair(s,u,b.code,t),'Код недействителен или чат уже привязан к другому профилю',409)
        systemNotify(s,uid,'Уведомления Telegram подключены',undefined,false,t)
        return
      }
      check(notificationChat(s,u),'Сначала подключите Telegram',409)
      const sent=s.telegramTestAt??={}
      check(!sent[uid]||t-sent[uid]>=60000,'Повторите через минуту',429)
      sent[uid]=t
      systemNotify(s,uid,'Проверка доставки в Telegram',undefined,false,t)
      return
    }
    case 'startTrial':
    case 'stopTrial':
    case 'requestPlan':
    case 'cancelPlanRequest':
    case 'decidePlan': {
      const message=membershipAction(s,u,space,b,t)
      if(message) systemNotify(s,message.target,message.body,undefined,false,t,uid)
      return
    }
    case 'partyRename': {
      personal()
      allowed()
      check(space==='live' && party && party.owner===uid && party.id===b.id && accessFor(s,u,t).plan==='party','Нужны права владельца и ANT Party',403)
      const name=str(48).parse(b.name)
      db.prepare('UPDATE parties SET name=? WHERE id=? AND owner_id=? AND closed_at IS NULL').run(name,party.id,uid)
      party.name=name
      audit(s,uid,'Пати переименована',party.id)
      return
    }
    case 'pledgeSubmitReceipt':
      personal()
      submitPledgeReceipt(s,u,space,b,t,(target,body,goal)=>notify(s,target,body,goal,false,t))
      return
    case 'pledgeConfirmReceipt':
      personal()
      check(space === 'live', 'Цена слова недоступна',403)
      confirmPledgeReceipt(s,u,b,t,(target,body,goal)=>notify(s,target,body,goal,false,t))
      return
    case 'language':
      u.language = z.enum(['RU', 'EN', 'KZ']).parse(b.language)
      return
    case 'profile': {
      const time = z.string().regex(/^([01]\d|2[0-3]):[0-5]\d$/)
      Object.assign(
        u,
        z
          .object({
            name: str(40),
            quiet: time,
            endQuiet: time,
            zone,
            reminders: z.boolean(),
            avatar: z.number().int().min(0).max(15).optional(),
          })
          .parse(b),
      )
      return
    }
    case 'read':
      for (const a of u.alerts) {
        if (!a.read && a.id === b.id && a.body.startsWith('Напоминание'))
          event(
            'reminder_opened',
            s.goals.find((g) => g.id === a.target),
          )
        if (!b.id || b.id === a.id) a.read = true
      }
      return
    case 'activate': {
      allowed()
      personal()
      check(s.flags.activation, 'Новые обязательства временно приостановлены')
      const x = terms.parse(b.terms)
      x.mode = 'social'
      const autoWords=b.autoWords===undefined?undefined:z.number().int().min(10).max(500).parse(b.autoWords)
      if(autoWords){
        check(space==='live' && accessFor(s,u,t).plan!=='free','Нужен ANT Pro или Party',403)
        check(!b.assignPartner && b.reviewerId===undefined && b.pledge===undefined && !x.repeat && !x.shared && (!x.visibility||x.visibility==='private') && x.proof==='text','Автопроверка только для разовой личной цели без ставки')
        x.mode='free'
        x.visibility='private'
      }
      const reviewerId = b.reviewerId === undefined ? undefined : token.parse(b.reviewerId)
      if (reviewerId) {
        check(!b.assignPartner && b.pledge===undefined)
        checkFriend(s, uid, reviewerId)
      }
      check(b.accept === true, 'Подтвердите условия')
      if (x.repeat) {
        check(
          x.due === nextDeadline(x.repeat, x.zone, t + hour),
          'Ближайший срок изменился. Проверьте расписание ещё раз.',
        )
      } else check(x.due >= t + hour && x.due <= t + 7 * day, 'Выберите срок от 1 часа до 7 суток')
      check(
        new Set(
          s.goals
            .filter((g) => g.owner === uid && (isOpen(g) || g.nextDue))
            .map((g) => g.seriesId || g.id),
        ).size < 3,
        'Можно вести до трёх открытых обязательств',
      )
      check(!x.shared || party, 'Вступите в пати перед публикацией')
      if (x.mode === 'social') check(s.flags.invites, 'Приглашения временно выключены')
      const privacyOn = isFeatureEnabled('ff_privacy_v2', uid)
      const assignPartner =
        isFeatureEnabled('ff_accountability_partner', uid) &&
        x.mode === 'social' &&
        b.assignPartner === true
      const partnerId = assignPartner ? getActivePartnerId(uid) : null
      if (assignPartner) {
        check(partnerId, 'Активный партнёр не выбран')
        check(!isBlockedBetween(uid, partnerId), 'Пользователь недоступен', 403)
      }
      const { visibility, hideFailure, hideTitle, ...baseTerms } = x
      if (privacyOn && visibility === 'party') check(party, 'Вступите в пати перед публикацией')
      const resolvedVisibility =
        privacyOn && visibility
          ? visibility
          : assignPartner
            ? x.shared
              ? 'party'
              : 'partner'
            : undefined
      const g: Goal = {
        ...baseTerms,
        original: x.due,
        owner: uid,
        id: id(),
        group: x.shared || (privacyOn && visibility === 'party') ? party?.id : undefined,
        status: 'active',
        version: 0,
        submissions: [],
        audit: [],
        created: t,
        changed: t,
        policy: 'v1',
        scope: 'solo',
        commitmentMode: 'free',
        verificationMethod:autoWords?'auto':'friend',
        ...(autoWords?{autoWords}:reviewerId ? {friend:reviewerId} : partnerId ? {friend:partnerId} : {invite:id()}),
        ...(resolvedVisibility ? { visibility: resolvedVisibility } : {}),
        ...(privacyOn && hideFailure !== undefined ? { hideFailure } : {}),
        ...(privacyOn && hideTitle !== undefined ? { hideTitle } : {}),
      }
      if (x.repeat) {
        g.seriesId = g.id
        g.nextDue = nextDeadline(x.repeat, x.zone, x.due + 1)
      }
      if (b.pledge !== undefined) {
        check(space === 'live', 'Цена слова недоступна',403)
        check(s.flags.invites,'Приглашения временно выключены')
        createPledge(s,u,g,b.pledge,t)
        if(!partnerId) systemNotify(s,g.friend!,'Вас выбрали для проверки цели с ценой слова',g,false,t,uid)
      }
      record(g, uid, 'Условия приняты', undefined, t)
      if(reviewerId) systemNotify(s,reviewerId,'Вас выбрали для проверки цели',g,false,t,uid)
      if (partnerId) {
        record(g, uid, 'Назначен партнёр ответственности', undefined, t)
        notify(s, partnerId, 'Ваш партнёр назначил вас проверяющим', g, false, t, uid)
        event('partner_confirmed', g, { via: 'active_partner' })
      }
      s.goals.unshift(g)
      event('contract_activated', g, cohortProps(g))
      if (g.invite) event('partner_invite_created', g)
      return g.id
    }
    case 'party': {
      personal()
      allowed()
      check(s.flags.invites)
      if (isFeatureEnabled('ff_party_v2', uid)) {
        createPartyV2(s, u, str(48).parse(b.name), t)
        return
      }
      check(!party, 'Вы уже в пати')
      s.parties.push({
        id: id(),
        owner: uid,
        name: str(48).parse(b.name),
        members: [uid],
        code: id(),
        expires: t + 7 * day,
        likes: {},
      })
      event('party_created')
      event('invite_created')
      return
    }
    case 'enter': {
      allowed()
      personal()
      check(s.flags.invites, 'Приглашения приостановлены')
      const code = token.parse(b.code)
      if (isFeatureEnabled('ff_invitations_v2', uid) && getInvitationByCode(code)) {
        return redeemV2Invitation(s, u, code, t)
      }
      const p = s.parties.find((p) => p.code === code && p.expires > t)
      if (p) {
        if (isFeatureEnabled('ff_party_v2', uid) || isFeatureEnabled('ff_party_v2', p.owner)) {
          joinPartyV2(s, u, p, { notify, record }, t)
          return
        }
        check(!isBlockedBetween(uid, p.owner), 'Приглашение недоступно', 403)
        if (p === party) return
        check(!party, 'Сначала выйдите из текущей пати')
        check(p.members.length < 10, 'В пати уже 10 участников')
        p.members.push(uid)
        event('invite_accepted')
        notify(s, p.owner, u.name + ' теперь в пати', undefined, false, t, uid)
        return
      }
      const g = s.goals.find((g) => g.invite === code && inviteUntil(g) > t)
      check(g && g.owner !== uid, 'Приглашение недоступно')
      assertAssignedReviewer(g,uid)
      check(!isBlockedBetween(uid, g.owner), 'Приглашение недоступно', 403)
      check(!g.candidate || g.candidate === uid, 'Другой участник уже принял приглашение')
      if (g.candidate === uid) return
      g.candidate = uid
      record(g, uid, 'Друг принял приглашение')
      notify(
        s,
        g.owner,
        u.name + ' готов проверить результат. Подтвердите назначение.',
        g,
        false,
        t,
        uid,
      )
      return
    }
    case 'support': {
      const targetGoal = s.goals.find((g) => g.id === b.id)
      check(
        party &&
          targetGoal &&
          targetGoal.shared &&
          targetGoal.group === party.id &&
          party.members.includes(targetGoal.owner) &&
          !isBlockedBetween(uid, targetGoal.owner) &&
          canViewCommitment(
            targetGoal,
            buildAccessContext(s, u, targetGoal.owner, { goal: targetGoal }),
          ),
      )
      const key = token.parse(b.id),
        likes = (party.likes[key] ??= [])
      if (likes.includes(uid)) likes.splice(likes.indexOf(uid), 1)
      else likes.push(uid)
      event('party_reaction')
      return
    }
    case 'privacy': {
      personal()
      check(isFeatureEnabled('ff_privacy_v2', uid), 'Настройки приватности недоступны', 403)
      const rawSettings =
        b.settings && typeof b.settings === 'object'
          ? b.settings
          : Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'action'))
      updatePrivacySettings(s, uid, rawSettings, t)
      return
    }
    case 'friendRequest': {
      personal()
      allowed()
      check(isFeatureEnabled('ff_friends', uid), 'Функция друзей недоступна', 403)
      const targetId = token.parse(b.user)
      const res = requestFriend(s, uid, targetId, t)
      if (res.status === 'pending')
        notify(s, targetId, u.name + ' хочет добавить вас в друзья', undefined, false, t, uid)
      else if (res.autoAccepted)
        notify(s, targetId, u.name + ' теперь в вашем списке друзей', undefined, false, t, uid)
      return res.status
    }
    case 'friendRespond': {
      personal()
      check(isFeatureEnabled('ff_friends', uid), 'Функция друзей недоступна', 403)
      const targetId = token.parse(b.user)
      const decision = z.enum(['accept', 'decline']).parse(b.decision)
      const res = respondFriend(s, uid, targetId, decision, t)
      if (res.status === 'accepted')
        notify(s, targetId, u.name + ' принял(а) заявку в друзья', undefined, false, t, uid)
      return res.status
    }
    case 'friendRemove': {
      personal()
      check(isFeatureEnabled('ff_friends', uid), 'Функция друзей недоступна', 403)
      removeFriend(s, uid, token.parse(b.user))
      return
    }
    case 'userBlock': {
      personal()
      check(isFeatureEnabled('ff_friends', uid), 'Блокировки недоступны', 403)
      const targetUserId = token.parse(b.user)
      const affectedGoals = blockUser(s, uid, targetUserId, t)
      for (const ag of affectedGoals) fallback(s, ag, 'Связь ограничена', t)
      endPartnershipOnBlock(s, uid, targetUserId, t)
      return
    }
    case 'partyClose': {
      personal()
      allowed()
      check(isFeatureEnabled('ff_party_v2', uid), 'Пати v2 недоступны', 403)
      check(party, 'Пати не найдена', 404)
      closePartyV2(s, u, party, { notify, record }, t)
      return
    }
    case 'groupCommitmentCreate': {
      personal()
      allowed()
      check(isFeatureEnabled('ff_party_v2', uid), 'Групповые обязательства недоступны', 403)
      check(party, 'Вступите в пати перед публикацией')
      return createGroupCommitment(s, u, party, b, { notify, record }, t)
    }
    case 'groupCommitmentActivate': {
      personal()
      allowed()
      check(isFeatureEnabled('ff_party_v2', uid), 'Групповые обязательства недоступны', 403)
      check(party, 'Пати не найдена', 404)
      activateGroupCommitment(s, uid, token.parse(b.id), party, { notify, record }, t)
      return
    }
    case 'groupNudge': {
      personal()
      allowed()
      check(isFeatureEnabled('ff_party_v2', uid), 'Напоминания пати недоступны', 403)
      check(party, 'Пати не найдена', 404)
      nudgeLaggingMember(s, u, party, token.parse(b.id), token.parse(b.user), { notify, record }, t)
      return
    }
    case 'partnerRequest': {
      personal()
      allowed()
      check(isFeatureEnabled('ff_accountability_partner', uid), 'Режим партнёра недоступен', 403)
      return requestPartner(s, uid, token.parse(b.user), { notify, fallback }, t)
    }
    case 'partnerRespond': {
      personal()
      check(isFeatureEnabled('ff_accountability_partner', uid), 'Режим партнёра недоступен', 403)
      return respondPartner(
        s,
        uid,
        token.parse(b.id || b.user),
        z.enum(['accept', 'decline']).parse(b.decision),
        { notify: systemNotify, fallback },
        t,
      )
    }
    case 'partnerEnd': {
      personal()
      check(isFeatureEnabled('ff_accountability_partner', uid), 'Режим партнёра недоступен', 403)
      const endReason =
        typeof b.reason === 'string' ? b.reason.trim().slice(0, 300) || undefined : undefined
      endPartner(s, uid, { notify: systemNotify, fallback }, t, endReason)
      return
    }
    case 'challengeCreate': {
      personal()
      allowed()
      check(isFeatureEnabled('ff_challenges', uid, party?.id ?? null), 'Челленджи недоступны', 403)
      return createChallenge(s, u, party, b, { notify }, t)
    }
    case 'challengeJoin': {
      personal()
      allowed()
      const chId = token.parse(b.id)
      const ch = getChallengeById(chId)
      check(
        isFeatureEnabled('ff_challenges', uid, ch?.party_id ?? party?.id ?? null),
        'Челленджи недоступны',
        403,
      )
      return joinChallenge(s, u, chId, t)
    }
    case 'challengeCheckin': {
      personal()
      allowed()
      const chId = typeof b.id === 'string' ? b.id : ''
      const ch = chId ? getChallengeById(chId) : undefined
      check(
        isFeatureEnabled('ff_challenges', uid, ch?.party_id ?? party?.id ?? null),
        'Челленджи недоступны',
        403,
      )
      return checkinChallenge(s, u, b, t)
    }
    case 'challengeFreeze': {
      personal()
      const chId = token.parse(b.id)
      const ch = getChallengeById(chId)
      check(
        isFeatureEnabled('ff_challenges', uid, ch?.party_id ?? party?.id ?? null),
        'Челленджи недоступны',
        403,
      )
      const pref =
        b.day === 'today' || b.day === 'yesterday' ? (b.day as 'today' | 'yesterday') : undefined
      return freezeChallengeDay(s, u, chId, pref, t)
    }
    case 'streakFreeze': {
      personal()
      check(isFeatureEnabled('ff_streaks_v2', uid), 'Серии и заморозки недоступны', 403)
      return useWeeklyStreakFreeze(s, uid, u.reporting || u.zone, t)
    }
    case 'streakAckMilestone': {
      personal()
      check(isFeatureEnabled('ff_streaks_v2', uid), 'Вехи серий недоступны', 403)
      ackStreakMilestone(s, uid, z.number().int().parse(b.milestone), t)
      return
    }
    case 'react': {
      personal()
      allowed()
      check(isFeatureEnabled('ff_reactions', uid, party?.id ?? null), 'Реакции недоступны', 403)
      return toggleReaction(s, u, b, { notify }, t)
    }
    case 'contentReport': {
      personal()
      check(
        isFeatureEnabled('ff_reactions', uid, party?.id ?? null),
        'Жалобы на контент недоступны',
        403,
      )
      return reportContent(s, u, b, t)
    }
    case 'weeklyReportOpen': {
      personal()
      check(isFeatureEnabled('ff_weekly_report', uid, party?.id ?? null), 'Отчёты недоступны', 403)
      return { opened: markWeeklyReportOpened(s, uid, token.parse(b.weekKey), t) }
    }
    case 'notificationPrefs': {
      personal()
      check(
        isFeatureEnabled('ff_notifications_v2', uid, party?.id ?? null),
        'Настройки уведомлений недоступны',
        403,
      )
      const rawPrefs =
        b.prefs && typeof b.prefs === 'object'
          ? b.prefs
          : Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'action'))
      return updateNotificationPrefs(s, uid, rawPrefs, t)
    }
    case 'reportReview': {
      admin()
      const decision = z.enum(['resolved', 'dismissed']).parse(b.decision)
      return reviewContentReport(s, uid, token.parse(b.id), decision, reason(), b.hide === true, t)
    }
    case 'contentHide': {
      admin()
      const targetType = z
        .enum(['goal', 'group_commitment', 'challenge', 'challenge_checkin'])
        .parse(b.targetType)
      return hideContent(s, uid, targetType, str(64).parse(b.targetId), reason(), t)
    }
    case 'contentRestore': {
      admin()
      const targetType = z
        .enum(['goal', 'group_commitment', 'challenge', 'challenge_checkin'])
        .parse(b.targetType)
      return restoreContent(s, uid, targetType, str(64).parse(b.targetId), reason(), t)
    }
    case 'userUnblock': {
      personal()
      check(isFeatureEnabled('ff_friends', uid), 'Блокировки недоступны', 403)
      unblockUser(s, uid, token.parse(b.user))
      return
    }
    case 'inviteCreate': {
      personal()
      allowed()
      check(isFeatureEnabled('ff_invitations_v2', uid), 'Приглашения v2 недоступны', 403)
      const payload = Object.fromEntries(Object.entries(b).filter(([k]) => k !== 'action'))
      return createInvitation(s, uid, payload, {
        baseUrl: process.env.PUBLIC_URL,
        botName: process.env.BOT_NAME,
        now: t,
      })
    }
    case 'inviteRevoke': {
      personal()
      check(isFeatureEnabled('ff_invitations_v2', uid), 'Приглашения v2 недоступны', 403)
      revokeInvitation(s, uid, token.parse(b.id), t)
      return
    }
    case 'inviteAccept': {
      personal()
      allowed()
      check(
        isFeatureEnabled('ff_invitations_v2', uid) || isFeatureEnabled('ff_friends', uid),
        'Приглашения v2 недоступны',
        403,
      )
      return redeemV2Invitation(s, u, token.parse(b.code), t)
    }
    case 'featureFlag': {
      admin()
      const flagKey = z.enum(FEATURE_FLAGS).parse(b.key) as FeatureFlagKey
      const enabled = b.enabled === null ? null : z.boolean().parse(b.enabled)
      if (typeof b.user === 'string') {
        check(isFlagOverridable(flagKey), 'Этот флаг нельзя переопределить вручную')
        setUserFeatureOverride(
          token.parse(b.user),
          flagKey,
          enabled,
          typeof b.variant === 'string' ? str(32).parse(b.variant) : null,
        )
      } else {
        check(enabled !== null, 'Укажите значение флага')
        const pct =
          b.rolloutPct === undefined
            ? enabled
              ? 100
              : 0
            : z.number().int().min(0).max(100).parse(b.rolloutPct)
        setFeatureFlag(flagKey, enabled, pct)
      }
      audit(s, uid, 'Изменён feature flag', flagKey, String(b.user || enabled))
      return
    }
    case 'experimentExclude': {
      admin()
      const targetUserId = str(64).parse(b.user)
      const excluded = z.boolean().parse(b.excluded)
      setExperimentExclusion(targetUserId, excluded, uid, t)
      audit(s, uid, excluded ? 'Исключён из аналитики A/B' : 'Возвращён в аналитику A/B', targetUserId)
      return
    }
    case 'leave':
    case 'kick':
    case 'transfer':
    case 'regenerate':
    case 'revoke': {
      check(party && (party.owner === uid || action === 'leave'))
      if (action === 'regenerate' || action === 'revoke') {
        allowed()
        personal()
        check(s.flags.invites || action === 'revoke')
        party.code = id()
        party.expires = action === 'revoke' ? 0 : t + 7 * day
        if (action === 'regenerate') event('invite_created')
        return
      }
      const whom = action === 'leave' ? uid : token.parse(b.user)
      check(party.members.includes(whom))
      const usePartyV2 =
        isFeatureEnabled('ff_party_v2', uid) || isFeatureEnabled('ff_party_v2', party.owner)
      if (action === 'transfer') {
        check(!u.demo, 'В примере владелец не меняется')
        if (usePartyV2) {
          transferPartyOwnerV2(party, whom, t)
          return
        }
        party.owner = whom
        party.code = id()
        party.expires = t + 7 * day
        return
      }
      check(whom !== party.owner || party.members.length === 1, 'Сначала передайте права владельца')
      if (usePartyV2 && party.members.length === 1 && whom === party.owner) {
        closePartyV2(s, u, party, { notify, record }, t)
        return
      }
      if (usePartyV2) handleMemberExitFromParty(s, party, whom, uid, { notify, record }, t)
      party.members = party.members.filter((m) => m !== whom)
      if (!party.members.length) s.parties = s.parties.filter((p) => p !== party)
      for (const g of s.goals)
        if (g.owner === whom && g.group === party.id) {
          delete g.group
          g.shared = false
          delete party.likes[g.id]
        }
      for (const key of Object.keys(party.likes))
        party.likes[key] = party.likes[key].filter((m) => m !== whom)
      return
    }
    case 'flag': {
      admin()
      const k = z.enum(['activation', 'invites', 'reminders']).parse(b.key)
      s.flags[k] = z.boolean().parse(b.value)
      audit(s, uid, 'Изменён флаг', k, String(s.flags[k]))
      return
    }
    case 'block': {
      admin()
      const a = s.users.find((a) => a.id === b.user && !a.admin)
      check(a)
      const why = reason()
      a.blocked = !a.blocked
      systemNotify(
        s,
        a.id,
        a.blocked
          ? 'Создание обязательств и приглашения ограничены администратором · ' + why
          : 'Ограничения аккаунта сняты',
        undefined,
        false,
        t,
        uid,
      )
      audit(s, uid, a.blocked ? 'Блокировка' : 'Разблокировка', a.id, why)
      return
    }
    case 'analytics': {
      const eventName = z
        .enum([
          'app_open',
          'onboarding_started',
          'contract_drafted',
          'invite_opened',
          'visit',
          'share_clicked',
          'group_commitment_opened',
          'partner_invite_opened',
        ])
        .parse(b.name)
      const eventProps = z
        .record(str(40), z.union([str(100, 0), z.number().finite(), z.boolean()]))
        .refine((o) => Object.keys(o).length <= 10)
        .optional()
        .parse(b.props)
      event(eventName, undefined, eventProps)
      return
    }
    case 'delete': {
      check(b.accept === true)
      const anonNotify: typeof notify = (st, target, body, g, rem, at) =>
        notify(st, target, body, g, rem, at)
      if (getActivePartnerId(uid)) {
        endPartner(s, uid, { notify: anonNotify, fallback }, t, 'Аккаунт удалён')
      }
      for (const g of s.goals) {
        if (g.friend === uid && isOpen(g)) fallback(s, g, 'Проверяющий удалил аккаунт')
        if (g.candidate === uid) delete g.candidate
        if (g.owner === uid && g.friend && isOpen(g))
          notify(s, g.friend, 'Обязательство отменено владельцем')
        for (const entry of g.audit)
          if (entry.by === uid) {
            entry.by = 'deleted'
            delete entry.reason
          }
      }
      if (party) {
        const usePartyV2 =
          isFeatureEnabled('ff_party_v2', uid) || isFeatureEnabled('ff_party_v2', party.owner)
        if (usePartyV2 && party.owner === uid) {
          closePartyV2(s, u, party, { notify: anonNotify, record }, t)
        } else {
          if (usePartyV2) handleMemberExitFromParty(s, party, uid, uid, { notify, record }, t)
          party.members = party.members.filter((m) => m !== uid)
          for (const k in party.likes) party.likes[k] = party.likes[k].filter((m) => m !== uid)
          if (party.owner === uid) {
            s.parties = s.parties.filter((p) => p !== party)
            for (const g of s.goals)
              if (g.group === party.id) {
                g.shared = false
                delete g.group
              }
          }
        }
      }
      const ids = s.goals.filter((g) => g.owner === uid).map((g) => g.id)
      const idSet = new Set(ids)
      for (const p of s.parties) for (const gid of idSet) delete p.likes[gid]
      s.goals = s.goals.filter((g) => g.owner !== uid)
      s.users = s.users.filter((a) => a !== u)
      for (const other of s.users)
        other.alerts = other.alerts.filter((a) => !idSet.has(a.target || '') && a.actor !== uid)
      s.jobs = s.jobs.filter((j) => j.uid !== uid)
      s.logs = s.logs.filter((l) => l.actor !== uid && l.target !== uid && !idSet.has(l.target))
      for (const stmt of deleteByUidStmts) stmt.run(uid)
      disconnect(s,u)
      if(s.telegramTestAt) delete s.telegramTestAt[uid]
      if (s.memberships) delete s.memberships[uid]
      deleteUserFoundationData(uid)
      audit(s, 'system', 'Удаление аккаунта', 'deleted')
      return
    }
  }
  const g = s.goals.find((g) => g.id === b.id)
  check(
    g && (u.admin || g.owner === uid || (g.friend === uid && isOpen(g))),
    'Обязательство недоступно',
    404,
  )
  check(g.version === b.version, 'Статус изменился. Обновите данные и повторите.', 409)
  const own = () => check(uid === g.owner, 'Доступ только автору', 403)
  const change = (what: string, why?: string) => record(g, uid, what, why, t)
  const confirm = (
    by: 'peer' | 'partner' | 'auto',
    props?: Record<string, string | number | boolean | null | undefined>,
    comment?: string,
  ) => {
    const r = g.submissions.at(-1)
    check(r && r.at <= g.due, 'Нет своевременного доказательства')
    g.status = 'confirmed'
    g.acceptedAt = r.at
    g.verified = by
    g.verificationMethod = by==='auto'?'auto':'friend'
    if (comment) g.verifiedComment = comment
    delete g.reason
    delete g.outcome
    delete g.failedAt
    logEvent(s, g.owner, 'contract_completed', g, props ?? cohortProps(g))
    event('review_confirmed', g)
    syncGroupParticipantFromGoal(s, g, t)
    const owner = s.users.find((x) => x.id === g.owner)
    if (owner && !owner.demo && isFeatureEnabled('ff_streaks_v2', g.owner)) {
      recordStreakActivity(s, g.owner, owner.reporting || g.zone, g.acceptedAt, 'overall', '')
    }
  }
  switch (action) {
    case 'stopRepeat': {
      own()
      check(g.seriesId && g.nextDue && g.repeat, 'Повторы уже остановлены или расписание изменилось')
      delete g.nextDue
      g.stopped = true
      change('Повторы остановлены')
      event('series_stopped', g)
      return
    }
    case 'requestReviewer': {
      own()
      allowed()
      personal()
      check(s.flags.invites && isOpen(g) && !g.friend && (!g.autoWords||g.status==='appeal') && g.commitmentMode!=='financial')
      const target = b.reviewerId===undefined ? undefined : token.parse(b.reviewerId)
      if (target) checkFriend(s,uid,target)
      delete g.autoWords
      g.mode='social'
      g.verificationMethod='friend'
      delete g.candidate
      delete g.fallback
      if (target) {
        g.friend=target
        g.assignedAt=t
        delete g.invite
        change('Друг назначен')
        systemNotify(s,target,'Вас выбрали для проверки цели',g,false,t,uid)
      } else {
        g.invite=id()
        g.invitedAt=t
        change('Ссылка заменена')
      }
      return
    }
    case 'assign':
      own()
      check(g.candidate && g.invite && t < inviteUntil(g) && g.candidate !== uid)
      check(!isBlockedBetween(uid, g.candidate), 'Пользователь недоступен', 403)
      assertAssignedReviewer(g,g.candidate)
      check(!g.friend && isOpen(g) && s.users.some(a=>a.id===g.candidate&&!a.blocked&&!a.demo))
      g.friend = g.candidate
      g.assignedAt=t
      g.mode='social'
      g.verificationMethod='friend'
      delete g.fallback
      delete g.invite
      delete g.candidate
      change('Друг назначен')
      notify(s, g.friend, 'Вы назначены проверяющим', g)
      event('partner_confirmed', g)
      return
    case 'goalPrivacy': {
      own()
      check(isFeatureEnabled('ff_privacy_v2', uid), 'Настройки приватности недоступны', 403)
      const patch = parseGoalPrivacyPatch(b.privacy)
      if (patch.visibility !== undefined) {
        if (patch.visibility === 'party') {
          check(party, 'Вступите в пати перед публикацией')
          g.shared = true
          g.group = party.id
        } else if (patch.visibility === 'private' && g.group) {
          g.shared = false
          delete g.group
          if (party) delete party.likes[g.id]
        }
        g.visibility = patch.visibility
      }
      if (patch.hideFailure !== undefined) g.hideFailure = patch.hideFailure
      if (patch.hideTitle !== undefined) g.hideTitle = patch.hideTitle
      change('Обновлена приватность')
      event('privacy_changed', g, { scope: 'goal', visibility: g.visibility ?? 'default' })
      return
    }
    case 'renew':
      own()
      allowed()
      personal()
      check(s.flags.invites && g.invite && t < inviteUntil(g))
      g.invite = id()
      delete g.candidate
      change('Ссылка заменена')
      return
    case 'decline':
      check((uid === g.friend || (uid === g.owner && g.invite)) && isOpen(g))
      fallback(s, g, 'Приглашение отозвано или друг отказался', t)
      return
    case 'visibility':
      own()
      check(party)
      g.shared = !g.shared
      g.group = g.shared ? party.id : undefined
      if (!g.shared) delete party.likes[g.id]
      change(g.shared ? 'Показано в пати' : 'Скрыто из пати')
      return
    case 'pause':
      own()
      check(g.status === 'active' && !g.pause && g.due > t, 'Пауза недоступна')
      g.pause = t
      g.status = 'paused'
      g.due += day
      change('Пауза на 24 часа')
      event('pause_used', g)
      if (g.friend) notify(s, g.friend, 'Автор взял паузу на сутки', g, false, t, uid)
      return
    case 'cancel':
      own()
      check(['active', 'paused', 'submitted'].includes(g.status))
      assertPledgeCancellation(g,t)
      g.status = 'cancelled'
      delete g.invite
      delete g.candidate
      change('Отменено автором')
      event('contract_cancelled', g, cohortProps(g))
      if (g.friend) notify(s, g.friend, 'Автор отменил обязательство', undefined, false, t, uid)
      syncGroupParticipantFromGoal(s, g, t)
      return
    case 'assignPartner': {
      own()
      check(isFeatureEnabled('ff_accountability_partner', uid), 'Режим партнёра недоступен', 403)
      check(
        g.mode === 'social' && isOpen(g) && !g.friend,
        'Проверяющий уже назначен или обязательство закрыто',
      )
      const partnerId = getActivePartnerId(uid)
      check(partnerId, 'Активный партнёр не выбран')
      check(!isBlockedBetween(uid, partnerId), 'Пользователь недоступен', 403)
      assertAssignedReviewer(g,partnerId)
      g.friend = partnerId
      g.assignedAt=t
      delete g.invite
      delete g.candidate
      if (!g.visibility || g.visibility === 'private') g.visibility = 'partner'
      change('Назначен партнёр ответственности')
      notify(s, partnerId, 'Ваш партнёр назначил вас проверяющим', g, false, t, uid)
      event('partner_confirmed', g, { via: 'active_partner' })
      return
    }
    case 'selfVerify': {
      own()
      check(isFeatureEnabled('ff_self_verify', uid), 'Самостоятельное подтверждение недоступно', 403)
      check(
        !g.autoWords && g.mode === 'free' && (g.commitmentMode ?? 'free') === 'free',
        'Самостоятельное подтверждение доступно только для бесплатных личных обязательств',
      )
      check(!g.friend && !g.invite, 'Для обязательства с проверяющим нельзя использовать самопроверку')
      check(['active', 'submitted'].includes(g.status), 'Подтверждение недоступно для текущего статуса')
      check(t <= g.due, 'Подтверждение после дедлайна запрещено')

      let optionalSub: Submission | undefined
      if (b.report && typeof b.report === 'object') {
        optionalSub = submission(space, uid, b.report, t, g, false, false)
        if (optionalSub.text || optionalSub.links.length || optionalSub.files.length) {
          g.submissions.push(optionalSub)
        }
      }
      const note =
        typeof b.note === 'string' && b.note.trim()
          ? b.note.trim().slice(0, 600)
          : typeof b.reason === 'string' && b.reason.trim()
            ? b.reason.trim().slice(0, 600)
            : ''
      const hasEvidence = g.submissions.length > 0

      g.status = 'confirmed'
      g.acceptedAt = t
      g.verified = 'self'
      g.scope = g.groupCommitmentId ? 'party' : 'solo'
      g.commitmentMode = g.commitmentMode ?? 'free'
      g.verificationMethod = 'self'
      if (note) g.verifiedComment = note
      delete g.reason
      delete g.outcome
      delete g.failedAt
      change('Подтверждено самостоятельно', note || undefined)
      audit(
        s,
        uid,
        'Самостоятельное подтверждение',
        g.id,
        hasEvidence ? 'with_evidence' : 'without_evidence',
      )
      logEvent(s, uid, 'contract_completed', g, {
        ...cohortProps(g),
        verificationMethod: 'self',
        verifiedBy: 'self',
        independentVerification: false,
        hasEvidence,
        verificationTimeMs: Math.max(0, t - g.created),
      })
      syncGroupParticipantFromGoal(s, g, t)
      if (!u.demo && isFeatureEnabled('ff_streaks_v2', uid)) {
        recordStreakActivity(s, uid, u.reporting || g.zone, t, 'overall', '')
      }
      return
    }
    case 'submit': {
      own()
      check(
        ['active', 'submitted'].includes(g.status) && t <= g.due,
        'Срок подачи истёк или проверка завершена',
      )
      check(g.submissions.length < 30, 'Слишком много версий')
      if (g.autoWords) {
        // A rule accepted at creation remains valid even after the subscription expires.
        const evidence=report.parse(b.report)
        check(g.status==='active' && g.commitmentMode==='free' && g.proof==='text' && !g.friend && !g.invite && !evidence.files.length && !evidence.links.length,'Для автопроверки нужен только текст')
        check(wordCount(evidence.text)>=g.autoWords,'Недостаточно слов для автопроверки')
        g.submissions.push({text:evidence.text,files:[],links:[],at:t})
        event('evidence_submitted',g,{...cohortProps(g),hasEvidence:true})
        confirm('auto',{...cohortProps(g),verifiedBy:'auto',independentVerification:false})
        change('Объём текста подтверждён')
        return
      }
      const r = submission(space, uid, b.report, t, g)
      if (!g.friend && g.commitmentMode!=='financial' && !g.invite && s.flags.invites) {
        g.invite=id()
        g.invitedAt=t
        g.mode='social'
        g.verificationMethod='friend'
      }
      g.submissions.push(r)
      g.status = 'submitted'
      g.requested = false
      change('Отчёт отправлен')
      if (g.friend) notify(s, g.friend, u.name + ' отправил отчёт на проверку', g, false, t, uid)
      event('evidence_submitted', g, { ...cohortProps(g), hasEvidence: true })
      syncGroupParticipantFromGoal(s, g, t)
      return
    }
    case 'review': {
      check(g.status === 'submitted' && canReview(g, u), 'Проверка передана или уже завершена', 403)
      assertAssignedReviewer(g,uid)
      if (b.decision === 'yes') {
        const comment =
          typeof b.comment === 'string' && b.comment.trim()
            ? b.comment.trim().slice(0, 600)
            : typeof b.reason === 'string' && b.reason.trim()
              ? b.reason.trim().slice(0, 600)
              : ''
        const activePartner = isActivePartnershipBetween(uid, g.owner)
        const r = g.submissions.at(-1)!
        const coi = checkPartnerConflictOfInterest(s, g, uid, r.at, t)
        const verifiedBy = activePartner ? 'partner' : 'peer'
        confirm(
          verifiedBy,
          {
            ...cohortProps(g),
            verifiedBy,
            independentVerification: true,
            hasEvidence: g.submissions.length > 0,
            verificationTimeMs: coi.verificationTimeMs,
            conflictFlagged: coi.flagged,
          },
          comment || undefined,
        )
        change('Подтверждено', comment || undefined)
        notify(s, g.owner, 'Результат подтверждён · ' + g.title + (comment ? ' · ' + comment : ''), g)
      } else if (b.decision === 'doubt' && g.commitmentMode!=='financial') {
        const why = reason()
        fallback(s, g, 'Есть сомнение. ' + why, t)
        event('review_doubtful', g)
      } else if (b.decision === 'update' && g.due > t) {
        g.requested = true
        change('Нужно уточнение', reason())
        notify(s, g.owner, 'Нужно уточнение. ' + reason(), g)
      } else if (b.decision === 'no') {
        g.status = 'failed'
        g.reason = reason()
        g.failedAt = t
        g.outcome = 'rejected'
        change('Не подтверждено', g.reason)
        notify(s, g.owner, 'Результат не подтверждён · ' + g.title, g)
        event('review_rejected', g)
        logEvent(s, g.owner, 'contract_failed', g, { ...cohortProps(g), reason: 'rejected' })
        syncGroupParticipantFromGoal(s, g, t)
      } else check(false)
      audit(s, uid, 'Решение по отчёту', g.id, String(b.decision))
      return
    }
    case 'appeal':
      own()
      check(
        g.status === 'failed' && !g.resolved && !g.appeal && (t < g.failedAt! + 2 * day || (g.commitmentMode==='financial' && g.outcome==='rejected')),
        'Апелляция уже подана или срок истёк',
      )
      g.appeal = submission(space, uid, b.report, t, g, true)
      g.status = 'appeal'
      change('Апелляция подана')
      if(g.friend) systemNotify(s,g.friend,'Друг оспорил результат',g,false,t,uid)
      event('appeal_opened', g)
      return
    case 'acceptPledgeFailure':
      own()
      check(g.commitmentMode==='financial' && !g.resolved && (g.status==='appeal' || (g.status==='failed' && g.outcome==='rejected')))
      check(b.accept===true && g.friend && !isBlockedBetween(uid,g.friend),'Подтвердите условия')
      g.status='failed'
      g.resolved=t
      change('Автор согласился с результатом')
      return
    case 'waivePledge':
      check(g.commitmentMode==='financial' && g.friend===uid && g.status==='appeal' && !u.blocked && !isBlockedBetween(uid,g.owner))
      if(g.submissions.some(r=>r.at<=g.due)) confirm('peer')
      else g.status='void'
      change('Спор закрыт без перевода')
      systemNotify(s,g.owner,'Спор закрыт без перевода',g,false,t)
      return
    case 'resolve': {
      check(g.commitmentMode!=='financial' && g.status==='appeal' && canReview(g,u),'Проверить может только назначенный друг',403)
      const why=reason()
      if (b.decision==='yes') confirm('peer')
      else if (b.decision==='no'||b.decision==='void') {
        g.status=b.decision==='no'?'failed':'void'
        syncGroupParticipantFromGoal(s,g,t)
      } else check(false)
      g.resolved=t
      change('Апелляция рассмотрена',why)
      event('appeal_resolved',g)
      systemNotify(s,g.owner,'Апелляция рассмотрена',g,false,t,uid)
      audit(s,uid,'Решение по апелляции',g.id,why)
      return
    }
    case 'void':
    case 'fraud':
      check(false,'Проверить может только назначенный друг',403)
      return
    default:
      check(false, 'Неизвестное действие')
  }
}
export function adminView(s: Store, u: Account): AdminData {
  check(u.admin, 'Доступ ограничен', 403)
  const t = Date.now(),
    gs = s.goals,
    people = s.users
  const events = stmtAllEvents.all() as { uid: string; at: number; name: string }[]
  const ratio = (n: number, d: number) =>
    d ? n + ' / ' + d + ' · ' + Math.round((100 * n) / d) + '%' : 'Нет данных'
  const usersById = new Map(people.map((a) => [a.id, a]))
  const goalsByOwner = new Map<string, Goal[]>()
  for (const g of gs) {
    let list = goalsByOwner.get(g.owner)
    if (!list) goalsByOwner.set(g.owner, (list = []))
    list.push(g)
  }
  const eventsByUid = new Map<string, { uid: string; at: number; name: string }[]>()
  const retentionEvents = new Set([
    'contract_activated',
    'evidence_submitted',
    'review_confirmed',
    'review_doubtful',
    'appeal_opened',
    'party_created',
    'party_reaction',
    'invite_accepted',
  ])
  let partyInvitesAccepted = 0,
    partnerConfirmed = 0
  for (const e of events) {
    if (e.name === 'invite_accepted') partyInvitesAccepted++
    else if (e.name === 'partner_confirmed') partnerConfirmed++
    if (retentionEvents.has(e.name)) {
      let list = eventsByUid.get(e.uid)
      if (!list) eventsByUid.set(e.uid, (list = []))
      list.push(e)
    }
  }
  const metrics: AdminData['metrics'] = {}
  const activated = people.filter((a) => goalsByOwner.has(a.id))
  const matured = people.filter((a) => a.created <= t - day)
  const curWeek = week(t)
  metrics['Участники'] = people.length
  metrics['Активировали'] = activated.length
  metrics['Активация за сутки'] = ratio(
    matured.filter((a) => goalsByOwner.get(a.id)?.some((g) => g.created <= a.created + day)).length,
    matured.length,
  )
  metrics['Отправили отчёт'] = people.filter((a) =>
    goalsByOwner.get(a.id)?.some((g) => g.submissions.length),
  ).length
  metrics['Подтверждено за неделю'] = gs.filter(
    (g) => g.status === 'confirmed' && week(g.acceptedAt!) === curWeek,
  ).length
  const repeat = activated
    .map((a) => {
      const seriesStart = new Map<string, number>()
      for (const g of goalsByOwner.get(a.id) || []) {
        const sid = g.seriesId || g.id
        const prev = seriesStart.get(sid)
        if (prev === undefined || g.created < prev) seriesStart.set(sid, g.created)
      }
      return [...seriesStart.values()].sort((x, y) => x - y)
    })
    .filter((list) => list[0] + 7 * day <= t)
  metrics['Второй контракт за 7 дней'] = ratio(
    repeat.filter((list) => list[1] !== undefined && list[1] <= list[0] + 7 * day).length,
    repeat.length,
  )
  const freeCohort = gs.filter((g) => g.mode === 'free' && g.due <= t && g.status !== 'void')
  metrics['Самостоятельно · в срок'] = ratio(
    freeCohort.filter((g) => g.status === 'confirmed').length,
    freeCohort.length,
  )
  const peerCohort = gs.filter(
    (g) => g.mode === 'social' && !g.fallback && g.due <= t && g.status !== 'void',
  )
  metrics['С другом · в срок'] = ratio(
    peerCohort.filter((g) => g.status === 'confirmed').length,
    peerCohort.length,
  )
  const fallbackCohort = gs.filter(
    (g) => g.mode === 'social' && !!g.fallback && g.due <= t && g.status !== 'void',
  )
  metrics['Резервная проверка · в срок'] = ratio(
    fallbackCohort.filter((g) => g.status === 'confirmed').length,
    fallbackCohort.length,
  )
  const todayByZone = new Map<string, string>()
  const zoneToday = (tz: string) => {
    let k = todayByZone.get(tz)
    if (!k) todayByZone.set(tz, (k = dateKey(t, tz)))
    return k
  }
  const retentionCounts = new Map<number, { hit: number; total: number }>([
    [1, { hit: 0, total: 0 }],
    [7, { hit: 0, total: 0 }],
    [30, { hit: 0, total: 0 }],
  ])
  for (const a of people) {
    const createdDate = dateKey(a.created, a.reporting)
    const ageDays = rangeDays(createdDate, zoneToday(a.reporting))
    const userEvents = eventsByUid.get(a.id)
    let dayOffsets: Set<number> | null = null
    const getOffsets = () => {
      if (!dayOffsets) {
        dayOffsets = new Set<number>()
        if (userEvents) {
          for (const e of userEvents) dayOffsets.add(rangeDays(createdDate, dateKey(e.at, a.reporting)))
        }
      }
      return dayOffsets
    }
    for (const d of [1, 7, 30]) {
      if (ageDays > d) {
        const bucket = retentionCounts.get(d)!
        bucket.total++
        if (getOffsets().has(d)) bucket.hit++
      }
    }
  }
  for (const d of [1, 7, 30]) {
    const bucket = retentionCounts.get(d)!
    metrics['Возврат D' + d] = ratio(bucket.hit, bucket.total)
  }
  metrics['Нужен другой проверяющий'] = gs.filter((g) => g.fallback && isOpen(g)).length
  metrics['Паузы'] = gs.filter((g) => g.pause).length
  metrics['Апелляции'] = gs.filter((g) => g.appeal).length
  metrics['Принято приглашений в пати'] = partyInvitesAccepted
  metrics['Назначено друзей'] = partnerConfirmed
  const delays = gs
    .filter((g) => g.submissions.length)
    .map(
      (g) =>
        (g.audit.findLast((e) => ['Подтверждено', 'Не подтверждено'].includes(e.what))?.at || 0) -
        g.submissions[0].at,
    )
    .filter((n) => n >= 0)
  metrics['Средняя проверка'] = delays.length
    ? Math.round(delays.reduce((a, b) => a + b, 0) / delays.length / 60000) + ' мин'
    : 'Нет данных'
  metrics['Ошибки доставки'] = s.jobs.filter((j) => j.dead).length
  const partyCohort = gs.filter(
    (g) => (g.groupCommitmentId || g.scope === 'party') && g.due <= t && g.status !== 'void',
  )
  metrics['Пати · в срок'] = ratio(
    partyCohort.filter((g) => g.status === 'confirmed').length,
    partyCohort.length,
  )
  metrics['Самопроверка (self)'] = gs.filter(
    (g) => g.status === 'confirmed' && g.verified === 'self',
  ).length
  metrics['Независимая проверка'] = gs.filter(
    (g) => g.status === 'confirmed' && g.verified !== 'self',
  ).length
  const dueNonVoid = gs.filter((g) => g.due <= t && g.status !== 'void')
  metrics['Доля с доказательством'] = ratio(
    dueNonVoid.filter((g) => g.submissions.length > 0).length,
    dueNonVoid.length,
  )
  metrics['Активные партнёрства'] = countActivePartnerships()
  metrics['Жалобы на контент'] = countOpenContentReports()
  const person = (pid: string): Person => {
    const v = usersById.get(pid)
    return { id: pid, name: v?.name || 'Участник удалён', avatar: v?.avatar }
  }
  const socialUsersCount = people.filter(
    (a) => s.parties.some((p) => p.members.includes(a.id)) || Boolean(getActivePartnerId(a.id)),
  ).length
  metrics['Доля с партнёром или пати'] = ratio(socialUsersCount, people.length)
  metrics['K-factor'] = people.length
    ? partyInvitesAccepted +
      ' / ' +
      people.length +
      ' · ' +
      (partyInvitesAccepted / people.length).toFixed(2)
    : 'Нет данных'
  const wrOpen = getWeeklyReportOpenStats()
  metrics['Open rate отчётов'] = ratio(wrOpen.opened, wrOpen.generated)
  const hiddenContent = listAdminHiddenContent(s)
  metrics['Скрытый контент'] = hiddenContent.length
  Object.assign(metrics, pledgeMetrics(s,t))
  const all = gs.map((g) => ({
    pledge: g.commitmentMode === 'financial' ? projectPledgeForViewer(s,getPledgeRowByGoal(g.id),u) : undefined,
    ...g,
    author: { name: usersById.get(g.owner)?.name || '', id: g.owner },
    submissions: [],
    invite: undefined,
    appeal: undefined,
    audit: [],
  }))
  return {
    billing:billingOverview(s,t),
    people: people.map((a) => ({ id: a.id, name: a.name, login: a.login, blocked: a.blocked })),
    logs: s.logs.slice(0, 250),
    metrics,
    all,
    reports: listAdminReports(s, person),
    hiddenContent,
    experiments: getAdminExperiments(s, t),
    experimentExclusions: listAdminExperimentExclusions(s),
  }
}
