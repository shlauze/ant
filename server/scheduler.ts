import { db, id, transaction } from './db.ts'

export type JobPayload = Record<string, unknown>
export type JobHandler = (payload: JobPayload, attempt: number) => Promise<void> | void

export interface ScheduledJobRow {
  id: string
  dedupe_key: string
  job_type: string
  payload_json: string
  run_at: number
  locked_at: number | null
  attempts: number
  max_attempts: number
  last_error: string | null
  status: 'pending' | 'running' | 'done' | 'dead'
  created_at: number
  updated_at: number
}

const handlers = new Map<string, JobHandler>()

const stmtEnqueue = db.prepare(`
  INSERT OR IGNORE INTO scheduled_jobs(id, dedupe_key, job_type, payload_json, run_at, locked_at, attempts, max_attempts, last_error, status, created_at, updated_at)
  VALUES(?, ?, ?, ?, ?, NULL, 0, ?, NULL, 'pending', ?, ?)
`)
const stmtSelectDue = db.prepare(`
  SELECT * FROM scheduled_jobs
  WHERE (status='pending' AND run_at<=?) OR (status='running' AND locked_at<=?)
  ORDER BY run_at ASC
  LIMIT ?
`)
const stmtClaimJob = db.prepare(`
  UPDATE scheduled_jobs SET status='running', locked_at=?, updated_at=? WHERE id=?
`)
const stmtCompleteJob = db.prepare(`
  UPDATE scheduled_jobs SET status='done', locked_at=NULL, last_error=NULL, updated_at=? WHERE id=?
`)
const stmtRetryJob = db.prepare(`
  UPDATE scheduled_jobs SET status='pending', locked_at=NULL, attempts=?, run_at=?, last_error=?, updated_at=? WHERE id=?
`)
const stmtDeadJob = db.prepare(`
  UPDATE scheduled_jobs SET status='dead', locked_at=NULL, attempts=?, last_error=?, updated_at=? WHERE id=?
`)
const stmtByDedupe = db.prepare('SELECT * FROM scheduled_jobs WHERE dedupe_key=?')
const stmtJobStats = db.prepare('SELECT status, COUNT(*) AS n FROM scheduled_jobs GROUP BY status')
const stmtPurgeJobs = db.prepare(
  "DELETE FROM scheduled_jobs WHERE status IN ('done','dead') AND updated_at<?",
)

export function registerJobHandler(jobType: string, handler: JobHandler) {
  handlers.set(jobType, handler)
}

export function clearJobHandlers() {
  handlers.clear()
}

export function enqueueJob(opts: {
  dedupeKey: string
  jobType: string
  payload?: JobPayload
  runAt?: number
  maxAttempts?: number
  now?: number
}) {
  const now = opts.now ?? Date.now()
  const maxAttempts = Math.max(1, Math.min(20, Math.trunc(opts.maxAttempts ?? 5)))
  const runAt = Math.trunc(opts.runAt ?? now)
  const jobId = id()
  const res = stmtEnqueue.run(
    jobId,
    opts.dedupeKey,
    opts.jobType,
    JSON.stringify(opts.payload ?? {}),
    runAt,
    maxAttempts,
    now,
    now,
  )
  return { inserted: Number(res.changes) > 0, id: jobId }
}

export async function runDueJobs(opts?: {
  now?: number
  batchSize?: number
  baseBackoffMs?: number
  staleLockMs?: number
}) {
  const now = opts?.now ?? Date.now()
  const batchSize = Math.max(1, Math.min(100, opts?.batchSize ?? 25))
  const baseBackoffMs = Math.max(1, opts?.baseBackoffMs ?? 30000)
  const staleLockMs = Math.max(1000, opts?.staleLockMs ?? 120000)

  const claimed = transaction(() => {
    const due = stmtSelectDue.all(now, now - staleLockMs, batchSize) as unknown as ScheduledJobRow[]
    for (const j of due) stmtClaimJob.run(now, now, j.id)
    return due
  })

  let completed = 0,
    retried = 0,
    dead = 0

  for (const job of claimed) {
    const handler = handlers.get(job.job_type)
    try {
      if (!handler) throw new Error('Missing handler for ' + job.job_type)
      const payload = JSON.parse(job.payload_json) as JobPayload
      await handler(payload, job.attempts + 1)
      const doneAt = opts?.now ?? Date.now()
      stmtCompleteJob.run(doneAt, job.id)
      completed++
    } catch (e) {
      const nextAttempts = job.attempts + 1
      const errMsg = (e instanceof Error ? e.message : String(e)).slice(0, 400)
      const failAt = opts?.now ?? Date.now()
      if (nextAttempts >= job.max_attempts) {
        stmtDeadJob.run(nextAttempts, errMsg, failAt, job.id)
        dead++
      } else {
        const backoff = Math.min(6 * 3600000, baseBackoffMs * 2 ** job.attempts)
        stmtRetryJob.run(nextAttempts, failAt + backoff, errMsg, failAt, job.id)
        retried++
      }
    }
  }

  return { claimed: claimed.length, completed, retried, dead }
}

export function getJobByDedupeKey(dedupeKey: string): ScheduledJobRow | undefined {
  return stmtByDedupe.get(dedupeKey) as ScheduledJobRow | undefined
}

export function listJobStats() {
  const rows = stmtJobStats.all() as { status: string; n: number }[]
  return Object.fromEntries(rows.map((r) => [r.status, Number(r.n)]))
}

export function purgeOldJobs(now = Date.now(), retentionMs = 14 * 86400000) {
  return Number(stmtPurgeJobs.run(now - retentionMs).changes)
}
