import { createHash } from 'node:crypto'
import {
  day,
  type AdminExperimentExclusion,
  type AdminExperimentView,
  type ExperimentVariantStats,
} from '../shared.ts'
import { db, type Account, type Store } from './db.ts'

export const FEATURE_FLAGS = [
  'ff_normalized_store',
  'ff_privacy_v2',
  'ff_friends',
  'ff_invitations_v2',
  'ff_self_verify',
  'ff_party_v2',
  'ff_accountability_partner',
  'ff_challenges',
  'ff_streaks_v2',
  'ff_reactions',
  'ff_weekly_report',
  'ff_weekly_report_llm',
  'ff_notifications_v2',
  'ff_scheduler_v2',
  'ff_analytics_v2',
  'ff_blob_fs_storage',
  'ff_multi_party',
  'ff_pledge_p2p',
  'exp_social_onboarding',
] as const

export type FeatureFlagKey = (typeof FEATURE_FLAGS)[number]

const CLIENT_FLAG_KEYS: readonly FeatureFlagKey[] = [
  'ff_privacy_v2',
  'ff_friends',
  'ff_invitations_v2',
  'ff_self_verify',
  'ff_party_v2',
  'ff_accountability_partner',
  'ff_challenges',
  'ff_streaks_v2',
  'ff_reactions',
  'ff_weekly_report',
  'ff_notifications_v2',
  'ff_multi_party',
  'ff_pledge_p2p',
  'exp_social_onboarding',
]

export const PARTY_SCOPED_FLAGS = new Set<FeatureFlagKey>([
  'ff_party_v2',
  'ff_reactions',
  'ff_challenges',
])

export const OVERRIDABLE_FLAGS = new Set<FeatureFlagKey>([
  'ff_privacy_v2',
  'ff_friends',
  'ff_invitations_v2',
  'ff_self_verify',
  'ff_party_v2',
  'ff_accountability_partner',
  'ff_challenges',
  'ff_streaks_v2',
  'ff_reactions',
  'ff_weekly_report',
  'ff_weekly_report_llm',
  'ff_notifications_v2',
  'ff_multi_party',
  'ff_pledge_p2p',
  'exp_social_onboarding',
])

export const PILOT_READY_FLAGS: readonly FeatureFlagKey[] = [
  'ff_pledge_p2p',
  'ff_privacy_v2',
  'ff_friends',
  'ff_invitations_v2',
  'ff_self_verify',
  'ff_party_v2',
  'ff_accountability_partner',
  'ff_challenges',
  'ff_streaks_v2',
  'ff_reactions',
  'ff_weekly_report',
  'ff_notifications_v2',
  'ff_scheduler_v2',
  'ff_analytics_v2',
]

export const PILOT_DISABLED_FLAGS: readonly FeatureFlagKey[] = [
  'ff_multi_party',
  'ff_weekly_report_llm',
  'ff_normalized_store',
  'ff_blob_fs_storage',
]

export function getEnvExperimentExcludedUserIds(): Set<string> {
  const raw = process.env.ANT_EXPERIMENT_EXCLUDED_USER_IDS?.trim()
  if (!raw) return new Set()
  return new Set(
    raw
      .split(',')
      .map((x) => x.trim())
      .filter(Boolean),
  )
}

export function isStaffOrTestAccount(
  u: Pick<Account, 'id' | 'admin' | 'demo' | 'login'>,
  configuredExcludedIds?: ReadonlySet<string>,
): boolean {
  return Boolean(
    u.admin ||
    u.demo ||
    /^(test_|qa_|e2e_|smoke_|loaduser_)/i.test(u.login) ||
    configuredExcludedIds?.has(u.id),
  )
}

export function isFlagOverridable(key: FeatureFlagKey): boolean {
  return OVERRIDABLE_FLAGS.has(key)
}

export function getFlagBucketScope(key: FeatureFlagKey): 'user' | 'party' {
  return PARTY_SCOPED_FLAGS.has(key) ? 'party' : 'user'
}

interface FlagRow {
  enabled: number
  rollout_pct: number
  config_json: string | null
}

