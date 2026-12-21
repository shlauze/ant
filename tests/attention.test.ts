import assert from 'node:assert/strict'
import test from 'node:test'
import { day, hour, type Data, type VisibleGoal } from '../shared.ts'
import { alertDestination, nextActions } from '../src/attention.ts'

const now = 10 * day
const goal = (patch: Partial<VisibleGoal>) =>
  ({
    id: 'g',
    owner: 'me',
    created: now,
    changed: now,
    status: 'active',
    due: now + day,
    submissions: [],
    ...patch,
  }) as VisibleGoal
const state = (mine: VisibleGoal[] = [], reviews: VisibleGoal[] = []) =>
  ({ me: { id: 'me' }, mine, reviews, flags: { invites: true }, alerts: [] }) as unknown as Data
const report = goal({
  id: 'report',
  owner: 'peer',
  friend: 'me',
  status: 'submitted',
  assignedAt: now - hour,
  submissions: [{ at: now - 2 * hour, text: 'done', links: [], files: [] }],
})
test('home prioritizes invitations, reviews and appeals without a party', () => {
  const d = state(
    [goal({ invite: 'link', applicant: { id: 'peer' } as VisibleGoal['applicant'], due: now + hour })],
    [goal({ id: 'appeal', owner: 'other', friend: 'me', status: 'appeal' }), report],
  )
  assert.deepEqual(
    nextActions(d, now).map((a) => [a.label, a.until]),
    [
      ['Подтвердить проверяющего', now + hour],
      ['Проверить отчёт', now + day - hour],
      ['Рассмотреть апелляцию', undefined],
    ],
  )
  assert.equal(nextActions(d, now + day - hour).length, 1)
  d.me.demo = true
  assert.deepEqual(nextActions(d, now), [])
  d.me.demo = false
  d.me.blocked = true
  assert.deepEqual(nextActions(d, now), [])
})
test('a clarification has a submission deadline and replacement reviews need no new deadline', () => {
  const d = state([
    goal({ status: 'submitted', friend: 'peer', requested: true, due: now + hour }),
    goal({ id: 'b', status: 'submitted', fallback: 'expired', due: now - hour }),
  ])
  assert.deepEqual(
    nextActions(d, now).map((a) => a.label),
    ['Уточнить отчёт', 'Выбрать проверяющего'],
  )
  assert.equal(nextActions(d, now + hour).length, 1)
  d.flags.invites = false
  assert.equal(nextActions(d, now + hour).length, 0)
})
test('no invalid prompt for closed, expired, automatic, financial, or other accounts’ tasks', () => {
  const d = state(
    [
      goal({ invite: 'link', invitedAt: now - day }),
      goal({ invite: 'link', status: 'paused' }),
      goal({ invite: 'link', status: 'failed' }),
      goal({ invite: 'link', commitmentMode: 'financial' }),
      goal({ invite: 'link', autoWords: 50 }),
      goal({ invite: 'link', verificationMethod: 'self' }),
      goal({ invite: 'link', owner: 'other' }),
      goal({ invite: 'link', friend: 'peer' }),
    ],
    [
      { ...report, friend: 'other' },
      { ...report, owner: 'me' },
      { ...report, status: 'active' },
    ],
  )
  assert.deepEqual(nextActions(d, now), [])
  d.mine = [goal({ invite: 'link' })]
  assert.equal(nextActions(d, now)[0].label, 'Пригласить друга')
})
test('alert destinations respect current scope, missing targets and weekly summaries', () => {
  const d = state([goal({})], [report])
  d.alerts = ['report', 'g', 'closed'].map((target) => ({ id: target, body: '', at: now, target }))
  d.alerts.push(
    { id: 'week', groupKey: 'weekly:test', body: '', at: now },
    { id: 'plain', body: '', at: now },
  )
  for (const id of ['report', 'g']) assert.deepEqual(alertDestination(d, id), { name: 'detail', id })
  assert.deepEqual(alertDestination(d, 'week'), { name: 'weeklyReport' })
  assert.deepEqual(alertDestination(d, 'plain'), { name: 'notifications', unavailable: false })
  d.reviews = []
  for (const id of ['report', 'closed', 'unknown'])
    assert.deepEqual(alertDestination(d, id), { name: 'notifications', unavailable: true })
})
