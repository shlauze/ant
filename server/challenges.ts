import { accessFor } from './membership.ts'
import { z } from 'zod'
import {
  categories,
  CHALLENGE_DURATIONS,
  CHALLENGE_TEMPLATES,
  dateKey,
  shiftDateKey,
  type ChallengeDuration,
  type ChallengeKind,
  type ChallengeLeaderboardEntry,
  type ChallengeStatus,
  type ChallengeView,
  type Goal,
  type Person,
  type PrivacySettings,
} from '../shared.ts'
import { audit, db, id, logEvent, type Account, type Party, type Store } from './db.ts'
import { canAppearInLeaderboard } from './policy.ts'
import { buildAccessContext, isBlockedBetween } from './social.ts'
import {
  applyChallengeStreakFreeze,
  getChallengeStreaksForChallenge,
  recordStreakActivity,
} from './streaks.ts'

function fail(ok: unknown, message = 'Действие недоступно', code = 400): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode: code, public: true })
}

export interface ChallengeDeps {
  notify: (
    s: Store,
    uid: string,
    body: string,
    g?: Goal,
    reminder?: boolean,
    at?: number,
    actor?: string,
  ) => void
}

export interface ChallengeRow {
  id: string
  creator_id: string
  party_id: string | null
  template_key: string | null
  title: string
  description: string
  category: string
  kind: ChallengeKind
  duration_days: number
  target_value: number | null
  unit: string | null
  max_freezes: number
  zone: string
  start_day_key: string
  end_day_key: string
  status: ChallengeStatus
  created_at: number
  resolved_at: number | null
}

interface ParticipantRow {
  challenge_id: string
  user_id: string
  completed_days: number
  total_value: number
  freezes_used: number
  status: 'active' | 'completed'
  joined_at: number
  completed_at: number | null
}

interface CheckinRow {
  id: string
  challenge_id: string
  user_id: string
  day_key: string
  kind: 'checkin' | 'freeze'
  value: number
  note: string | null
  created_at: number
}

const zoneSchema = z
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

const challengeCreateSchema = z
  .object({
    templateKey: z.string().trim().min(1).max(64).optional(),
    title: z.string().trim().min(1).max(100).optional(),
    description: z.string().trim().max(400).optional(),
    category: z.enum(categories).optional(),
    kind: z.enum(['daily_checkin', 'cumulative', 'party_team']).optional(),
    durationDays: z
      .number()
      .int()
      .min(2).max(90)
      .optional(),
    targetValue: z.number().positive().max(100000).optional(),
    unit: z.string().trim().min(1).max(20).optional(),
    maxFreezes: z.number().int().min(0).max(3).optional(),
    zone: zoneSchema.optional(),
  })
  .strict().refine(x=>x.durationDays===undefined || (CHALLENGE_DURATIONS as readonly number[]).includes(x.durationDays)||x.kind==='party_team')

const challengeCheckinSchema = z
  .object({
    id: z.string().trim().min(1).max(64),
    value: z.number().positive().max(100000).optional(),
    note: z.string().trim().max(300).optional(),
  })
  .strict()

const stmtGetChallenge = db.prepare('SELECT * FROM challenges WHERE id=?')
const stmtListActiveChallenges = db.prepare("SELECT * FROM challenges WHERE status='active'")
const stmtListVisibleChallenges = db.prepare(`
  SELECT DISTINCT c.*
  FROM challenges c
  LEFT JOIN challenge_participants cp ON cp.challenge_id = c.id AND cp.user_id = ?
  WHERE cp.user_id IS NOT NULL OR (? IS NOT NULL AND c.party_id = ?)
  ORDER BY c.created_at DESC
  LIMIT 20
`)
const stmtCountActiveUserChallenges = db.prepare(`
  SELECT COUNT(*) AS n
  FROM challenge_participants cp
  JOIN challenges c ON c.id = cp.challenge_id
  WHERE cp.user_id = ? AND c.status = 'active'
`)
const stmtInsertChallenge = db.prepare(`
  INSERT INTO challenges(
    id, creator_id, party_id, template_key, title, description, category, kind,
    duration_days, target_value, unit, max_freezes, zone, start_day_key, end_day_key,
    status, created_at, resolved_at
  ) VALUES(?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 'active', ?, NULL)
`)
const stmtResolveChallenge = db.prepare('UPDATE challenges SET status=?, resolved_at=? WHERE id=?')
const stmtInsertParticipant = db.prepare(`
  INSERT OR IGNORE INTO challenge_participants(
    challenge_id, user_id, completed_days, total_value, freezes_used, status, joined_at, completed_at
  ) VALUES(?, ?, 0, 0, 0, 'active', ?, NULL)
`)
const stmtGetParticipant = db.prepare(
  'SELECT * FROM challenge_participants WHERE challenge_id=? AND user_id=?',
)
const stmtListParticipants = db.prepare(
  'SELECT * FROM challenge_participants WHERE challenge_id=? ORDER BY joined_at ASC',
)
const stmtUpdateParticipantProgress = db.prepare(`
  UPDATE challenge_participants
  SET completed_days=?, total_value=?, status=?, completed_at=?
  WHERE challenge_id=? AND user_id=?
`)
const stmtIncrementFreeze = db.prepare(
  'UPDATE challenge_participants SET freezes_used = freezes_used + 1 WHERE challenge_id=? AND user_id=?',
)
const stmtGetCheckin = db.prepare(
  'SELECT * FROM challenge_checkins WHERE challenge_id=? AND user_id=? AND day_key=?',
)
const stmtInsertCheckin = db.prepare(`
  INSERT INTO challenge_checkins(id, challenge_id, user_id, day_key, kind, value, note, created_at)
  VALUES(?, ?, ?, ?, ?, ?, ?, ?)
`)
const stmtAddCheckinValue = db.prepare(
  'UPDATE challenge_checkins SET value = value + ?, note = COALESCE(?, note) WHERE id=?',
)

