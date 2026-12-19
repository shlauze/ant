import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import {
  day,
  hour,
  nextDeadline,
  localTime,
  dateKey,
  shiftDateKey,
  zonedEpoch,
  type Alert,
  type Schedule,
} from '../shared.ts'
const dir = mkdtempSync(join(tmpdir(), 'ant-week-'))
process.env.ANT_DATA = dir
const { db, empty, save, load } = await import('../server/db.ts')
const { perform, tick } = await import('../server/domain.ts')
after(() => {
  db.close()
  rmSync(dir, { recursive: true, force: true })
})
const now = Date.parse('2026-12-18T11:00+05:00')
const zone = 'Asia/Almaty'
const repeat = { days: [1, 3, 5], time: '18:30' }
function fixture() {
  const s = empty()
  const u = {
    id: 'a',
    name: 'A',
    quiet: '23:00',
    endQuiet: '08:00',
    login: 'a',
    created: now,
    zone,
    reporting: zone,
    reminders: false,
    alerts: [] as Alert[],
    blocked: false,
  }
  const peer = { ...u, id: 'b', login: 'b', alerts: [] as Alert[] }
  s.users = [u, peer]
  const start = (r: Schedule = repeat, mode = 'free', due = nextDeadline(repeat, zone, now + hour)) =>
    perform(
      s,
      u,
      'live',
      {
        action: 'activate',
        accept: true,
        terms: {
          title: 'Weekly goal',
          result: 'Report',
          mode,
          proof: 'text',
          category: 'Спорт',
          shared: false,
          zone,
          repeat: r,
          due,
        },
      },
      now,
    )
  return { s, u, peer, start }
}
test('Selected weekdays, latest due inclusive, catch-up after restart and no duplicate occurrences', () => {
  const { s, start } = fixture()
  start()
  const g = s.goals[0]
  assert.equal(g.due, Date.parse('2026-12-18T18:30+05:00'))
  tick(s, g.due)
  assert.equal(s.goals.length, 1)
  save('test', s)
  const restored = load('test')
  const later = Date.parse('2026-12-24T18:30+05:00')
  tick(restored, later)
  tick(restored, later)
  assert.deepEqual(
    restored.goals.map((g) => dateKey(g.due, zone)),
    ['2026-12-25', '2026-12-23', '2026-12-21', '2026-12-18'],
  )
  assert.deepEqual(
    restored.goals.map((g) => g.status),
    ['active', 'failed', 'failed', 'failed'],
  )
  assert.equal(restored.goals.filter((g) => g.nextDue).length, 1)
  assert.equal(new Set(restored.goals.map((g) => g.id)).size, 4)
})
test('Reject invalid or mismatched schedule, count each series once', () => {
  const { start, s } = fixture()
  for (const days of [[], [0], [8], [1, 1], [1, 2.2], [2]])
    assert.throws(() => start({ ...repeat, days }))
  assert.throws(() => start({ ...repeat, time: '24:00' }))
  assert.throws(() => start(repeat, 'free', now + hour))
  start()
  start()
  start()
  tick(s, now + 10 * day)
  assert.throws(() => start())
})
test('Pending report, pause, skip, stop, access control and separate reports', () => {
  const { start, s, u, peer } = fixture()
  start(repeat, 'social')
  const g = s.goals[0]
  const act = (goal: typeof g, action: string, t: number, actor = u) =>
    perform(
      s,
      actor,
      'live',
      { action, id: goal.id, version: goal.version, report: { text: 'OK', files: [], links: [] } },
      t,
    )
  act(g, 'submit', now + 1)
  tick(s, g.original + 1)
  assert.equal(g.status, 'submitted')
  const next = s.goals[0]
  assert.equal(next.submissions.length, 0)
  assert(next.invite)
  assert.equal(next.friend, undefined)
  act(next, 'pause', g.original + 2)
  assert.notEqual(next.original, next.due)
  tick(s, next.original + 1)
  const wed = s.goals[0]
  assert.equal(dateKey(wed.due, zone), '2026-12-23')
  act(wed, 'cancel', next.original + 2)
  assert(wed.nextDue)
  tick(s, wed.due + 1)
  const fri = s.goals[0]
  assert.throws(() => act(fri, 'stopRepeat', wed.due + 2, peer))
  act(fri, 'stopRepeat', wed.due + 2)
  assert.equal(fri.status, 'active')
  assert.equal(fri.nextDue, undefined)
  tick(s, now + 30 * day)
  assert.equal(s.goals.length, 4)
})
test('Local time survives winter and summer time changes', () => {
  const tz = 'America/New_York'
  const every = { days: [1, 2, 3, 4, 5, 6, 7], time: '09:00' }
  for (const [date, hours] of [
    ['2026-03-07', 23],
    ['2026-10-31', 25],
  ] as const) {
    const a = nextDeadline(every, tz, Date.parse(date + 'T08:00Z'))
    const b = nextDeadline(every, tz, a + 1)
    assert.equal(b - a, hours * hour)
    assert.equal(localTime(b, tz), '09:00')
  }
})

test('Catch-up across >24h preserves invite on future social occurrence and skips blocked users', () => {
  const { start, s, u } = fixture()
  start(
    { days: [1, 5], time: '18:30' },
    'social',
    nextDeadline({ days: [1, 5], time: '18:30' }, zone, now + hour),
  )
  // Initial occurrence is Fri Dec 18 18:30. Next is Mon Dec 21 18:30, then Fri Dec 25 18:30.
  // Tick on Wed Dec 23 12:00 (>24h after Mon Dec 21 18:30): Fri Dec 25 occurrence MUST keep its invite!
  const wed = Date.parse('2026-12-23T12:00+05:00')
  tick(s, wed)
  const fri = s.goals[0]
  assert.equal(dateKey(fri.due, zone), '2026-12-25')
  assert.equal(fri.status, 'active')
  assert(fri.invite, 'future social catch-up occurrence should still have an active invite')
  assert.equal(fri.fallback, undefined)
  // Blocked user stops rolling future occurrences
  u.blocked = true
  const countBefore = s.goals.length
  tick(s, Date.parse('2026-12-26T12:00+05:00'))
  assert.equal(s.goals.length, countBefore)
})
test('zonedEpoch and shiftDateKey handle DST spring-forward and fall-back accurately', () => {
  const tz = 'America/New_York'
  assert.equal(shiftDateKey('2026-03-08', 1), '2026-03-09')
  assert.equal(shiftDateKey('2026-03-09', -1), '2026-03-08')
  // 02:30 on 2026-03-08 does not exist in America/New_York (spring forward 02:00 -> 03:00)
  assert.equal(zonedEpoch('2026-03-08', '02:30', tz), null)
  const valid = zonedEpoch('2026-03-08', '12:00', tz)
  assert(valid !== null && localTime(valid, tz) === '12:00')
})
