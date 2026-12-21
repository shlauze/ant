import { test, after } from 'node:test'
import { strict as assert } from 'node:assert'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { day, hour, wordCount } from '../shared.ts'
import type { Account } from '../server/db.ts'
const tmp = mkdtempSync(join(tmpdir(), 'ant-access-'))
process.env.ANT_DATA = tmp
process.env.ANT_FLAGS = 'all,!ff_multi_party'
process.env.ANT_BILLING_MODE = 'manual'
const { db, empty, save, load, id, transaction } = await import('../server/db.ts')
const { perform, view, adminView } = await import('../server/domain.ts')
const { addMonth, billingOverview, accessFor } = await import('../server/membership.ts')
const { insights } = await import('../server/insights.ts')
after(() => {
  db.close()
  rmSync(tmp, { recursive: true, force: true })
})
const t = Date.UTC(2026, 0, 31, 15, 30)
function make() {
  const s = empty()
  const [owner, other, admin] = (s.users = ['alex', 'beth', 'admin'].map(
    (login) =>
      ({
        id: id(),
        name: login,
        login,
        alerts: [],
        created: t,
        admin: login === 'admin',
        zone: 'Asia/Almaty',
        reporting: 'Asia/Almaty',
        quiet: '22:00',
        endQuiet: '07:00',
        reminders: true,
      }) as Account,
  ))
  const run = (u: Account, b: unknown, at = t) => transaction(() => perform(s, u, 'live', b, at))
  const trial = (plan = 'pro', u = owner) => run(u, { action: 'startTrial', plan, accept: true })
  const request = (at = t, plan = 'pro', price = 990, u = owner) =>
    run(u, { action: 'requestPlan', plan, price, accept: true }, at)
  const terms = {
    title: 'Write',
    result: 'Write a short note',
    proof: 'text',
    mode: 'social',
    category: 'Работа',
    shared: false,
    due: t + 2 * hour,
    zone: owner.zone,
  }
  const start = { action: 'activate', terms, accept: true, autoWords: 10 }
  return { s, owner, other, admin, run, trial, request, start, terms }
}
test('One explicit trial per account, server expiry and encrypted restart', () => {
  const { s, owner, other, trial, run } = make()
  assert.equal(view(s, owner, undefined, t).access?.plan, 'free')
  assert.equal(view(s, owner, undefined, t).insights, undefined)
  assert.throws(() => trial('coach'))
  assert.throws(() => run(owner, { action: 'startTrial', plan: 'party' }))
  assert.throws(() => perform(s, owner, 'demo', { action: 'startTrial', plan: 'pro', accept: true }, t))
  trial()
  assert.throws(() => trial('party'))
  assert.equal(billingOverview(s, t).mrr, 0)
  assert.equal(billingOverview(s, t).trials, 1)
  save('live', s)
  const restored = load('live')
  assert.equal(accessFor(restored, owner, t + 7 * day - 1).plan, 'pro')
  assert.equal(accessFor(restored, owner, t + 7 * day).plan, 'free')
  assert.equal(accessFor(restored, owner, t + 7 * day).canTrial, false)
  assert.equal(accessFor(restored, other, t).plan, 'free')
  assert.equal(view(restored, other, undefined, t).insights, undefined)
  run(owner, { action: 'stopTrial' })
  assert.throws(() => trial())
  assert.equal(billingOverview(s, t).trialUsers, 1)
})
test('Orders are not revenue. Approval requires a different administrator, explicit receipt and server price', () => {
  const { s, owner, other, admin, run, request } = make()
  assert.throws(() => request(t, 'party', 990))
  assert.throws(() => request(t, 'pro', 0))
  request()
  assert.throws(() => request())
  assert.equal(billingOverview(s, t).mrr, 0)
  const order = accessFor(s, owner, t).request!
  assert(!JSON.stringify(view(s, other, undefined, t)).includes(order.id))
  const decide = {
    action: 'decidePlan',
    plan: 'pro',
    price: 990,
    decision: 'activate',
    received: true,
    id: order.id,
    user: owner.id,
  }
  assert.throws(() => run(owner, decide))
  assert.throws(() => run(other, decide))
  assert.throws(() => run(admin, { ...decide, received: false }))
  assert.throws(() => run(admin, { ...decide, price: 1 }))
  assert.throws(() => run(admin, { ...decide, plan: 'party' }))
  assert.throws(() => adminView(s, other))
  assert.equal(adminView(s, admin).billing?.requests.length, 1)
  run(admin, decide)
  assert.throws(() => run(admin, decide))
  assert.equal(billingOverview(s, t).mrr, 990)
  assert.equal(billingOverview(s, t).users, 2)
  assert.equal(accessFor(s, owner, t).until, Date.UTC(2026, 1, 28, 15, 30))
  assert.equal(accessFor(s, owner, addMonth(t)).plan, 'free')
  assert.equal(billingOverview(s, addMonth(t)).mrr, 0)
  assert.throws(() => request(t + day))
  assert.throws(() => request(addMonth(t) - day, 'party', 2490))
  request(addMonth(t) - day)
  run(admin, { ...decide, id: accessFor(s, owner, addMonth(t) - day).request!.id }, addMonth(t) - day)
  assert.equal(accessFor(s, owner, addMonth(t)).until, addMonth(addMonth(t)))
  assert.equal(billingOverview(s, addMonth(t)).mrr, 990)
})
test('Cancellation, stale manual confirmations, blocked users, kill switch, privacy and deletion', () => {
  const { s, owner, other, admin, run, request, trial } = make()
  other.blocked = true
  assert.throws(() => trial('party', other))
  process.env.ANT_BILLING_MODE = 'trial'
  try {
    assert.throws(() => request())
  } finally {
    process.env.ANT_BILLING_MODE = 'manual'
  }
  request(t, 'party', 2490)
  const old = accessFor(s, owner, t).request!
  const reject = {
    action: 'decidePlan',
    id: old.id,
    user: owner.id,
    price: 2490,
    plan: 'party',
    received: false,
    decision: 'decline',
  }
  assert.throws(() => run(admin, { ...reject, user: other.id }))
  run(owner, { action: 'cancelPlanRequest', id: old.id })
  assert.throws(() => run(admin, reject))
  request(t + hour, 'party', 2490)
  const replacement = accessFor(s, owner, t + hour).request!
  assert.throws(() => run(admin, reject, t + hour))
  run(admin, { ...reject, id: replacement.id }, t + hour)
  assert.equal(accessFor(s, owner, t + hour).declined, 'party')
  assert.equal(billingOverview(s, t + hour).mrr, 0)
  request(t + 2 * hour, 'party', 2490)
  run(owner, { action: 'delete', accept: true }, t + 2 * hour + 1)
  assert.equal(s.memberships?.[owner.id], undefined)
  assert.equal(billingOverview(s, t + 3 * hour).requests.length, 0)
})
test('Text checks enforce the agreed word target and cannot settle P2P, approve images or fall back to self-check', () => {
  const { s, owner, other, run, trial, start, terms } = make()
  assert.throws(() => run(owner, start))
  trial()
  assert.throws(() => run(owner, { ...start, autoWords: 9 }))
  assert.throws(() => run(owner, { ...start, autoWords: 10.5 }))
  assert.throws(() => run(owner, { ...start, pledge: { amountKzt: 3000 } }))
  assert.throws(() => run(owner, { ...start, reviewerId: other.id }))
  assert.throws(() => run(owner, { ...start, terms: { ...terms, proof: 'photo' } }))
  assert.throws(() => run(owner, { ...start, terms: { ...terms, shared: true } }))
  run(owner, start)
  const g = s.goals[0]
  assert.equal(g.invite, undefined)
  const meta = { version: g.version, id: g.id }
  assert.throws(() => run(owner, { ...meta, action: 'selfVerify' }))
  assert.throws(() => run(owner, { ...meta, action: 'requestReviewer' }))
  assert.throws(() => run(owner, { ...meta, action: 'assignPartner' }))
  assert.throws(() => run(owner, { action: 'inviteCreate', kind: 'verify', targetId: g.id }))
  const submit = (text: string, at = t) =>
    run(owner, { ...meta, action: 'submit', report: { files: [], links: [], text } }, at)
  assert.throws(() => submit('не хватает слов'))
  assert.equal(g.status, 'active')
  assert.equal(wordCount('қазақ тілі — test-case ...'), 3)
  const text = 'один два три четыре пять шесть семь восемь девять десять'
  assert.throws(() => submit(text, terms.due + 1))
  run(owner, { action: 'stopTrial' })
  submit(text, terms.due)
  assert.equal(g.status, 'confirmed')
  assert.equal(g.verified, 'auto')
  assert.equal(g.acceptedAt, terms.due)
  assert.throws(() => submit(text, terms.due))
  assert.equal(view(s, owner, undefined, t).insights, undefined)
  run(owner, { action: 'activate', terms, accept: true })
  assert.equal(s.goals[0].verificationMethod, 'friend')
})
test('Only the Party owner can rename or set custom dates. Members participate on Free', () => {
  const { s, owner, other, run, trial } = make()
  run(owner, { action: 'party', name: 'Week One' })
  const p = s.parties[0]
  run(other, { action: 'enter', code: p.code })
  const rename = { action: 'partyRename', id: p.id, name: 'Week Two' }
  const challenge = {
    action: 'challengeCreate',
    title: 'Team walk',
    kind: 'party_team',
    durationDays: 10,
    targetValue: 100,
    unit: 'km',
  }
  assert.throws(() => run(owner, rename))
  assert.throws(() => run(owner, challenge))
  trial('party')
  run(owner, rename)
  assert.equal(p.name, 'Week Two')
  const cid = run(owner, challenge)
  assert.equal(view(s, other, undefined, t).challenges?.find((c) => c.id === cid)?.durationDays, 10)
  assert.equal(view(s, other, undefined, t).insights, undefined)
  run(other, { action: 'challengeCheckin', id: cid, value: 2 }, t + 1)
  assert.equal(view(s, owner, undefined, t + 1).insights?.team?.challenges, 1)
  trial('party', other)
  assert.throws(() => run(other, rename))
  assert.throws(() => run(other, challenge))
  assert.throws(() => run(owner, challenge, t + 7 * day))
  assert.throws(() => run(owner, { ...challenge, durationDays: 91 }))
})
test('Insights include final outcomes, use visible party posts only and exclude pending appeals', () => {
  const { s, owner, run, start, trial } = make()
  trial('party')
  run(owner, start)
  const g = s.goals[0]
  const d = view(s, owner, undefined, t)
  d.mine = [
    { ...g, author: owner },
    { ...g, id: 'done', author: owner, status: 'confirmed', due: t, acceptedAt: t - hour },
    { ...g, id: 'pending', author: owner, status: 'appeal' },
    {
      ...g,
      id: 'disputed',
      author: owner,
      status: 'failed',
      failedAt: t - 4 * day,
      commitmentMode: 'financial',
      outcome: 'rejected',
    },
    {
      ...g,
      id: 'fail',
      author: owner,
      status: 'failed',
      failedAt: t - 3 * day,
      changed: t - day,
      commitmentMode: 'financial',
    },
  ]
  const v = insights(d, t)!
  assert.deepEqual(v.recent, { done: 1, failed: 1 })
  assert.deepEqual(v.pledged, { done: 0, failed: 1 })
  assert.equal(v.leadMinutes, 60)
  assert.equal(v.next?.similar.done, 1)
  assert.equal(v.team, undefined)
})