interface OverrideRow {
  user_id: string
  flag_key: string
  enabled: number
  variant: string | null
}

interface ExposureRow {
  experiment_id: string
  user_id: string
  variant: string
  unit_type: string
  unit_id: string
  is_override: number
  exposed_at: number
}

const stmtGetGlobalFlag = db.prepare(
  'SELECT enabled, rollout_pct, config_json FROM feature_flags WHERE key=?',
)
const stmtGetUserOverride = db.prepare(
  'SELECT user_id, flag_key, enabled, variant FROM user_feature_overrides WHERE user_id=? AND flag_key=?',
)
const stmtListOverridesForFlag = db.prepare(
  'SELECT user_id, flag_key, enabled, variant FROM user_feature_overrides WHERE flag_key=?',
)
const stmtUpsertFlag = db.prepare(
  'INSERT OR REPLACE INTO feature_flags(key, enabled, rollout_pct, config_json, updated_at) VALUES(?,?,?,?,?)',
)
const stmtUpsertUserOverride = db.prepare(
  'INSERT OR REPLACE INTO user_feature_overrides(user_id, flag_key, enabled, variant, updated_at) VALUES(?,?,?,?,?)',
)
const stmtDeleteUserOverride = db.prepare(
  'DELETE FROM user_feature_overrides WHERE user_id=? AND flag_key=?',
)
const stmtGetExposure = db.prepare(
  'SELECT experiment_id, user_id, variant, unit_type, unit_id, is_override, exposed_at FROM experiment_exposures WHERE experiment_id=? AND user_id=?',
)
const stmtUpsertExposure = db.prepare(`
  INSERT INTO experiment_exposures(experiment_id, user_id, variant, unit_type, unit_id, is_override, exposed_at)
  VALUES(?, ?, ?, ?, ?, 0, ?)
  ON CONFLICT(experiment_id, user_id) DO UPDATE SET
    variant=excluded.variant,
    unit_type=excluded.unit_type,
    unit_id=excluded.unit_id,
    exposed_at=excluded.exposed_at
  WHERE unit_id != excluded.unit_id
`)
const stmtListExposuresForFlag = db.prepare(
  'SELECT user_id, variant, unit_type, unit_id FROM experiment_exposures WHERE experiment_id=? AND is_override=0',
)
const stmtListPartyIdsForMember = db.prepare(
  'SELECT party_id FROM party_members WHERE user_id=? AND left_at IS NULL ORDER BY joined_at ASC LIMIT 1',
)
const stmtActivePartyMembers = db.prepare(
  'SELECT DISTINCT user_id FROM party_members WHERE left_at IS NULL',
)
const stmtListExperimentExclusions = db.prepare(
  'SELECT user_id, added_by, created_at FROM experiment_exclusions ORDER BY created_at DESC',
)
const stmtUpsertExperimentExclusion = db.prepare(
  'INSERT OR REPLACE INTO experiment_exclusions(user_id, added_by, created_at) VALUES(?,?,?)',
)
const stmtDeleteExperimentExclusion = db.prepare('DELETE FROM experiment_exclusions WHERE user_id=?')

function envFlagEnabled(key: FeatureFlagKey): boolean | undefined {
  const raw = process.env.ANT_FLAGS?.trim()
  if (!raw) return undefined
  if (raw === 'all') return true
  if (raw === 'none') return false
  const items = new Set(raw.split(',').map((x) => x.trim()))
  if (items.has('!' + key)) return false
  if (items.has(key) || items.has('all')) return true
  return undefined
}

function deterministicBucket(key: string, hashInput: string): number {
  const digest = createHash('sha256')
    .update(key + ':' + hashInput)
    .digest()
  return digest.readUInt32BE(0) % 100
}

function isDbManaged(row: FlagRow | undefined): boolean {
  if (!row?.config_json) return false
  try {
    return JSON.parse(row.config_json)?.managed === true
  } catch {
    return false
  }
}

