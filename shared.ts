export const hour = 3600000,
  day = 24 * hour
export type Proof = 'text' | 'link' | 'photo' | 'pdf'
export const proofs = { text: 'Текст', link: 'Ссылка', photo: 'Фото', pdf: 'Файл PDF' }
export const states = {
  active: 'В работе',
  paused: 'На паузе',
  submitted: 'На проверке',
  confirmed: 'Выполнено',
  failed: 'Не выполнено',
  cancelled: 'Отменено',
  appeal: 'Апелляция',
  void: 'Аннулировано',
}
export type State = keyof typeof states
export const categories = ['Учёба', 'Работа', 'Спорт', 'Личное']
export interface Person {
  id: string
  name: string
  avatar?: number
}
export interface Member extends Person {
  login: string
  zone: string
  reporting: string
  quiet: string
  endQuiet: string
  reminders: boolean
  demo?: boolean
  admin?: boolean
  blocked?: boolean
  tg?: string
  bot?: boolean
  language?: 'RU' | 'EN' | 'KZ'
  created: number
  preference?: Mode
  obstacle?: string
  accepted?: number
  source?: string
  invitedBy?: string
}
export type Mode = 'free' | 'social'
export type CommitmentScope = 'solo' | 'party'
export type VerificationMethod = 'self' | 'friend' | 'admin' | 'ai' | 'integration' | 'auto'
export type CommitmentMode = 'free' | 'financial'
export type GroupSuccessPolicy = 'flexible' | 'all_or_nothing'
export type GroupSuccessMode = 'all_or_nothing' | 'min_n' | 'individual'
export type GroupCommitmentStatus = 'draft' | 'active' | 'succeeded' | 'failed' | 'cancelled'
export type GroupParticipantStatus = 'active' | 'submitted' | 'completed' | 'failed' | 'left'
export type Visibility = 'private' | 'partner' | 'friends' | 'party' | 'link'
export interface PrivacySettings {
  defaultVisibility: Visibility
  hideFailures: boolean
  hideTitles: boolean
  showInLeaderboards: boolean
  allowFriendRequests: boolean
}
export const DEFAULT_PRIVACY: PrivacySettings = {
  defaultVisibility: 'private',
  hideFailures: false,
  hideTitles: false,
  showInLeaderboards: true,
  allowFriendRequests: true,
}
export type InvitationKind = 'friend' | 'party' | 'partner' | 'group_commitment' | 'challenge' | 'verify'
export interface FriendItem extends Person {
  since: number
}
export interface FriendsState {
  accepted: FriendItem[]
  incoming: FriendItem[]
  outgoing: FriendItem[]
  blocked: Person[]
}
export interface InviteSummary {
  id: string
  code: string
  kind: InvitationKind
  targetId?: string
  maxUses: number
  usesCount: number
  expiresAt: number
  webUrl?: string
  deepLink?: string
}
export type Schedule = { days: number[]; time: string }
const dateFormatters = new Map<string, Intl.DateTimeFormat>()
const timeFormatters = new Map<string, Intl.DateTimeFormat>()
const zonedFormatters = new Map<string, Intl.DateTimeFormat>()
function cachedFormatter(
  cache: Map<string, Intl.DateTimeFormat>,
  locale: string,
  zone: string,
  options: Intl.DateTimeFormatOptions,
) {
  let fmt = cache.get(zone)
  if (!fmt) {
    if (cache.size > 128) cache.clear()
    fmt = new Intl.DateTimeFormat(locale, { ...options, timeZone: zone })
    cache.set(zone, fmt)
  }
  return fmt
}
function wallMs(epochMs: number, zone: string) {
  const parts = cachedFormatter(zonedFormatters, 'en-US', zone, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    second: '2-digit',
    hourCycle: 'h23',
  }).formatToParts(epochMs)
  let year = 0,
    month = 0,
    dayNum = 0,
    hh = 0,
    mm = 0,
    ss = 0
  for (const p of parts) {
    if (p.type === 'year') year = Number(p.value)
    else if (p.type === 'month') month = Number(p.value)
    else if (p.type === 'day') dayNum = Number(p.value)
    else if (p.type === 'hour') hh = Number(p.value)
    else if (p.type === 'minute') mm = Number(p.value)
    else if (p.type === 'second') ss = Number(p.value)
  }
  if (hh === 24) hh = 0
  return Date.UTC(year, month - 1, dayNum, hh, mm, ss)
}
function zoneOffset(epochMs: number, zone: string) {
  return wallMs(epochMs, zone) - epochMs
}
// Match Temporal's 'compatible' disambiguation across DST gaps and folds.
function resolveZonedDateTime(
  year: number,
  month: number,
  dayNum: number,
  hh: number,
  mm: number,
  zone: string,
) {
  const target = Date.UTC(year, month - 1, dayNum, hh, mm, 0)
  const guess = target - zoneOffset(target, zone)
  const offA = zoneOffset(guess - 3 * hour, zone)
  const offB = zoneOffset(guess + 3 * hour, zone)
  const tA = target - offA
  const tB = target - offB
  const okA = wallMs(tA, zone) === target
  const okB = wallMs(tB, zone) === target
  if (okA && okB) return Math.min(tA, tB)
  if (okA) return tA
  if (okB) return tB
  return tA
}
export function shiftDateKey(key: string, deltaDays: number) {
  const [y, m, d] = key.split('-').map(Number)
  return new Date(Date.UTC(y, m - 1, d + deltaDays)).toISOString().slice(0, 10)
}
export function zonedEpoch(dateStr: string, timeStr: string, zone: string): number | null {
  const dm = /^(\d{4})-(\d{2})-(\d{2})$/.exec(dateStr)
  const tm = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeStr)
  if (!dm || !tm) return null
  const ms = resolveZonedDateTime(
    Number(dm[1]),
    Number(dm[2]),
    Number(dm[3]),
    Number(tm[1]),
    Number(tm[2]),
    zone,
  )
  return dateKey(ms, zone) === dateStr && localTime(ms, zone) === timeStr ? ms : null
}
export function nextWallEpoch(timeStr: string, zone: string, afterMs: number): number {
  const tm = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(timeStr)
  if (!tm) return afterMs + 60000
  const hh = Number(tm[1]),
    mm = Number(tm[2])
  const [y, m, d] = dateKey(afterMs, zone).split('-').map(Number)
  for (let offset = 0; offset <= 2; offset++) {
    const base = new Date(Date.UTC(y, m - 1, d + offset))
    const ts = resolveZonedDateTime(
      base.getUTCFullYear(),
      base.getUTCMonth() + 1,
      base.getUTCDate(),
      hh,
      mm,
      zone,
    )
    if (ts > afterMs) return ts
  }
  return afterMs + 60000
}
// ISO weekdays 1–7. Resolve every occurrence in its original wall-clock zone, including DST.
export function nextDeadline(schedule: Schedule, zone: string, earliest: number) {
  const match = /^([01]\d|2[0-3]):([0-5]\d)$/.exec(schedule.time)
  if (!match || !schedule.days.length) throw new RangeError('Invalid weekly schedule')
  const hh = Number(match[1]),
    mm = Number(match[2])
  const [y, m, d] = dateKey(earliest, zone).split('-').map(Number)
  for (let offset = 0; offset <= 7; offset++) {
    const base = new Date(Date.UTC(y, m - 1, d + offset))
    const dow = base.getUTCDay() || 7
    if (!schedule.days.includes(dow)) continue
    const due = resolveZonedDateTime(
      base.getUTCFullYear(),
      base.getUTCMonth() + 1,
      base.getUTCDate(),
      hh,
      mm,
      zone,
    )
    if (due >= earliest) return due
  }
  throw new RangeError('Invalid weekly schedule')
}
export const PLEDGE_MIN_KZT = 100
export const PLEDGE_MAX_KZT = 20000
export const PLEDGE_CANCEL_MS = 15 * 60_000
export type PledgeBeneficiary = 'friend' | 'party' | 'charity'
export type PledgeStatus = 'committed' | 'awaiting_appeal' | 'due' | 'receipt_submitted' | 'settled' | 'released' | 'cancelled'
export const pledgeFunds = [
  {key:'dara',name:'Дара',url:'https://www.dara.kz/howtohelp/online-donation/'},
  {key:'ayala',name:'AYALA',url:'https://www.ayala.kz/ru/we-help-1/'},
] as const
export interface PledgeInput {
  reviewerId?: string
  amountKzt: number
  beneficiaryKind: PledgeBeneficiary
  recipientUserId?: string
  charityKey?: string
  accepted: boolean
}
export interface PledgeView {
  donationUrl?: string
  goalId: string
  ownerId: string
  ownerName: string
  version: number
  amountKzt: number
  currency: 'KZT'
  beneficiaryKind: PledgeBeneficiary
  recipientName: string
  status: PledgeStatus
  cancelUntil: number
  receiptFileId?: string
  canSubmitReceipt: boolean
  canConfirmReceipt: boolean
}
export interface UserPledgeSummary {
  activeKzt: number
  outstandingKzt: number
  settledKzt: number
  pending: PledgeView[]
}
export interface Terms {
  repeat?: Schedule
  title: string
  result: string
  category: string
  proof: Proof
  mode: Mode
  due: number
  zone: string
  shared: boolean
  visibility?: Visibility
  hideFailure?: boolean
  hideTitle?: boolean
}
export interface FileInfo {
  id: string
  name: string
  type: string
  size: number
}
export interface Submission {
  sample?: boolean
  at: number
  text: string
  links: string[]
  files: FileInfo[]
}
export interface Entry {
  at: number
  what: string
  by: string
  reason?: string
}
export interface Goal extends Terms {
  seriesId?: string
  nextDue?: number
  stopped?: boolean
  id: string
  owner: string
  created: number
  original: number
  status: State
  version: number
  changed: number
  invite?: string
  invitedAt?: number
  assignedAt?: number
  candidate?: string
  friend?: string
  fallback?: string
  pause?: number
  submissions: Submission[]
  reason?: string
  outcome?: 'missed' | 'rejected' | 'fraud'
  failedAt?: number
  leftAt?: number
  autoWords?: number
  verified?: 'self' | 'peer' | 'partner' | 'moderator' | 'auto'
  verifiedComment?: string
  scope?: CommitmentScope
  verificationMethod?: VerificationMethod
  commitmentMode?: CommitmentMode
  groupCommitmentId?: string
  acceptedAt?: number
  audit: Entry[]
  appeal?: Submission
  resolved?: number
  suspicious?: boolean
  requested?: boolean
  escalated?: number
  purged?: boolean
  policy: string
  group?: string
  notified?: string[]
}
export type VisibleGoal = Goal & {
  author: Person
  reviewer?: Person
  applicant?: Person
  titleMasked?: boolean
  pledge?: PledgeView
}
export type Team = {
  id: string
  name: string
  owner: string
  members: Person[]
  code?: string
  maxMembers?: number
  minMembers?: number
  closedAt?: number
  feed: Post[]
}
export interface GroupParticipantView {
  user: Person
  commitmentId?: string
  status: GroupParticipantStatus | 'unmarked'
  completedAt?: number
  leftAt?: number
  nudgedToday?: boolean
}
export interface GroupCommitmentView {
  id: string
  partyId: string
  creatorId: string
  title: string
  criteria: string
  proofType: Proof
  category: string
  dueAt: number
  zone: string
  successPolicy: GroupSuccessPolicy
  successMode: GroupSuccessMode
  minRequired?: number
  status: GroupCommitmentStatus
  createdAt: number
  activatedAt?: number
  resolvedAt?: number
  initialCount: number
  remainingCount: number
  completedCount: number
  leftCount: number
  remainingRate: number | null
  originalRate: number | null
  dropoutRate: number
  participants: GroupParticipantView[]
}
export interface PartnerRequestView {
  id: string
  user: Person
  direction: 'incoming' | 'outgoing'
  createdAt: number
}
export interface PartnershipState {
  active?: {
    id: string
    partner: Person
    since: number
    sharedCommitments: VisibleGoal[]
  }
  pending: PartnerRequestView[]
}
export type Post = {
  pendingSettlement?: boolean
  id: string
  title: string
  author: Person
  status: State
  changed: number
  count: number
  liked: boolean
}
export type NotificationCategory = 'reminders' | 'reactions' | 'reports' | 'party_activity' | 'system'
export type NotificationPriority = 'standard' | 'critical'
export interface NotificationPrefs {
  reminders: boolean
  reactions: boolean
  reports: boolean
  party_activity: boolean
}
export const DEFAULT_NOTIFICATION_PREFS: NotificationPrefs = {
  reminders: true,
  reactions: true,
  reports: true,
  party_activity: true,
}
export type Alert = {
  id: string
  at: number
  body: string
  target?: string
  read?: boolean
  actor?: string
  groupKey?: string
  category?: NotificationCategory
  priority?: NotificationPriority
}
export const CHALLENGE_DURATIONS = [7, 14, 21, 30] as const
export type ChallengeDuration = number
export type ChallengeKind = 'daily_checkin' | 'cumulative' | 'party_team'
export type ChallengeStatus = 'active' | 'completed' | 'expired'
export interface ChallengeTemplate {
  key: string
  title: string
  description: string
  category: string
  kind: ChallengeKind
  durationDays: ChallengeDuration
  targetValue?: number
  unit?: string
  maxFreezes: number
}
export const CHALLENGE_TEMPLATES: readonly ChallengeTemplate[] = [
  {
    key: 'tpl_focus_7',
    title: '7 дней фокуса утром',
    description: 'Один час ключевой задачи до проверки мессенджеров каждый день.',
    category: 'Личное',
    kind: 'daily_checkin',
    durationDays: 7,
    maxFreezes: 1,
  },
  {
    key: 'tpl_walk_14',
    title: '50 км шагов или бега',
    description: 'Накопительная дистанция за 14 дней в спокойном устойчивом темпе.',
    category: 'Спорт',
    kind: 'cumulative',
    durationDays: 14,
    targetValue: 50,
    unit: 'км',
    maxFreezes: 1,
  },
  {
    key: 'tpl_read_21',
    title: '300 страниц чтения',
    description: 'Регулярное чтение профильной или художественной книги за 21 день.',
    category: 'Учёба',
    kind: 'cumulative',
    durationDays: 21,
    targetValue: 300,
    unit: 'стр.',
    maxFreezes: 1,
  },
  {
    key: 'tpl_lang_30',
    title: '30 дней языка по 20 минут',
    description: 'Ежедневная практика казахского, английского или другого языка.',
    category: 'Учёба',
    kind: 'daily_checkin',
    durationDays: 30,
    maxFreezes: 1,
  },
  {
    key: 'tpl_deepwork_14',
    title: '2 часа глубокой работы в день',
    description: 'Фиксированный блок сосредоточенной работы без переключений.',
    category: 'Работа',
    kind: 'daily_checkin',
    durationDays: 14,
    maxFreezes: 1,
  },
  {
    key: 'tpl_party_sprint_7',
    title: 'Командный спринт: 7 дней шагов',
    description: 'Общая накопительная дистанция для всей пати за 7 дней.',
    category: 'Спорт',
    kind: 'party_team',
    durationDays: 7,
    targetValue: 70,
    unit: 'км',
    maxFreezes: 1,
  },
]
export interface ChallengeLeaderboardEntry {
  user: Person
  completedDays: number
  totalValue: number
  progressPct: number
  streak: number
  isSelf?: boolean
  hiddenFromOthers?: boolean
}
export interface ChallengeView {
  id: string
  creatorId: string
  partyId?: string
  templateKey?: string
  title: string
  description: string
  category: string
  kind: ChallengeKind
  durationDays: ChallengeDuration
  targetValue?: number
  unit?: string
  maxFreezes: number
  zone: string
  startDayKey: string
  endDayKey: string
  status: ChallengeStatus
  joined: boolean
  myCompletedDays: number
  myTotalValue: number
  myProgressPct: number
  myFreezesUsed: number
  myStreak: number
  checkedInToday: boolean
  frozenToday: boolean
  teamTotalValue?: number
  teamProgressPct?: number
  participantCount: number
  leaderboard: ChallengeLeaderboardEntry[]
}
export const STREAK_MILESTONES = [3, 7, 14, 30, 100] as const
export type StreakMilestone = (typeof STREAK_MILESTONES)[number]
export interface StreakStateView {
  current: number
  best: number
  lastDayKey?: string
  activeToday: boolean
  frozenToday: boolean
  weeklyFreezeAvailable: boolean
  canRescueYesterday: boolean
  freezeUsedWeek?: string
  pendingMilestone?: StreakMilestone
  celebratedMilestones: number[]
  nextMilestone: number | null
}
export interface StreaksSummary {
  overall: StreakStateView
  byChallenge: Record<string, { current: number; best: number; freezesUsed: number }>
}
export type ReactionTargetType = 'goal' | 'group_commitment' | 'challenge' | 'challenge_checkin'
export type ContentReportReason = 'spam' | 'abuse' | 'inappropriate' | 'other'
export const REACTION_CATALOG = [
  { code: 'fire', emoji: '🔥', label: 'Мощный темп!' },
  { code: 'clap', emoji: '👏', label: 'Так держать!' },
  { code: 'muscle', emoji: '💪', label: 'Вперёд к цели!' },
  { code: 'spark', emoji: '✨', label: 'Отличный шаг!' },
  { code: 'target', emoji: '🎯', label: 'Точно в цель!' },
  { code: 'salute', emoji: '🤝', label: 'Поддерживаю!' },
  { code: 'star', emoji: '⭐', label: 'Крутой прогресс!' },
] as const
export type ReactionCode = (typeof REACTION_CATALOG)[number]['code']
export interface ReactionSummary {
  total: number
  counts: Partial<Record<ReactionCode, number>>
  mine?: ReactionCode
}
export type WeeklyFailureReason = 'missed_deadline' | 'rejected' | 'violation' | 'other'
export interface WeeklyReportStats {
  weekKey: string
  prevWeekKey: string
  zone: string
  created: number
  completed: number
  failed: number
  completionRate: number | null
  prevCompletionRate: number | null
  deltaPct: number | null
  bestDay: { dayKey: string; weekday: string; count: number } | null
  topFailureReason: WeeklyFailureReason | null
  partyContribution: { groupCompleted: number; challengeCheckins: number; reactionsGiven: number }
  streak: { current: number; best: number }
}
export interface WeeklyReportView {
  id: string
  weekKey: string
  stats: WeeklyReportStats
  recommendations: string[]
  adviceSource: 'rule_based' | 'llm' | 'llm_fallback'
  insufficientData: boolean
  generatedAt: number
  openedAt?: number
  isPreview?: boolean
}
export interface AdminContentReport {
  id: string
  reporter: Person
  targetType: ReactionTargetType
  targetId: string
  targetOwner: Person
  targetTitle: string
  reason: ContentReportReason
  comment?: string
  status: 'open' | 'resolved' | 'dismissed'
  createdAt: number
  resolvedAt?: number
  reviewedBy?: string
  resolutionNote?: string
  isHidden: boolean
}
export interface AdminHiddenContent {
  targetType: ReactionTargetType
  targetId: string
  targetTitle: string
  reason: string
  hiddenBy: string
  hiddenAt: number
}
export interface ExperimentVariantStats {
  users: number
  activated: number
  conversionRate: number | null
  activated24h: number
  activation24hRate: number | null
  partyJoined: number
  partyJoinRate: number | null
  firstGoalCompleted: number
  firstGoalCompletionRate: number | null
  dueGoals: number
  completedGoals: number
  completionRate: number | null
}
export interface AdminExperimentView {
  key: string
  enabled: boolean
  rolloutPct: number
  overridable: boolean
  bucketScope: 'user' | 'party'
  control: ExperimentVariantStats
  treatment: ExperimentVariantStats
  excludedOverrides: number
  excludedStaffOrTest: number
  preliminary: boolean
  overrides: Array<{ userId: string; userName: string; enabled: boolean; variant?: string }>
}
export interface AdminExperimentExclusion {
  userId: string
  userName?: string
  login?: string
  source: 'env' | 'db' | 'both'
  addedBy?: string
  createdAt?: number
}
export type Controls = { activation: boolean; invites: boolean; reminders: boolean }
export type Journal = { at: number; action: string; actor: string; target: string; reason?: string }
export const PLAN_PRICES = { free: 0, pro: 990, party: 2490 } as const
export type Plan = keyof typeof PLAN_PRICES
export type Upgrade = Exclude<Plan,'free'>
export const TRIAL_DAYS = 7
export interface PlanRequest {
  id: string
  plan: Upgrade
  price: number
  at: number
}
export interface PlanAccess {
  plan: Plan
  kind: 'free'|'trial'|'paid'
  until?: number
  canTrial: boolean
  request?: PlanRequest
  canOrder: boolean
  declined?: Upgrade
}
export type Performance = {done:number, failed:number}
export type PlanInsights = {
  recent:Performance
  previous:Performance
  categories: Array<Performance & {label:string}>
  personal:Performance
  pledged:Performance
  leadMinutes: number | null
  next?:{id:string,similar:Performance}
  team?: Performance & { members:number,active:number,contributors:number,groupDone:number,groupTotal:number, challenges:number }
}
export interface PlanAdmin {
  users: number
  trials: number
  trialUsers: number
  orders: number
  pro:number
  party:number
  mrr:number
  requests: (PlanRequest & { name:string, login:string, user:string })[]
}
export function wordCount(text:string) {
  return text.normalize('NFC').match(/[\p{L}\p{N}][\p{L}\p{M}\p{N}]*(?:[-’'][\p{L}\p{N}]+)*/gu)?.length ?? 0
}
export type Data = {
  access?: PlanAccess
  insights?: PlanInsights
  me: Member
  mine: VisibleGoal[]
  reviews: VisibleGoal[]
  team?: Team
  alerts: Alert[]
  flags: Controls
  features?: Record<string, boolean>
  privacy?: PrivacySettings
  friends?: FriendsState
  invitations?: InviteSummary[]
  groupCommitments?: GroupCommitmentView[]
  partner?: PartnershipState
  challenges?: ChallengeView[]
  streaks?: StreaksSummary
  reactions?: Record<string, ReactionSummary>
  reportedTargets?: string[]
  weeklyReport?: WeeklyReportView
  notificationPrefs?: NotificationPrefs
  pledgeSummary?: UserPledgeSummary
  pledgeReviews?: PledgeView[]
  pending?: {
    kind: 'group' | 'friend' | 'user_friend' | 'partner' | 'challenge' | 'group_commitment'
    name: string
    terms?: string
    code: string
    inviterName?: string
    targetId?: string
    partyId?: string
  }
  botName?: string
  telegramBot?: string
  googleClientId?: string
  pushVapidPublicKey?: string
  now: number
  installUrl?: string
}
export type AdminData = {
  billing?: PlanAdmin
  people: (Person & { blocked?: boolean; login: string })[]
  all: VisibleGoal[]
  logs: Journal[]
  metrics: Record<string, string | number>
  reports?: AdminContentReport[]
  hiddenContent?: AdminHiddenContent[]
  experiments?: AdminExperimentView[]
  experimentExclusions?: AdminExperimentExclusion[]
}
export function isOpen(g: Goal) {
  return ['active', 'paused', 'submitted', 'appeal'].includes(g.status)
}
export function reviewDeadline(g: Goal) {
  return Math.max(g.submissions[0].at, g.assignedAt ?? 0) + day
}
export function inviteUntil(g: Goal) {
  const expiry = (g.invitedAt ?? g.created) + day
  return g.status === 'submitted' || g.status === 'appeal' ? expiry : Math.min(expiry, g.due)
}
export function dateKey(time: number, zone: string) {
  const parts = cachedFormatter(dateFormatters, 'en', zone, {
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  }).formatToParts(time)
  let year = '',
    month = '',
    dayNum = ''
  for (const p of parts) {
    if (p.type === 'year') year = p.value
    else if (p.type === 'month') month = p.value
    else if (p.type === 'day') dayNum = p.value
  }
  return year + '-' + month + '-' + dayNum
}
export function localTime(t: number, zone: string) {
  return cachedFormatter(timeFormatters, 'ru', zone, {
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  }).format(t)
}
export function week(t: number) {
  const d = new Date(dateKey(t, 'Asia/Almaty'))
  return new Date(+d - ((d.getUTCDay() + 6) % 7) * day).toISOString().slice(0, 10)
}
export function rangeDays(start: string, end: string) {
  return Math.round((Date.parse(end) - Date.parse(start)) / day)
}
export function stats(all: Goal[], tz: string, t: number) {
  const success = (g: Goal) => g.status === 'confirmed' && !!g.acceptedAt && g.acceptedAt <= g.due
  const pending = (g: Goal) =>
    isOpen(g) || (g.status === 'failed' && !g.resolved && t < (g.failedAt || 0) + 2 * day)
  const current = dateKey(t, tz),
    currentMs = Date.parse(current),
    currentWeek = week(t)
  const dueKeys = new Map<string, string>()
  const due: Goal[] = [],
    recent: Goal[] = []
  let active = 0,
    done = 0,
    pauses = 0,
    wvc = 0,
    dueOk = 0,
    duePending = 0,
    original = 0,
    recentOk = 0,
    recentSubmitted = 0,
    recentHasPending = false
  for (const g of all) {
    const isOk = success(g)
    if (isOpen(g)) active++
    if (isOk) {
      done++
      if (week(g.acceptedAt!) === currentWeek) wvc++
    }
    if (g.pause) pauses++
    if (g.status !== 'void' && g.due <= t) {
      due.push(g)
      const k = dateKey(g.due, tz)
      dueKeys.set(g.id, k)
      const isPend = pending(g)
      if (isOk) {
        dueOk++
        if (g.acceptedAt! <= g.original) original++
      }
      if (isPend) duePending++
      if (Math.round((currentMs - Date.parse(k)) / day) < 28) {
        recent.push(g)
        if (isOk) recentOk++
        if (g.submissions.length) recentSubmitted++
        if (isPend) recentHasPending = true
      }
    }
  }
  const series = (gs: Goal[]) => {
    const map = new Map<string, Goal[]>()
    for (const g of gs) {
      const k = dueKeys.get(g.id) ?? dateKey(g.due, tz)
      let bucket = map.get(k)
      if (!bucket) map.set(k, (bucket = []))
      bucket.push(g)
    }
    let streak = 0,
      best = 0,
      good = 0,
      pendingDay = false
    for (const k of [...map.keys()].sort()) {
      const items = map.get(k)!
      if (items.every(success)) {
        streak = pendingDay ? 1 : streak + 1
        if (streak > best) best = streak
        pendingDay = false
        good++
      } else if (items.some((g) => !success(g) && !pending(g))) {
        streak = 0
        pendingDay = false
      } else pendingDay = true
    }
    return { streak, best, regular: good / (map.size || 1) }
  }
  const dueSeries = series(due)
  const score =
    recent.length < 5 || recentHasPending
      ? null
      : Math.round(
          (70 * recentOk) / recent.length +
            20 * series(recent).regular +
            (10 * recentOk) / (recentSubmitted || 1),
        )
  return {
    active,
    done,
    rate: due.length ? Math.round((100 * dueOk) / due.length) : null,
    streak: dueSeries.streak,
    bestStreak: dueSeries.best,
    score,
    n: due.length,
    pending: duePending,
    timely: dueOk,
    original,
    pauses,
    wvc,
  }
}
