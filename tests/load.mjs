import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const CONCURRENT_USERS = 1000
const PARTY_SIZE = 8
const dir = mkdtempSync(join(tmpdir(), 'ant-load-'))

process.env.ANT_DATA = dir
process.env.ANT_FLAGS = 'all,!ff_multi_party'

const { db, empty, save, sha, id } = await import('../server/db.ts')
const { day, hour } = await import('../shared.ts')

const now = Date.now()
const s = empty()
const virtualUsers = []

db.exec('BEGIN IMMEDIATE')
try {
  const stmtParty = db.prepare(
    'INSERT INTO parties(id, name, owner_id, max_members, closed_at, created_at) VALUES(?, ?, ?, 8, NULL, ?)',
  )
  const stmtMember = db.prepare(
    'INSERT INTO party_members(party_id, user_id, role, joined_at, left_at) VALUES(?, ?, ?, ?, NULL)',
  )
  const stmtSession = db.prepare("INSERT INTO sessions VALUES(?, 'live', ?, ?)")

  for (let i = 0; i < CONCURRENT_USERS; i++) {
    const uid = 'u_' + i
    const partyIdx = Math.floor(i / PARTY_SIZE)
    const partyId = 'p_' + partyIdx
    s.users.push({
      id: uid,
      name: 'LoadUser ' + i,
      login: 'loaduser_' + i,
      created: now - 5 * day,
      accepted: now - 5 * day,
      alerts: [],
      zone: 'Asia/Almaty',
      reporting: 'Asia/Almaty',
      quiet: '22:00',
      endQuiet: '08:00',
      reminders: true,
    })
    s.goals.push({
      id: 'g_' + i,
      owner: uid,
      created: now - hour,
      original: now + 3 * day,
      due: now + 3 * day,
      changed: now - hour,
      title: 'Goal ' + i,
      result: 'Done ' + i,
      category: 'Спорт',
      proof: 'text',
      mode: 'free',
      zone: 'Asia/Almaty',
      shared: true,
      group: partyId,
      status: 'active',
      version: 1,
      submissions: [],
      audit: [],
      policy: 'v1',
    })
    const token = id() + id()
    stmtSession.run(sha(token), uid, now + 7 * day)
    virtualUsers.push({
      uid,
      token,
      xff: '198.18.' + (i >> 8) + '.' + (i & 255),
      etag: '',
    })
  }

  for (let pIdx = 0; pIdx < CONCURRENT_USERS / PARTY_SIZE; pIdx++) {
    const partyId = 'p_' + pIdx
    const members = []
    for (let k = 0; k < PARTY_SIZE; k++) {
      members.push('u_' + (pIdx * PARTY_SIZE + k))
    }
    const partyName = 'Party ' + pIdx
    s.parties.push({
      id: partyId,
      name: partyName,
      owner: members[0],
      members,
      code: 'P' + pIdx,
      expires: now + 7 * day,
      likes: {},
    })
    stmtParty.run(partyId, partyName, members[0], now - 4 * day)
    for (let k = 0; k < members.length; k++) {
      stmtMember.run(partyId, members[k], k === 0 ? 'owner' : 'member', now - 4 * day)
    }
  }

  db.exec('COMMIT')
} catch (err) {
  try {
    db.exec('ROLLBACK')
  } catch {}
  db.close()
  throw err
}

save('live', s)
db.close()

function percentile(sorted, p) {
  if (!sorted.length) return 0
  const idx = Math.min(sorted.length - 1, Math.ceil((p / 100) * sorted.length) - 1)
  return Number(sorted[Math.max(0, idx)].toFixed(2))
}