function resolveGlobalConfig(key: FeatureFlagKey): { enabled: boolean; rolloutPct: number } {
  const envVal = envFlagEnabled(key)
  if (envVal === false) return { enabled: false, rolloutPct: 0 }
  const row = stmtGetGlobalFlag.get(key) as FlagRow | undefined
  if (isDbManaged(row) || envVal === undefined) {
    return {
      enabled: row?.enabled === 1,
      rolloutPct: Math.max(0, Math.min(100, Number(row?.rollout_pct ?? 0))),
    }
  }
  return { enabled: true, rolloutPct: 100 }
}

function resolvePartyId(userId: string, partyId?: string | null): string | null {
  if (partyId !== undefined) return partyId
  const row = stmtListPartyIdsForMember.get(userId) as { party_id: string } | undefined
  return row?.party_id ?? null
}

export interface FeatureEvalContext {
  userId?: string
  partyId?: string | null
  recordExposure?: boolean
  now?: number
}

export interface FeatureEvalResult {
  enabled: boolean
  variant: string | null
  isOverride: boolean
  bucketScope: 'user' | 'party'
}

export function evaluateFeatureFlag(
  key: FeatureFlagKey,
  ctx: FeatureEvalContext = {},
): FeatureEvalResult {
  const bucketScope = getFlagBucketScope(key)
  const global = resolveGlobalConfig(key)

  // Disabled global flag shuts down experiments, exposures, and manual overrides alike.
  if (!global.enabled) {
    return { enabled: false, variant: null, isOverride: false, bucketScope }
  }

  if (ctx.userId && isFlagOverridable(key)) {
    const override = stmtGetUserOverride.get(ctx.userId, key) as OverrideRow | undefined
    if (override) {
      const enabled = override.enabled === 1
      return {
        enabled,
        variant: override.variant || (enabled ? 'treatment' : 'control'),
        isOverride: true,
        bucketScope,
      }
    }
  }

  if (!ctx.userId) {
    const enabled = global.rolloutPct >= 100
    return { enabled, variant: enabled ? 'treatment' : 'control', isOverride: false, bucketScope }
  }

  if (global.rolloutPct <= 0) {
    return { enabled: false, variant: 'control', isOverride: false, bucketScope }
  }
  if (global.rolloutPct >= 100) {
    return { enabled: true, variant: 'treatment', isOverride: false, bucketScope }
  }

  const partyId = bucketScope === 'party' ? resolvePartyId(ctx.userId, ctx.partyId) : null
  const unitType: 'user' | 'party' = bucketScope === 'party' && partyId ? 'party' : 'user'
  const unitId = unitType === 'party' ? partyId! : ctx.userId
  const hashInput = unitType === 'party' ? 'party:' + unitId : unitId

  const existing = stmtGetExposure.get(key, ctx.userId) as ExposureRow | undefined
  if (existing && existing.is_override === 0 && existing.unit_id === unitId) {
    return {
      enabled: existing.variant === 'treatment',
      variant: existing.variant,
      isOverride: false,
      bucketScope,
    }
  }

  const bucket = deterministicBucket(key, hashInput)
  const variant = bucket < global.rolloutPct ? 'treatment' : 'control'
  if (ctx.recordExposure) {
    stmtUpsertExposure.run(key, ctx.userId, variant, unitType, unitId, ctx.now ?? Date.now())
  }
  return {
    enabled: variant === 'treatment',
    variant,
    isOverride: false,
    bucketScope,
  }
}

export function isFeatureEnabled(
  key: FeatureFlagKey,
  userId?: string,
  partyId?: string | null,
): boolean {
  return evaluateFeatureFlag(key, { userId, partyId }).enabled
}

export function getFeatureVariant(
  key: FeatureFlagKey,
  userId?: string,
  partyId?: string | null,
): string | null {
  const res = evaluateFeatureFlag(key, { userId, partyId })
  return res.enabled ? res.variant : res.variant === 'control' ? 'control' : null
}

export function setFeatureFlag(key: FeatureFlagKey, enabled: boolean, rolloutPct = enabled ? 100 : 0) {
  const pct = Math.max(0, Math.min(100, Math.trunc(rolloutPct)))
  stmtUpsertFlag.run(key, enabled ? 1 : 0, pct, JSON.stringify({ managed: true }), Date.now())
}