export function getChallengeById(challengeId: string): ChallengeRow | undefined {
  return stmtGetChallenge.get(challengeId) as ChallengeRow | undefined
}

export function isCumulativeChallenge(c: Pick<ChallengeRow, 'kind' | 'target_value'>): boolean {
  return c.kind === 'cumulative' || (c.kind === 'party_team' && (c.target_value ?? 0) > 0)
}

export function createChallenge(
  s: Store,
  u: Account,
  party: Party | undefined,
  raw: unknown,
  deps: ChallengeDeps,
  t = Date.now(),
): string {
  const payload = Object.fromEntries(
    Object.entries(raw as Record<string, unknown>).filter(([k]) => k !== 'action'),
  )
  const parsed = challengeCreateSchema.parse(payload)
  const tpl = parsed.templateKey
    ? CHALLENGE_TEMPLATES.find((x) => x.key === parsed.templateKey)
    : undefined
  if (parsed.templateKey) fail(tpl, 'Шаблон челленджа не найден', 404)

  const kind = parsed.kind ?? tpl?.kind ?? 'daily_checkin'
  const title = parsed.title ?? tpl?.title ?? ''
  fail(title.trim().length > 0, 'Укажите название челленджа')
  const description = parsed.description ?? tpl?.description ?? ''
  const category = parsed.category ?? tpl?.category ?? 'Личное'
  const durationDays = (parsed.durationDays ?? tpl?.durationDays ?? 7) as ChallengeDuration
  if (!(CHALLENGE_DURATIONS as readonly number[]).includes(durationDays)){
    fail(kind==='party_team' && party?.owner===u.id && accessFor(s,u,t).plan==='party','Нужны права владельца и ANT Party',403)
  }
  const targetValue = parsed.targetValue ?? tpl?.targetValue ?? null
  const unit = parsed.unit ?? tpl?.unit ?? null
  const maxFreezes = parsed.maxFreezes ?? tpl?.maxFreezes ?? 1
  const zone = parsed.zone ?? u.zone ?? 'Asia/Almaty'

  if (kind === 'party_team') fail(party, 'Для командного челленджа вступите в пати')
  if (kind === 'cumulative') fail(targetValue && targetValue > 0, 'Укажите целевое значение')

  const activeCount = Number((stmtCountActiveUserChallenges.get(u.id) as { n: number }).n)
  fail(activeCount < 5, 'Можно участвовать максимум в 5 активных челленджах')

  const startDayKey = dateKey(t, zone)
  const endDayKey = shiftDateKey(startDayKey, durationDays - 1)
  const challengeId = id()
  const partyId = kind === 'party_team' ? party!.id : null

  stmtInsertChallenge.run(
    challengeId,
    u.id,
    partyId,
    tpl?.key ?? null,
    title,
    description,
    category,
    kind,
    durationDays,
    targetValue,
    unit,
    maxFreezes,
    zone,
    startDayKey,
    endDayKey,
    t,
  )

  if (partyId && party) {
    for (const mid of party.members) {
      if (mid !== u.id && isBlockedBetween(u.id, mid)) continue
      stmtInsertParticipant.run(challengeId, mid, t)
      if (mid !== u.id) {
        deps.notify(
          s,
          mid,
          u.name + ' запустил(а) командный челлендж · ' + title,
          undefined,
          false,
          t,
          u.id,
        )
      }
    }
  } else {
    stmtInsertParticipant.run(challengeId, u.id, t)
  }

  audit(s, u.id, 'Создан челлендж', challengeId, title)
  logEvent(s, u.id, 'challenge_created', undefined, {
    challengeId,
    kind,
    durationDays,
    templateKey: tpl?.key ?? null,
    maxFreezes,
    partyId,
  })
  return challengeId
}

