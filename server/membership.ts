import { z } from 'zod'
import {
  PLAN_PRICES,
  TRIAL_DAYS,
  day,
  type PlanRequest,
  type Upgrade,
  type PlanAccess,
  type PlanAdmin,
} from '../shared.ts'
import { audit, id, logEvent, type Store, type Account } from './db.ts'
import { isStaffOrTestAccount, listAdminExperimentExclusions } from './flags.ts'

export interface Membership {
  trialUsed?: boolean
  startedTrialAt?: number
  period?: { plan: Upgrade; kind: 'trial' | 'paid'; until: number; price: number }
  request?: PlanRequest
  declined?: Upgrade
  lastOrder?: number
}
function ensure(ok: unknown, message: string, statusCode = 409): asserts ok {
  if (!ok) throw Object.assign(new Error(message), { statusCode, public: true })
}
const manual = () => (process.env.ANT_BILLING_MODE ?? 'manual') === 'manual'
export function accessFor(s: Store, u: Account, t: number): PlanAccess {
  const item = s.memberships?.[u.id]
  const period = item?.period
  const usable = !u.demo && !u.blocked
  const current = usable && period && period.until > t ? period : null
  return {
    plan: current?.plan ?? 'free',
    kind: current?.kind ?? 'free',
    ...(current ? { until: current.until } : {}),
    canTrial: usable && !item?.trialUsed && !current && !item?.request,
    canOrder:
      usable && manual() && !item?.request && (current?.kind !== 'paid' || current.until - t <= 7 * day),
    ...(item?.request ? { request: item.request } : {}),
    ...(item?.declined ? { declined: item.declined } : {}),
  }
}
export function addMonth(start: number) {
  // Product dates use UTC+5 (Almaty). Clamp the day at the end of the next month.
  const shift = 5 * 3600000
  const d = new Date(start + shift)
  const dayOfMonth = d.getUTCDate()
  d.setUTCMonth(d.getUTCMonth() + 2, 0)
  d.setUTCDate(Math.min(dayOfMonth, d.getUTCDate()))
  return d.getTime() - shift
}
const tier = z.enum(['pro', 'party'])
const command = z.discriminatedUnion('action', [
  z.object({ action: z.literal('startTrial'), plan: tier, accept: z.literal(true) }).strict(),
  z.object({ action: z.literal('stopTrial') }).strict(),
  z
    .object({
      action: z.literal('requestPlan'),
      plan: tier,
      price: z.number().int(),
      accept: z.literal(true),
    })
    .strict(),
  z.object({ action: z.literal('cancelPlanRequest'), id: z.string().min(1) }).strict(),
  z
    .object({
      action: z.literal('decidePlan'),
      user: z.string().min(1),
      id: z.string().min(1),
      decision: z.enum(['activate', 'decline']),
      price: z.number().int(),
      plan: tier,
      received: z.boolean(),
    })
    .strict(),
])
export function membershipAction(s: Store, u: Account, space: string, raw: unknown, t: number) {
  ensure(space === 'live' && !u.demo && !u.blocked, 'Нужен активный личный профиль', 403)
  const b = command.parse(raw)
  const records = (s.memberships ??= {})
  if (b.action === 'decidePlan') {
    ensure(u.admin && u.id !== b.user, 'Только для администратора', 403)
    const target = s.users.find((a) => a.id === b.user && !a.demo)
    const item = target && records[target.id]
    const order = item?.request
    ensure(
      target && item && order && order.id === b.id && order.plan === b.plan && order.price === b.price,
      'Заявка изменилась или закрыта',
    )
    if (b.decision === 'activate') {
      ensure(
        !target.blocked && manual() && b.received && b.price === PLAN_PRICES[b.plan],
        'Подтвердите получение точной суммы',
        403,
      )
      const current = accessFor(s, target, t)
      const paid = current.kind === 'paid'
      ensure(!paid || current.plan === order.plan, 'Дождитесь окончания тарифа')
      const start = paid ? current.until! : t
      const until = addMonth(start)
      item.period = { plan: order.plan, kind: 'paid', price: order.price, until }
      item.trialUsed = true
      delete item.declined
    } else {
      ensure(!b.received, 'Заявка изменилась или закрыта')
      item.declined = order.plan
    }
    delete item.request
    const ok = b.decision === 'activate'
    logEvent(s, target.id, ok ? 'plan_activated' : 'plan_declined', undefined, {
      plan: b.plan,
      price: b.price,
    })
    audit(
      s,
      u.id,
      ok ? 'Подписка подтверждена' : 'Заявка отклонена',
      target.id,
      order.id + ' · ' + b.plan + ' · ' + b.price + ' ₸',
    )
    return { target: target.id, body: ok ? 'Тариф подключён' : 'Заявка на тариф отклонена' }
  }
  const access = accessFor(s, u, t)
  const item = (records[u.id] ??= {})
  switch (b.action) {
    case 'startTrial':
      ensure(access.canTrial, 'Пробный период недоступен')
      item.startedTrialAt = t
      item.trialUsed = true
      item.period = { kind: 'trial', plan: b.plan, until: t + TRIAL_DAYS * day, price: 0 }
      logEvent(s, u.id, 'plan_trial_started', undefined, { plan: b.plan })
      break
    case 'stopTrial':
      ensure(access.kind === 'trial', 'Пробный период недоступен')
      delete item.period
      logEvent(s, u.id, 'plan_trial_stopped')
      break
    case 'requestPlan':
      ensure(access.canOrder && b.price === PLAN_PRICES[b.plan], 'Проверьте тариф и стоимость')
      ensure(access.kind !== 'paid' || access.plan === b.plan, 'Дождитесь окончания тарифа')
      ensure(!item.lastOrder || t - item.lastOrder >= 60000, 'Повторите через минуту', 429)
      item.lastOrder = t
      item.request = { id: id(), at: t, plan: b.plan, price: PLAN_PRICES[b.plan] }
      delete item.declined
      logEvent(s, u.id, 'plan_requested', undefined, { plan: b.plan })
      break
    case 'cancelPlanRequest':
      ensure(item.request && item.request.id === b.id, 'Заявка изменилась или закрыта')
      delete item.request
      logEvent(s, u.id, 'plan_request_cancelled')
      break
  }
}
export function billingOverview(s: Store, t: number): PlanAdmin {
  const a: PlanAdmin = {
    users: 0,
    trials: 0,
    trialUsers: 0,
    orders: 0,
    pro: 0,
    party: 0,
    mrr: 0,
    requests: [],
  }
  const excluded = new Set(listAdminExperimentExclusions(s).map((x) => x.userId))
  for (const u of s.users) {
    const record = s.memberships?.[u.id]
    if (record?.request) a.requests.push({ ...record.request, user: u.id, login: u.login, name: u.name })
    if (isStaffOrTestAccount(u, excluded) || u.blocked) continue
    a.users++
    if (record?.lastOrder) a.orders++
    if (record?.startedTrialAt !== undefined) a.trialUsers++
    const access = accessFor(s, u, t)
    if (access.kind === 'trial') a.trials++
    if (access.kind === 'paid' && access.plan !== 'free') {
      a[access.plan]++
      a.mrr += record!.period!.price
    }
  }
  a.requests.sort((x, y) => x.at - y.at)
  return a
}
