import { DatabaseSync } from 'node:sqlite'
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  createHmac,
  randomBytes,
  randomUUID,
  timingSafeEqual,
} from 'node:crypto'
import { mkdirSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import type {
  Alert,
  Controls,
  Goal,
  Member,
  Journal,
  FileInfo,
  NotificationCategory,
  NotificationPriority,
} from '../shared.ts'
import { runMigrations } from './migrations.ts'
import { allowedPilotEvent, safePostHogConfig } from './posthog-policy.ts'
export const directory = resolve(process.env.ANT_DATA || 'data')
mkdirSync(directory, { recursive: true, mode: 0o700 })
const configuredKey = process.env.ANT_KEY_FILE?.trim()
const keyPath = configuredKey ? resolve(configuredKey) : resolve(directory, 'secret.key')
mkdirSync(dirname(keyPath), { recursive: true, mode: 0o700 })
if (!existsSync(keyPath)) {
  try {
    writeFileSync(keyPath, randomBytes(32), { mode: 0o600, flag: 'wx' })
  } catch (e: any) {
    if (e?.code !== 'EEXIST') throw e
  }
}
const key = readFileSync(keyPath)
export const id = () => randomBytes(18).toString('base64url')
export const sha = (data: string | Buffer) => createHash('sha256').update(data).digest('hex')
export function signToken(value: string) {
  return createHmac('sha256', key).update(value).digest('base64url')
}
export function verifyToken(value: string, sig: string) {
  const expected = signToken(value)
  const a = Buffer.from(expected),
    b = Buffer.from(sig)
  return a.length === b.length && timingSafeEqual(a, b)
}
export function seal(b: Buffer, context: string) {
  const iv = randomBytes(12),
    c = createCipheriv('aes-256-gcm', key, iv)
  c.setAAD(Buffer.from(context))
  return Buffer.concat([iv, c.update(b), c.final(), c.getAuthTag()])
}
export function open(b: Buffer, context: string) {
  const c = createDecipheriv('aes-256-gcm', key, b.subarray(0, 12))
  c.setAAD(Buffer.from(context))
  c.setAuthTag(b.subarray(-16))
  return Buffer.concat([c.update(b.subarray(12, -16)), c.final()])
}
export const db = new DatabaseSync(resolve(directory, 'ant.sqlite'))
db.exec(`PRAGMA journal_mode=WAL; PRAGMA busy_timeout=5000; PRAGMA secure_delete=ON;
 CREATE TABLE IF NOT EXISTS spaces (id TEXT PRIMARY KEY, data BLOB NOT NULL, modified INTEGER);
 CREATE INDEX IF NOT EXISTS spaces_modified ON spaces(modified);
 CREATE TABLE IF NOT EXISTS sessions (hash TEXT PRIMARY KEY, space TEXT, uid TEXT, expires INTEGER);
 CREATE INDEX IF NOT EXISTS sessions_expires ON sessions(expires);
 CREATE INDEX IF NOT EXISTS sessions_space ON sessions(space);
 CREATE INDEX IF NOT EXISTS sessions_uid ON sessions(uid);
 CREATE TABLE IF NOT EXISTS receipts (key TEXT PRIMARY KEY, uid TEXT NOT NULL, fingerprint TEXT NOT NULL, result TEXT NOT NULL, expires INTEGER NOT NULL);
 CREATE INDEX IF NOT EXISTS receipts_expires ON receipts(expires);
 CREATE INDEX IF NOT EXISTS receipts_uid ON receipts(uid);
 CREATE TABLE IF NOT EXISTS dedup (key TEXT PRIMARY KEY, expires INTEGER);
 CREATE INDEX IF NOT EXISTS dedup_expires ON dedup(expires);
 CREATE TABLE IF NOT EXISTS files (id TEXT PRIMARY KEY, space TEXT, uid TEXT, at INTEGER, meta TEXT, digest TEXT, body BLOB, used INTEGER DEFAULT 0);
 CREATE INDEX IF NOT EXISTS file_hash ON files(space,digest);
 CREATE INDEX IF NOT EXISTS files_uid ON files(uid);
 CREATE INDEX IF NOT EXISTS files_used_at ON files(used,at);
 CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY, at INTEGER, name TEXT, uid TEXT, target TEXT, mode TEXT, category TEXT, source TEXT);
 CREATE INDEX IF NOT EXISTS events_user ON events(uid,at);
 CREATE INDEX IF NOT EXISTS events_at ON events(at);
 CREATE TABLE IF NOT EXISTS posthog_pilot_outbox (id TEXT PRIMARY KEY, at INTEGER NOT NULL, event TEXT NOT NULL, distinct_id TEXT NOT NULL);`)
runMigrations(db)
export interface Account extends Member {
  hash?: string
  alerts: Alert[]
}
export interface Party {
  id: string
  name: string
  owner: string
  members: string[]
  code: string
  expires: number
  likes: Record<string, string[]>
}
interface Job {
  uid: string
  at: number
  alert: string
  tries: number
  next: number
  dead?: boolean
  reminder: boolean
  category?: NotificationCategory
  priority?: NotificationPriority
}
export interface Store {
  telegramCodes?: import('./telegram-links.ts').ChatLink[]
  telegramChats?: Record<string,string>
  telegramTestAt?: Record<string,number>
  // Stored inside the existing encrypted, transactionally updated space.
  memberships?: Record<string,import('./membership.ts').Membership>
  users: Account[]
  goals: Goal[]
  parties: Party[]
  flags: Controls
  logs: Journal[]
  jobs: Job[]
}
export const empty = (): Store => ({
  users: [],
  goals: [],
  parties: [],
  flags: { activation: true, invites: true, reminders: true },
  logs: [],
  jobs: [],
})
const stmtLoad = db.prepare('SELECT data FROM spaces WHERE id=?')
const stmtSave = db.prepare('INSERT OR REPLACE INTO spaces VALUES(?,?,?)')
const stmtSpaceModified = db.prepare('SELECT modified FROM spaces WHERE id=?')
const stmtDataVersion = db.prepare('PRAGMA data_version')
const readCache = new Map<string, { dataVersion: number; modified: number; store: Store }>()
const lastSavedMod = new Map<string, number>()
const stmtFileDetails = db.prepare('SELECT meta FROM files WHERE id=? AND space=? AND uid=? AND used=0')
const stmtInsertEvent = db.prepare(
  'INSERT INTO events(at,name,uid,target,mode,category,source,props) VALUES(?,?,?,?,?,?,?,?)',
)
const stmtQueuePostHog = db.prepare(
  'INSERT INTO posthog_pilot_outbox(id,at,event,distinct_id) SELECT ?,?,?,? WHERE (SELECT COUNT(*) FROM posthog_pilot_outbox) < 1000',
)
export const stmtDeleteFile = db.prepare('DELETE FROM files WHERE id=?')
export const stmtCheckDigest = db.prepare(
  'SELECT 1 FROM files WHERE space=? AND used=1 AND digest=(SELECT digest FROM files WHERE id=?)',
)
export const stmtMarkFileUsed = db.prepare('UPDATE files SET used=1 WHERE id=?')
export const stmtAllEvents = db.prepare('SELECT uid, at, name FROM events')
export const deleteByUidStmts = ['files', 'sessions', 'events', 'receipts'].map((t) =>
  db.prepare('DELETE FROM ' + t + ' WHERE uid=?'),
)
const stmtDeletePrivacy = db.prepare('DELETE FROM user_privacy_settings WHERE user_id=?')
const stmtDeleteFriendships = db.prepare('DELETE FROM friendships WHERE user_a=? OR user_b=?')
const stmtDeleteInvitations = db.prepare('DELETE FROM invitations WHERE inviter_id=?')
const stmtDeleteRedemptions = db.prepare('DELETE FROM invitation_redemptions WHERE user_id=?')
const stmtDeleteOverrides = db.prepare('DELETE FROM user_feature_overrides WHERE user_id=?')
const stmtDeletePartyMembers = db.prepare('DELETE FROM party_members WHERE user_id=?')
const stmtDeleteGroupParticipants = db.prepare(
  'DELETE FROM group_commitment_participants WHERE user_id=?',
)
const stmtDeleteGroupNudges = db.prepare(
  'DELETE FROM group_nudges WHERE target_user_id=? OR nudged_by=?',
)
const stmtDeletePartnerships = db.prepare(
  'DELETE FROM accountability_partnerships WHERE user_a=? OR user_b=?',
)
const stmtDeleteChallengeParticipants = db.prepare('DELETE FROM challenge_participants WHERE user_id=?')
const stmtDeleteChallengeCheckins = db.prepare('DELETE FROM challenge_checkins WHERE user_id=?')
const stmtDeleteUserStreaks = db.prepare('DELETE FROM user_streaks WHERE user_id=?')
const stmtDeleteReactions = db.prepare('DELETE FROM reactions WHERE user_id=?')
const stmtDeleteContentReports = db.prepare(
  'DELETE FROM content_reports WHERE reporter_id=? OR target_owner_id=?',
)
const stmtDeleteWeeklyReports = db.prepare('DELETE FROM weekly_reports WHERE user_id=?')
const stmtDeleteNotificationPrefs = db.prepare('DELETE FROM user_notification_prefs WHERE user_id=?')
const stmtDeleteExperimentExposures = db.prepare('DELETE FROM experiment_exposures WHERE user_id=?')
const stmtDeleteExperimentExclusion = db.prepare('DELETE FROM experiment_exclusions WHERE user_id=?')
export function deleteUserFoundationData(uid: string) {
  // Account deletion removes receipt blobs and pledge records that identify either participant.
  db.prepare('DELETE FROM files WHERE id IN (SELECT receipt_file_id FROM goal_pledges WHERE owner_id=? OR recipient_user_id=?)').run(uid, uid)
  db.prepare('DELETE FROM pledge_ledger WHERE pledge_id IN (SELECT id FROM goal_pledges WHERE owner_id=? OR recipient_user_id=?) OR actor_id=?').run(uid, uid, uid)
  db.prepare('DELETE FROM goal_pledges WHERE owner_id=? OR recipient_user_id=?').run(uid, uid)
  db.prepare('UPDATE goal_pledges SET confirmed_by=NULL WHERE confirmed_by=?').run(uid)
  stmtDeletePrivacy.run(uid)
  stmtDeleteFriendships.run(uid, uid)
  stmtDeleteInvitations.run(uid)
  stmtDeleteRedemptions.run(uid)
  stmtDeleteOverrides.run(uid)
  stmtDeletePartyMembers.run(uid)
  stmtDeleteGroupParticipants.run(uid)
  stmtDeleteGroupNudges.run(uid, uid)
  stmtDeletePartnerships.run(uid, uid)
  stmtDeleteChallengeParticipants.run(uid)
  stmtDeleteChallengeCheckins.run(uid)
  stmtDeleteUserStreaks.run(uid)
  stmtDeleteReactions.run(uid)
  stmtDeleteContentReports.run(uid, uid)
  stmtDeleteWeeklyReports.run(uid)
  stmtDeleteNotificationPrefs.run(uid)
  stmtDeleteExperimentExposures.run(uid)
  stmtDeleteExperimentExclusion.run(uid)
}
export function load(space: string): Store {
  const row = stmtLoad.get(space)
  return row ? JSON.parse(open(Buffer.from(row.data as Uint8Array), space).toString()) : empty()
}
export function loadReadonly(space: string): Store {
  const dvRow = stmtDataVersion.get() as { data_version?: number } | undefined
  const dataVersion = Number(dvRow?.data_version ?? 0)
  const modRow = stmtSpaceModified.get(space) as { modified?: number } | undefined
  const modified = Number(modRow?.modified ?? -1)
  const cached = readCache.get(space)
  if (cached && cached.dataVersion === dataVersion && cached.modified === modified) {
    return cached.store
  }
  const store = load(space)
  if (readCache.size >= 32) {
    const oldest = readCache.keys().next().value
    if (oldest !== undefined) readCache.delete(oldest)
  }
  readCache.set(space, { dataVersion, modified, store })
  return store
}
export function save(space: string, s: Store) {
  const nextMod = Math.max(Date.now(), (lastSavedMod.get(space) || 0) + 1)
  lastSavedMod.set(space, nextMod)
  readCache.delete(space)
  stmtSave.run(space, seal(Buffer.from(JSON.stringify(s)), space), nextMod)
}
let txDepth = 0
let savepointSeq = 0
export function transaction<T>(cb: () => T): T {
  const depth = txDepth
  const sp = depth > 0 ? 'sp_' + ++savepointSeq : ''
  db.exec(depth === 0 ? 'BEGIN IMMEDIATE' : 'SAVEPOINT ' + sp)
  txDepth = depth + 1
  try {
    const value = cb()
    db.exec(depth === 0 ? 'COMMIT' : 'RELEASE SAVEPOINT ' + sp)
    return value
  } catch (e) {
    try {
      db.exec(depth === 0 ? 'ROLLBACK' : 'ROLLBACK TO SAVEPOINT ' + sp + '; RELEASE SAVEPOINT ' + sp)
    } catch {}
    throw e
  } finally {
    txDepth = depth
  }
}
export function fileDetails(fid: string, space: string, uid: string): FileInfo | undefined {
  const row = stmtFileDetails.get(fid, space, uid)
  if (row) return JSON.parse(open(Buffer.from(String(row.meta), 'base64'), fid).toString())
}
export function logEvent(
  s: Store,
  uid: string,
  name: string,
  g?: Goal,
  props?: Record<string, string | number | boolean | null | undefined>,
) {
  const u = s.users.find((a) => a.id === uid)
  if (!u || u.demo) return
  const serializedProps = props && Object.keys(props).length ? JSON.stringify(props) : null
  stmtInsertEvent.run(
    Date.now(),
    name,
    uid,
    g?.id || null,
    g?.mode || null,
    g?.category || null,
    u.source || null,
    serializedProps,
  )
  if (
    allowedPilotEvent(process.env.ANT_POSTHOG_MODE, u.login, name, Boolean(u.demo), u.id, process.env.ANT_POSTHOG_SMOKE_USER_IDS) &&
    safePostHogConfig(process.env.POSTHOG_PROJECT_TOKEN, process.env.POSTHOG_HOST || 'https://us.i.posthog.com')
  ) {
    // The outbox insertion is part of the same SQLite transaction as the local event.
    stmtQueuePostHog.run(randomUUID(), Date.now(), name, signToken('posthog-pilot:' + uid))
  }
}
export function audit(s: Store, actor: string, action: string, target: string, reason?: string) {
  s.logs.unshift({ at: Date.now(), actor, action, target, reason })
}
