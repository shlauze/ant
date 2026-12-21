import { day, hour, localTime, categories, type Goal, type Data, type PlanInsights } from '../shared.ts'

// Use completed outcomes only. Open reviews and cancellations are not failures.
function outcomes(items: { status: string }[]) {
  let done = 0,
    failed = 0
  for (const g of items) {
    if (g.status === 'confirmed') done++
    if (g.status === 'failed') failed++
  }
  return { done, failed }
}
function timeOfDay(g: Goal) {
  const [h, m] = localTime(g.due, g.zone).split(':').map(Number)
  return h + m / 60
}
// k-nearest neighbours on an individual's history, without report contents.
// Time of day wraps at midnight. Lead time is capped at the one-week product limit.
function nearest(current: Goal, history: Goal[]) {
  const h = timeOfDay(current)
  const scored = history
    .map((g) => {
      const distance = Math.abs(h - timeOfDay(g))
      const score =
        Number(g.category !== current.category) * 2 +
        Number(g.proof !== current.proof) +
        Math.min(distance, 24 - distance) / 12 +
        Math.min(1, Math.abs(g.due - g.created - (current.due - current.created)) / (7 * day))
      return { g, score }
    })
    .filter((x) => x.score <= 2)
    .sort((a, b) => a.score - b.score || b.g.due - a.g.due)
  return outcomes(scored.slice(0, 5).map((x) => x.g))
}
export function insights(data: Data, now: number): PlanInsights | undefined {
  const plan = data.access?.plan
  if (!plan || plan === 'free') return
  const history = data.mine.filter(
    (g) =>
      g.status === 'confirmed' ||
      (g.status === 'failed' &&
        g.pledge?.status !== 'awaiting_appeal' &&
        (g.resolved ||
          (!(g.commitmentMode === 'financial' && g.outcome === 'rejected') &&
            now >= (g.failedAt ?? g.due) + 2 * day))),
  )
  const finished = (g: Goal) => g.resolved ?? g.acceptedAt ?? g.failedAt ?? g.changed
  const recent = history.filter((g) => finished(g) > now - 30 * day && finished(g) <= now)
  const previous = history.filter((g) => finished(g) > now - 60 * day && finished(g) <= now - 30 * day)
  const lead = recent
    .filter((g) => g.status === 'confirmed' && g.acceptedAt !== undefined)
    .map((g) => Math.max(0, g.due - g.acceptedAt!))
    .sort((a, b) => a - b)
  const active = data.mine.filter((g) => g.status === 'active' && g.due >= now)
  const next = active.sort((a, b) => a.due - b.due)[0]
  const result: PlanInsights = {
    recent: outcomes(recent),
    previous: outcomes(previous),
    categories: categories.map((label) => ({
      label,
      ...outcomes(recent.filter((g) => g.category === label)),
    })),
    pledged: outcomes(recent.filter((g) => g.commitmentMode === 'financial')),
    personal: outcomes(recent.filter((g) => g.commitmentMode !== 'financial')),
    leadMinutes: lead.length
      ? Math.round(
          (lead[Math.floor((lead.length - 1) / 2)] + lead[Math.floor(lead.length / 2)]) /
            ((2 * hour) / 60),
        )
      : null,
    ...(next ? { next: { id: next.id, similar: nearest(next, history) } } : {}),
  }
  // Derive party totals strictly from the caller's privacy-filtered projections.
  const team = data.team
  if (plan === 'party' && team) {
    const feed = team.feed.filter((g) => g.changed > now - 30 * day && g.changed <= now)
    const groups = (data.groupCommitments ?? []).filter(
      (g) => g.partyId === team.id && g.createdAt > now - 30 * day,
    )
    result.team = {
      ...outcomes(feed),
      members: team.members.length,
      active: feed.filter((g) => ['active', 'paused', 'submitted', 'appeal'].includes(g.status)).length,
      contributors: new Set(feed.map((g) => g.author.id)).size,
      groupDone: groups.filter((g) => g.status === 'succeeded').length,
      groupTotal: groups.length,
      challenges: (data.challenges ?? []).filter((c) => c.partyId === team.id && c.status === 'active')
        .length,
    }
  }
  return result
}
