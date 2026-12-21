import { inviteUntil, reviewDeadline, type Data, type VisibleGoal } from '../shared.ts'

export type NextAction = {
  goal: VisibleGoal
  label: string
  until?: number
}

// Use only the current account's projections. Opening the card never submits a decision.
export function nextActions(d: Data, now: number): NextAction[] {
  if (d.me.demo || d.me.blocked) return []
  const actions: NextAction[] = []
  for (const goal of d.reviews) {
    if (goal.friend !== d.me.id || goal.owner === d.me.id) continue
    if (goal.status === 'appeal') {
      actions.push({ goal, label: 'Рассмотреть апелляцию' })
    } else if (goal.status === 'submitted' && goal.submissions.length) {
      const until = reviewDeadline(goal)
      if (until > now) actions.push({ goal, label: 'Проверить отчёт', until })
    }
  }
  for (const goal of d.mine) {
    if (goal.owner !== d.me.id) continue
    if (goal.status === 'submitted' && goal.requested && goal.due > now && goal.friend) {
      actions.push({ goal, label: 'Уточнить отчёт', until: goal.due })
      continue
    }
    if (
      !d.flags.invites ||
      goal.friend ||
      goal.commitmentMode === 'financial' ||
      (goal.autoWords && goal.status !== 'appeal') ||
      goal.verificationMethod === 'self' ||
      !['active', 'submitted', 'appeal'].includes(goal.status) ||
      (goal.status === 'active' && goal.due <= now)
    )
      continue
    if (goal.invite && now < inviteUntil(goal)) {
      actions.push({
        goal,
        label: goal.applicant ? 'Подтвердить проверяющего' : 'Пригласить друга',
        until: inviteUntil(goal),
      })
    } else if (
      !goal.invite &&
      (goal.fallback || goal.status === 'submitted' || goal.status === 'appeal')
    ) {
      actions.push({ goal, label: 'Выбрать проверяющего' })
    }
  }
  return actions.sort(
    (a, b) => (a.until ?? Infinity) - (b.until ?? Infinity) || a.goal.changed - b.goal.changed,
  )
}

export function alertDestination(state: Data, id: string) {
  const alert = state.alerts.find((item) => item.id === id)
  if (alert?.category === 'reports' || alert?.groupKey?.startsWith('weekly:')) {
    return { name: 'weeklyReport' } as const
  }
  const target = alert?.target
  if (
    target &&
    (state.mine.some((g) => g.id === target) || state.reviews.some((g) => g.id === target))
  ) {
    return { name: 'detail', id: target } as const
  }
  return { name: 'notifications', unavailable: !alert || Boolean(target) } as const
}