export function joinChallenge(
  s: Store,
  u: Account,
  challengeId: string,
  t = Date.now(),
  viaInvite = false,
) {
  const c = getChallengeById(challengeId)
  fail(c && c.status === 'active', 'Челлендж закрыт или не найден', 404)
  fail(!isBlockedBetween(u.id, c.creator_id), 'Челлендж недоступен', 403)
  const today = dateKey(t, u.zone || c.zone)
  fail(today <= c.end_day_key, 'Челлендж уже завершился')

  if (c.party_id) {
    const p = s.parties.find((x) => x.id === c.party_id && x.members.includes(u.id))
    fail(p, 'Командный челлендж доступен только участникам пати', 403)
  } else if (!viaInvite && u.id !== c.creator_id) {
    const ctx = buildAccessContext(s, u, c.creator_id)
    fail(
      ctx.isFriend || ctx.isPartner || ctx.sharesParty,
      'Вступить в личный челлендж можно только по приглашению',
      403,
    )
  }

  const existing = stmtGetParticipant.get(c.id, u.id) as ParticipantRow | undefined
  if (existing) return { alreadyJoined: true }

  const activeCount = Number((stmtCountActiveUserChallenges.get(u.id) as { n: number }).n)
  fail(activeCount < 5, 'Можно участвовать максимум в 5 активных челленджах')

  stmtInsertParticipant.run(c.id, u.id, t)
  logEvent(s, u.id, 'challenge_joined', undefined, { challengeId: c.id, kind: c.kind })
  return { alreadyJoined: false }
}

export function checkinChallenge(s: Store, u: Account, raw: unknown, t = Date.now()) {
  const parsed = challengeCheckinSchema.parse(
    Object.fromEntries(Object.entries(raw as Record<string, unknown>).filter(([k]) => k !== 'action')),
  )
  const c = getChallengeById(parsed.id)
  fail(c && c.status === 'active', 'Челлендж закрыт или не найден', 404)

  const part = stmtGetParticipant.get(c.id, u.id) as ParticipantRow | undefined
  fail(part, 'Сначала вступите в челлендж', 403)

  const zone = u.zone || c.zone
  const today = dateKey(t, zone)
  fail(today >= c.start_day_key && today <= c.end_day_key, 'Чек-ин доступен только в период челленджа')

  const existing = stmtGetCheckin.get(c.id, u.id, today) as CheckinRow | undefined
  const cumulative = isCumulativeChallenge(c)

  if (existing?.kind === 'freeze') {
    fail(false, 'Этот день уже отмечен заморозкой')
  }

  let nextCompletedDays = part.completed_days
  let nextTotalValue = part.total_value
  let addedValue = 1

  if (!cumulative) {
    fail(!existing, 'Сегодня чек-ин уже отмечен')
    stmtInsertCheckin.run(id(), c.id, u.id, today, 'checkin', 1, parsed.note ?? null, t)
    nextCompletedDays += 1
    nextTotalValue += 1
  } else {
    addedValue = parsed.value ?? 1
    if (existing) {
      stmtAddCheckinValue.run(addedValue, parsed.note ?? null, existing.id)
    } else {
      stmtInsertCheckin.run(id(), c.id, u.id, today, 'checkin', addedValue, parsed.note ?? null, t)
      nextCompletedDays += 1
    }
    nextTotalValue += addedValue
  }

  const reachedGoal = cumulative
    ? c.kind === 'party_team'
      ? false
      : c.target_value !== null && nextTotalValue >= c.target_value
    : nextCompletedDays >= c.duration_days
  const nextStatus = reachedGoal ? 'completed' : part.status
  const completedAt = nextStatus === 'completed' ? (part.completed_at ?? t) : null

  stmtUpdateParticipantProgress.run(
    nextCompletedDays,
    nextTotalValue,
    nextStatus,
    completedAt,
    c.id,
    u.id,
  )

  const challengeStreak = recordStreakActivity(s, u.id, zone, t, 'challenge', c.id)
  const overallStreak = recordStreakActivity(s, u.id, u.reporting || zone, t, 'overall', '')

  if (c.kind === 'party_team' && c.target_value !== null) {
    const allParts = stmtListParticipants.all(c.id) as unknown as ParticipantRow[]
    const teamTotal = allParts.reduce((sum, r) => sum + r.total_value, 0)
    if (teamTotal >= c.target_value) {
      stmtResolveChallenge.run('completed', t, c.id)
      logEvent(s, c.creator_id, 'challenge_completed', undefined, {
        challengeId: c.id,
        kind: c.kind,
        teamTotal,
      })
    }
  } else if (c.kind !== 'party_team' && nextStatus === 'completed') {
    const allParts = stmtListParticipants.all(c.id) as unknown as ParticipantRow[]
    if (allParts.length === 1) {
      stmtResolveChallenge.run('completed', t, c.id)
      logEvent(s, u.id, 'challenge_completed', undefined, { challengeId: c.id, kind: c.kind })
    }
  }

  logEvent(s, u.id, 'challenge_checkin', undefined, {
    challengeId: c.id,
    kind: c.kind,
    dayKey: today,
    value: addedValue,
    challengeStreak: challengeStreak.current,
    overallStreak: overallStreak.current,
  })
  return {
    challengeId: c.id,
    dayKey: today,
    completedDays: nextCompletedDays,
    totalValue: nextTotalValue,
    challengeStreak: challengeStreak.current,
    overallStreak: overallStreak.current,
  }
}