export function applyPilotFlagPreset() {
  for (const k of PILOT_READY_FLAGS) setFeatureFlag(k, true, 100)
  for (const k of PILOT_DISABLED_FLAGS) setFeatureFlag(k, false, 0)
  setFeatureFlag('exp_social_onboarding', true, 50)
  return {
    enabled: [...PILOT_READY_FLAGS],
    disabled: [...PILOT_DISABLED_FLAGS],
    experiments: [{ key: 'exp_social_onboarding', enabled: true, rolloutPct: 50 }],
  }
}

export function setUserFeatureOverride(
  userId: string,
  key: FeatureFlagKey,
  enabled: boolean | null,
  variant: string | null = null,
) {
  if (!isFlagOverridable(key)) {
    throw Object.assign(new Error('Этот флаг нельзя переопределить вручную'), {
      statusCode: 400,
      public: true,
    })
  }
  if (enabled === null) {
    stmtDeleteUserOverride.run(userId, key)
    return
  }
  stmtUpsertUserOverride.run(userId, key, enabled ? 1 : 0, variant, Date.now())
}

export function clientFeatures(
  userId?: string,
  opts?: { partyId?: string | null; recordExposure?: boolean; now?: number },
): Record<string, boolean> {
  const out: Record<string, boolean> = {}
  for (const k of CLIENT_FLAG_KEYS) {
    out[k] = evaluateFeatureFlag(k, {
      userId,
      partyId: opts?.partyId,
      recordExposure: opts?.recordExposure,
      now: opts?.now,
    }).enabled
  }
  return out
}

export function setExperimentExclusion(
  userId: string,
  excluded: boolean,
  addedBy?: string,
  now = Date.now(),
) {
  const cleanId = userId.trim()
  if (!cleanId || cleanId.length > 64) {
    throw Object.assign(new Error('Некорректный запрос'), { statusCode: 400, public: true })
  }
  if (excluded) stmtUpsertExperimentExclusion.run(cleanId, addedBy || null, now)
  else stmtDeleteExperimentExclusion.run(cleanId)
}

export function listAdminExperimentExclusions(s: Store): AdminExperimentExclusion[] {
  const usersById = new Map(s.users.map((u) => [u.id, u]))
  const envIds = getEnvExperimentExcludedUserIds()
  const dbRows = stmtListExperimentExclusions.all() as unknown as Array<{
    user_id: string
    added_by: string | null
    created_at: number
  }>
  const dbMap = new Map(dbRows.map((r) => [r.user_id, r]))
  const allIds = new Set<string>([...dbMap.keys(), ...envIds])
  const out: AdminExperimentExclusion[] = []
  for (const uid of allIds) {
    const row = dbMap.get(uid)
    const inEnv = envIds.has(uid)
    const u = usersById.get(uid)
    out.push({
      userId: uid,
      ...(u ? { userName: u.name, login: u.login } : {}),
      source: row && inEnv ? 'both' : row ? 'db' : 'env',
      ...(row?.added_by ? { addedBy: row.added_by } : {}),
      ...(row ? { createdAt: Number(row.created_at) } : {}),
    })
  }
  return out
}

function emptyVariantStats(): ExperimentVariantStats {
  return {
    users: 0,
    activated: 0,
    conversionRate: null,
    activated24h: 0,
    activation24hRate: null,
    partyJoined: 0,
    partyJoinRate: null,
    firstGoalCompleted: 0,
    firstGoalCompletionRate: null,
    dueGoals: 0,
    completedGoals: 0,
    completionRate: null,
  }
}

