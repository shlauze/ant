import { db, transaction } from './db.ts'
import { safePostHogConfig, sendPilotEvents, type PilotEvent } from './posthog-policy.ts'
const select = db.prepare('SELECT id, at, event, distinct_id FROM posthog_pilot_outbox ORDER BY at, id LIMIT 20')
const remove = db.prepare('DELETE FROM posthog_pilot_outbox WHERE id=?')
let flushing = false
export async function flushPostHogPilot() {
  const token = process.env.POSTHOG_PROJECT_TOKEN
  const host = process.env.POSTHOG_HOST || 'https://us.i.posthog.com'
  if (flushing || process.env.ANT_POSTHOG_MODE !== 'test' || !token || !safePostHogConfig(token, host)) return
  flushing = true
  try {
    const rows = select.all() as unknown as PilotEvent[]
    if (!rows.length) return
    if (await sendPilotEvents(token, host, rows)) {
      transaction(() => { for (const row of rows) remove.run(row.id) })
    } else console.warn('ANT PostHog pilot batch deferred')
  } finally { flushing = false }
}