export function freezeChallengeDay(
  s: Store,
  u: Account,
  challengeId: string,
  preferredDay: 'today' | 'yesterday' | undefined,
  t = Date.now(),
) {
  const c = getChallengeById(challengeId)
  fail(c && c.status === 'active', 'Челлендж закрыт или не найден', 404)
  const part = stmtGetParticipant.get(c.id, u.id) as ParticipantRow | undefined
  fail(part, 'Сначала вступите в челлендж', 403)
  fail(part.freezes_used < c.max_freezes, 'Лимит заморозок в этом челлендже исчерпан')

  const zone = u.zone || c.zone
  const today = dateKey(t, zone)
  fail(
    today >= c.start_day_key && today <= c.end_day_key,
    'Заморозка доступна только в период челленджа',
  )

  const yesterday = shiftDateKey(today, -1)
  const canTryYesterday = yesterday >= c.start_day_key && !stmtGetCheckin.get(c.id, u.id, yesterday)
  const targetDay =
    preferredDay === 'yesterday'
      ? yesterday
      : preferredDay === 'today'
        ? today
        : canTryYesterday
          ? yesterday
          : today

  fail(targetDay >= c.start_day_key && targetDay <= c.end_day_key, 'Этот день вне периода челленджа')
  fail(!stmtGetCheckin.get(c.id, u.id, targetDay), 'Для выбранного дня уже есть отметка')

  stmtInsertCheckin.run(id(), c.id, u.id, targetDay, 'freeze', 0, null, t)
  stmtIncrementFreeze.run(c.id, u.id)
  applyChallengeStreakFreeze(u.id, c.id, targetDay, zone, t)

  audit(s, u.id, 'Использована заморозка челленджа', c.id, targetDay)
  logEvent(s, u.id, 'challenge_freeze_used', undefined, {
    challengeId: c.id,
    dayKey: targetDay,
    freezesUsed: part.freezes_used + 1,
  })
  return { challengeId: c.id, dayKey: targetDay, freezesUsed: part.freezes_used + 1 }
}

export function tickChallenges(s: Store, t = Date.now()): boolean {
  if (s.users.some((u) => u.demo)) return false
  const userIds = new Set(s.users.map((u) => u.id))
  const active = stmtListActiveChallenges.all() as unknown as ChallengeRow[]
  let dirty = false

  for (const c of active) {
    if (!userIds.has(c.creator_id)) continue
    const today = dateKey(t, c.zone)
    if (today <= c.end_day_key) continue

    const parts = stmtListParticipants.all(c.id) as unknown as ParticipantRow[]
    let nextStatus: 'completed' | 'expired' = 'expired'
    if (c.kind === 'party_team' && c.target_value) {
      const teamTotal = parts.reduce((sum, p) => sum + p.total_value, 0)
      if (teamTotal >= c.target_value) nextStatus = 'completed'
    } else if (parts.some((p) => p.status === 'completed')) {
      nextStatus = 'completed'
    }
    stmtResolveChallenge.run(nextStatus, t, c.id)
    logEvent(s, c.creator_id, 'challenge_' + nextStatus, undefined, { challengeId: c.id })
    dirty = true
  }
  return dirty
}