export function getAdminExperiments(s: Store, now = Date.now()): AdminExperimentView[] {
  const usersById = new Map(s.users.map((u) => [u.id, u]))
  const goalsByUser = new Map<string, Store['goals']>()
  for (const g of s.goals) {
    let list = goalsByUser.get(g.owner)
    if (!list) goalsByUser.set(g.owner, (list = []))
    list.push(g)
  }
  const partyMemberIds = new Set<string>(
    (stmtActivePartyMembers.all() as Array<{ user_id: string }>).map((r) => r.user_id),
  )
  for (const p of s.parties) {
    for (const mid of p.members) partyMemberIds.add(mid)
  }
  const configuredExcludedIds = getEnvExperimentExcludedUserIds()
  for (const row of stmtListExperimentExclusions.all() as Array<{ user_id: string }>) {
    configuredExcludedIds.add(row.user_id)
  }

  return FEATURE_FLAGS.filter((k) => k !== 'ff_normalized_store').map((key) => {
    const global = resolveGlobalConfig(key)
    const overridesRows = stmtListOverridesForFlag.all(key) as unknown as OverrideRow[]
    const overrideUserIds = new Set(overridesRows.map((r) => r.user_id))
    const exposures = stmtListExposuresForFlag.all(key) as unknown as Array<{
      user_id: string
      variant: string
    }>

    const controlUsers = new Set<string>()
    const treatmentUsers = new Set<string>()
    let excludedOverrides = 0
    let excludedStaffOrTest = 0

    for (const ex of exposures) {
      const userObj = usersById.get(ex.user_id)
      if (!userObj) continue
      if (overrideUserIds.has(ex.user_id)) {
        excludedOverrides++
        continue
      }
      if (isStaffOrTestAccount(userObj, configuredExcludedIds)) {
        excludedStaffOrTest++
        continue
      }
      if (ex.variant === 'treatment') treatmentUsers.add(ex.user_id)
      else controlUsers.add(ex.user_id)
    }

    // Count overrides without exposure rows as excluded as well if user still exists
    for (const uid of overrideUserIds) {
      if (usersById.has(uid) && !exposures.some((e) => e.user_id === uid)) {
        excludedOverrides++
      }
    }

    const calcStats = (uids: Set<string>): ExperimentVariantStats => {
      if (!uids.size) return emptyVariantStats()
      let activated = 0
      let activated24h = 0
      let partyJoined = 0
      let firstGoalCompleted = 0
      let dueGoals = 0
      let completedGoals = 0
      for (const uid of uids) {
        const userObj = usersById.get(uid)
        const gs = goalsByUser.get(uid) || []
        if (gs.length > 0) {
          activated++
          let firstGoal = gs[0]
          for (let i = 1; i < gs.length; i++) {
            if (gs[i].created < firstGoal.created) firstGoal = gs[i]
          }
          if (userObj && firstGoal.created <= userObj.created + day) {
            activated24h++
          }
          if (firstGoal.status === 'confirmed') {
            firstGoalCompleted++
          }
        }
        if (partyMemberIds.has(uid)) {
          partyJoined++
        }
        for (const g of gs) {
          if (g.due <= now && g.status !== 'void') {
            dueGoals++
            if (g.status === 'confirmed') completedGoals++
          }
        }
      }
      return {
        users: uids.size,
        activated,
        conversionRate: Math.round((100 * activated) / uids.size),
        activated24h,
        activation24hRate: Math.round((100 * activated24h) / uids.size),
        partyJoined,
        partyJoinRate: Math.round((100 * partyJoined) / uids.size),
        firstGoalCompleted,
        firstGoalCompletionRate: activated ? Math.round((100 * firstGoalCompleted) / activated) : null,
        dueGoals,
        completedGoals,
        completionRate: dueGoals ? Math.round((100 * completedGoals) / dueGoals) : null,
      }
    }

    const control = calcStats(controlUsers)
    const treatment = calcStats(treatmentUsers)

    return {
      key,
      enabled: global.enabled,
      rolloutPct: global.rolloutPct,
      overridable: isFlagOverridable(key),
      bucketScope: getFlagBucketScope(key),
      control,
      treatment,
      excludedOverrides,
      excludedStaffOrTest,
      preliminary: control.users < 30 || treatment.users < 30,
      overrides: overridesRows
        .filter((r) => usersById.has(r.user_id))
        .map((r) => ({
          userId: r.user_id,
          userName: usersById.get(r.user_id)?.name || r.user_id,
          enabled: r.enabled === 1,
          ...(r.variant ? { variant: r.variant } : {}),
        })),
    }
  })
}
