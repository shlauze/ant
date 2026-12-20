// Test-only PostHog policy. Real-user export stays disabled until privacy review.
const EVENTS = new Set([
  'onboarding_started', 'onboarding_completed', 'visit',
  'contract_activated', 'contract_completed', 'contract_failed', 'contract_cancelled',
  'evidence_submitted', 'party_created', 'invite_created', 'invite_accepted',
  'partner_confirmed', 'review_confirmed', 'review_rejected',
])
const HOSTS = new Set(['https://us.i.posthog.com', 'https://eu.i.posthog.com'])
export type PilotEvent = { id: string; at: number; event: string; distinct_id: string }
export function allowedPilotEvent(mode: string | undefined, login: string, name: string, demo = false, uid = '', configuredIds = '') {
  // Prefix alone is not proof of a synthetic account: a real user could choose it.
  const approved = configuredIds.split(',').map(x => x.trim()).filter(Boolean)
  return mode === 'test' && !demo && !!uid && approved.includes(uid) && /^smoke_[a-z0-9_]{1,32}$/i.test(login) && EVENTS.has(name)
}
export function safePostHogConfig(token: string | undefined, host: string | undefined) {
  return Boolean(token && /^phc_[a-zA-Z0-9_-]+$/.test(token) && host && HOSTS.has(host))
}
export async function sendPilotEvents(token: string, host: string, rows: PilotEvent[], fetcher: typeof fetch = fetch) {
  if (!safePostHogConfig(token, host) || rows.length < 1 || rows.length > 20) return false
  // Only explicitly built fields may leave ANT. Never pass event props, names, text, files, or account IDs.
  const batch = rows.filter(r => EVENTS.has(r.event)).map(r => ({
    event: 'ant_' + r.event,
    distinct_id: r.distinct_id,
    timestamp: new Date(r.at).toISOString(),
    uuid: r.id,
    properties: { $process_person_profile: false, environment: 'synthetic_pilot' },
  }))
  if (batch.length !== rows.length) return false
  try {
    const res = await fetcher(host + '/batch', {
      method: 'POST', headers: { 'content-type': 'application/json' }, redirect: 'error',
      signal: AbortSignal.timeout(5000), body: JSON.stringify({ api_key: token, batch }),
    })
    return res.ok
  } catch {
    return false
  }
}