function pct(num: number, den: number): number {
  if (!den || den <= 0) return 0
  return Math.min(100, Math.round((100 * num) / den))
}

export function listChallengesForViewer(
  s: Store,
  u: Account,
  party: Party | undefined,
  personResolver: (uid: string) => Person,
  privacyMap: Map<string, PrivacySettings>,
  viewerRelations: { friends: Set<string>; blocked: Set<string> },
  viewerPartyIds: Set<string>,
  activePartnerId: string | null,
  challengeStreaks: Record<string, { current: number; best: number; freezesUsed: number }>,
  now = Date.now(),
): ChallengeView[] {
  const rows = stmtListVisibleChallenges.all(
    u.id,
    party?.id ?? null,
    party?.id ?? null,
  ) as unknown as ChallengeRow[]
  const today = dateKey(now, u.zone || 'Asia/Almaty')
  const userIds = new Set(s.users.map((x) => x.id))
  const out: ChallengeView[] = []

  for (const c of rows) {
    if (!userIds.has(c.creator_id) || viewerRelations.blocked.has(c.creator_id)) continue
    const parts = stmtListParticipants.all(c.id) as unknown as ParticipantRow[]
    const memberStreaks = getChallengeStreaksForChallenge(c.id, c.zone, now)
    const myRow = parts.find((p) => p.user_id === u.id)
    const cumulative = isCumulativeChallenge(c)
    const myDen = cumulative && c.target_value ? c.target_value : c.duration_days
    const myCheckin = stmtGetCheckin.get(c.id, u.id, today) as CheckinRow | undefined

    const leaderboard: ChallengeLeaderboardEntry[] = []
    let teamTotalValue = 0

    for (const p of parts) {
      teamTotalValue += p.total_value
      if (viewerRelations.blocked.has(p.user_id)) continue
      const ctx = buildAccessContext(s, u, p.user_id, {
        privacyMap,
        viewerRelations,
        viewerPartyIds,
        activePartnerId,
      })
      if (!canAppearInLeaderboard(ctx)) continue

      const progressPct = cumulative
        ? c.target_value
          ? pct(p.total_value, c.target_value)
          : pct(p.completed_days, c.duration_days)
        : pct(p.completed_days, c.duration_days)

      leaderboard.push({
        user: personResolver(p.user_id),
        completedDays: p.completed_days,
        totalValue: Number(p.total_value.toFixed(2)),
        progressPct,
        streak:
          p.user_id === u.id
            ? (challengeStreaks[c.id]?.current ?? 0)
            : (memberStreaks.get(p.user_id) ?? 0),
        ...(p.user_id === u.id
          ? { isSelf: true, ...(!ctx.ownerPrivacy.showInLeaderboards ? { hiddenFromOthers: true } : {}) }
          : {}),
      })
    }

    leaderboard.sort(
      (a, b) =>
        b.progressPct - a.progressPct ||
        b.totalValue - a.totalValue ||
        b.completedDays - a.completedDays ||
        b.streak - a.streak,
    )

    const myNum = cumulative && c.target_value ? (myRow?.total_value ?? 0) : (myRow?.completed_days ?? 0)
    const teamPct =
      c.kind === 'party_team' && c.target_value ? pct(teamTotalValue, c.target_value) : undefined

    out.push({
      id: c.id,
      creatorId: c.creator_id,
      ...(c.party_id ? { partyId: c.party_id } : {}),
      ...(c.template_key ? { templateKey: c.template_key } : {}),
      title: c.title,
      description: c.description,
      category: c.category,
      kind: c.kind,
      durationDays: c.duration_days as ChallengeDuration,
      ...(c.target_value ? { targetValue: c.target_value } : {}),
      ...(c.unit ? { unit: c.unit } : {}),
      maxFreezes: c.max_freezes,
      zone: c.zone,
      startDayKey: c.start_day_key,
      endDayKey: c.end_day_key,
      status: c.status,
      joined: Boolean(myRow),
      myCompletedDays: myRow?.completed_days ?? 0,
      myTotalValue: Number((myRow?.total_value ?? 0).toFixed(2)),
      myProgressPct: pct(myNum, myDen),
      myFreezesUsed: myRow?.freezes_used ?? 0,
      myStreak: challengeStreaks[c.id]?.current ?? 0,
      checkedInToday: myCheckin?.kind === 'checkin',
      frozenToday: myCheckin?.kind === 'freeze',
      ...(c.kind === 'party_team'
        ? { teamTotalValue: Number(teamTotalValue.toFixed(2)), teamProgressPct: teamPct }
        : {}),
      participantCount: parts.length,
      leaderboard,
    })
  }
  return out
}