function summarize(name, results, wallMs) {
  const latencies = results.map((r) => r.ms).sort((a, b) => a - b)
  const ok = results.filter((r) => r.ok).length
  const failed = results.length - ok
  const serverErrors = results.filter((r) => r.status >= 500).length
  return {
    wave: name,
    total: results.length,
    ok,
    failed,
    serverErrors,
    wallMs: Number(wallMs.toFixed(2)),
    rps: Number(((results.length / Math.max(1, wallMs)) * 1000).toFixed(1)),
    p50Ms: percentile(latencies, 50),
    p95Ms: percentile(latencies, 95),
    p99Ms: percentile(latencies, 99),
    maxMs: Number((latencies.at(-1) ?? 0).toFixed(2)),
  }
}

let server
try {
  server = spawn(process.execPath, ['server/main.ts'], {
    env: {
      ...process.env,
      ANT_DATA: dir,
      TRUST_PROXY: '1',
      ANT_FLAGS: 'all,!ff_multi_party',
      PORT: '0',
      HOST: '127.0.0.1',
      PUBLIC_URL: '',
      BOT_TOKEN: '',
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })

  const baseUrl = String((await once(server.stdout, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)
  assert.ok(baseUrl && baseUrl.startsWith('http://127.0.0.1:'), 'Server did not bind cleanly')

  async function measureState(user, expectedStatus, useEtag) {
    const start = performance.now()
    const headers = {
      cookie: 'ant=' + user.token,
      'x-forwarded-for': user.xff,
    }
    if (useEtag && user.etag) {
      headers['if-none-match'] = user.etag
    }
    const res = await fetch(baseUrl + '/api/state', {
      headers,
      signal: AbortSignal.timeout(30000),
    })
    await res.arrayBuffer()
    if (!useEtag) {
      user.etag = res.headers.get('etag') || ''
    }
    return {
      status: res.status,
      ok: res.status === expectedStatus,
      ms: performance.now() - start,
    }
  }

  async function measureAnalytics(user) {
    const start = performance.now()
    const res = await fetch(baseUrl + '/api/do', {
      method: 'POST',
      headers: {
        'x-ant': '1',
        'content-type': 'application/json',
        'idempotency-key': randomUUID(),
        cookie: 'ant=' + user.token,
        'x-forwarded-for': user.xff,
      },
      body: JSON.stringify({ action: 'analytics', name: 'app_open' }),
      signal: AbortSignal.timeout(30000),
    })
    await res.arrayBuffer()
    return {
      status: res.status,
      ok: res.status === 200,
      ms: performance.now() - start,
    }
  }

  const w1Start = performance.now()
  const w1Results = await Promise.all(virtualUsers.map((u) => measureState(u, 200, false)))
  const phase1 = summarize('wave1_state_200', w1Results, performance.now() - w1Start)
  assert.equal(phase1.ok, CONCURRENT_USERS, `Wave 1 failed: ${JSON.stringify(phase1)}`)
  assert.equal(phase1.serverErrors, 0)

  const w2Start = performance.now()
  const w2Results = await Promise.all(virtualUsers.map((u) => measureState(u, 304, true)))
  const phase2 = summarize('wave2_etag_304', w2Results, performance.now() - w2Start)
  assert.equal(phase2.ok, CONCURRENT_USERS, `Wave 2 failed: ${JSON.stringify(phase2)}`)
  assert.equal(phase2.serverErrors, 0)

  const w3Start = performance.now()
  const w3Results = await Promise.all(
    virtualUsers.map((u, idx) => (idx % 10 === 0 ? measureAnalytics(u) : measureState(u, 200, false))),
  )
  const phase3 = summarize('wave3_mixed_900r_100w', w3Results, performance.now() - w3Start)
  assert.equal(phase3.ok, CONCURRENT_USERS, `Wave 3 failed: ${JSON.stringify(phase3)}`)
  assert.equal(phase3.serverErrors, 0)

  console.log(
    JSON.stringify(
      {
        concurrentUsers: CONCURRENT_USERS,
        phase1,
        phase2,
        phase3,
      },
      null,
      2,
    ),
  )
} finally {
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit')
    server.kill()
    await exited
  }
  rmSync(dir, { recursive: true, force: true })
}
