import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync, copyFileSync, readdirSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { PDFDocument, PDFName } from 'pdf-lib'
const dir = mkdtempSync(join(tmpdir(), 'ant-reliability-'))
const env = {
  ...process.env,
  ANT_DATA: dir,
  PORT: '0',
  HOST: '127.0.0.1',
  PUBLIC_URL: '',
  BOT_TOKEN: '',
}
let server, url
async function start() {
  server = spawn(process.execPath, ['server/main.ts'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
  url = String((await once(server.stdout, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)
}
async function stop() {
  const exited = once(server, 'exit')
  server.kill()
  await exited
}
async function request(path, body, cookie = '', key = randomUUID(), headers = {}) {
  const r = await fetch(url + '/api/' + path, {
    method: body ? 'POST' : 'GET',
    headers: {
      'x-ant': '1',
      'content-type': 'application/json',
      'idempotency-key': key,
      cookie,
      ...headers,
    },
    body: body ? JSON.stringify(body) : undefined,
  })
  return {
    status: r.status,
    body: r.status === 304 ? null : await r.json().catch(() => null),
    cookie: r.headers.get('set-cookie')?.split(';')[0],
    headers: r.headers,
  }
}
try {
  await start()
  const registered = await request('auth', {
    action: 'register',
    name: 'Audit',
    login: 'audit',
    password: 'audit-test-123',
    zone: 'Asia/Almaty',
    preference: 'free',
    obstacle: '',
    accept: true,
  })
  assert.equal(registered.status, 200)
  const cookie = registered.cookie
  const terms = {
    title: 'Audit result',
    result: 'Evidence text',
    category: 'Личное',
    mode: 'free',
    proof: 'text',
    due: Date.now() + 7200000,
    zone: 'Asia/Almaty',
    shared: false,
  }
  const body = { action: 'activate', accept: true, terms },
    key = randomUUID()
  const original = await request('do', body, cookie, key)
  assert.equal(original.status, 200)
  assert(original.body.created)
  const retry = await request('do', body, cookie, key)
  assert.deepEqual(retry.body, original.body, 'lost response must return original goal ID')
  assert.equal(
    (await request('do', { ...body, terms: { ...terms, title: 'Different' } }, cookie, key)).status,
    409,
  )
  const state = (await request('state', undefined, cookie)).body
  assert.equal(state.mine.length, 1)
  assert.equal((await request('do', body, '')).status, 401)
  assert.equal(
    (await request('do', body, cookie, randomUUID(), { origin: 'https://invalid.example' })).status,
    403,
  )
  assert.equal((await request('admin', undefined, cookie)).status, 403)
  assert.equal((await request('case/' + original.body.created, undefined, cookie)).status, 403)
  // Stateless demo cookie check + invalid /api/do body (400 not 500) + upload validation (400 not 500)
  assert.equal((await request('do', [], cookie)).status, 400)
  const badNameRes = await fetch(url + '/api/upload', {
    method: 'POST',
    headers: {
      'x-ant': '1',
      'content-type': 'application/octet-stream',
      'x-filename': '%E0%A4%A',
      cookie,
    },
    body: readFileSync('public/icon-192.png'),
  })
  assert.equal(badNameRes.status, 400)
  const badFileRes = await fetch(url + '/api/upload', {
    method: 'POST',
    headers: {
      'x-ant': '1',
      'content-type': 'application/octet-stream',
      'x-filename': 'not-an-image.png',
      cookie,
    },
    body: Buffer.from('not a real image'),
  })
  assert.equal(badFileRes.status, 400)
  const up1 = await fetch(url + '/api/upload', {
    method: 'POST',
    headers: {
      'x-ant': '1',
      'content-type': 'application/octet-stream',
      'x-filename': 'proof.png',
      cookie,
    },
    body: readFileSync('public/icon-192.png'),
  })
  assert.equal(up1.status, 200)
  const up1Meta = await up1.json()
  assert.equal(up1Meta.type, 'image/webp')
  const healthRes = await request('health')
  assert.equal(healthRes.status, 200)
  assert.deepEqual(healthRes.body, { ok: true })
  const brStatic = await fetch(url + '/', { headers: { 'accept-encoding': 'br' } })
  assert.equal(brStatic.status, 200)
  assert.equal(brStatic.headers.get('content-encoding'), 'br')
  assert.match(brStatic.headers.get('vary') || '', /accept-encoding/i)
  await brStatic.text()
  const brApi = await fetch(url + '/api/state', {
    headers: { 'x-ant': '1', 'accept-encoding': 'br' },
  })
  assert.equal(brApi.status, 200)
  assert.equal(brApi.headers.get('content-encoding'), 'br')
  assert.match(brApi.headers.get('vary') || '', /accept-encoding/i)
  await brApi.arrayBuffer()
  const etagRes = await request('state', undefined, cookie)
  assert.equal(etagRes.status, 200)
  const etag = etagRes.headers.get('etag') || ''
  assert.match(etag, /^W\/"/)
  assert.ok(Number(etagRes.headers.get('x-ant-now')) > 0)
  const notModRes = await request('state', undefined, cookie, randomUUID(), { 'if-none-match': etag })
  assert.equal(notModRes.status, 304)
  assert.equal(notModRes.headers.get('etag'), etag)
  assert.ok(Number(notModRes.headers.get('x-ant-now')) > 0)
  const cleanPdf = await PDFDocument.create()
  cleanPdf.addPage([200, 200])
  const upPdf = await fetch(url + '/api/upload', {
    method: 'POST',
    headers: {
      'x-ant': '1',
      'content-type': 'application/octet-stream',
      'x-filename': 'clean.pdf',
      cookie,
    },
    body: Buffer.from(await cleanPdf.save()),
  })
  assert.equal(upPdf.status, 200)
  assert.equal((await upPdf.json()).type, 'application/pdf')
  const badPdf = await PDFDocument.create()
  badPdf.addPage([200, 200])
  badPdf.catalog.set(
    PDFName.of('OpenAction'),
    badPdf.context.obj({ S: 'JavaScript', JS: 'app.alert(1)' }),
  )
  const upBadPdf = await fetch(url + '/api/upload', {
    method: 'POST',
    headers: {
      'x-ant': '1',
      'content-type': 'application/octet-stream',
      'x-filename': 'bad.pdf',
      cookie,
    },
    body: Buffer.from(await badPdf.save()),
  })
  assert.equal(upBadPdf.status, 400)
  const lockUser = await request('auth', {
    action: 'register',
    name: 'Lock',
    login: 'locktest',
    password: 'lock-pass-123',
    zone: 'Asia/Almaty',
    preference: 'free',
    obstacle: '',
    accept: true,
  })
  assert.equal(lockUser.status, 200)
  for (let i = 0; i < 5; i++) {
    const badLogin = await request('auth', {
      action: 'login',
      login: 'locktest',
      password: 'wrong-password-' + i,
    })
    assert.equal(badLogin.status, 401)
  }
  const lockedLogin = await request('auth', {
    action: 'login',
    login: 'locktest',
    password: 'lock-pass-123',
  })
  assert.equal(lockedLogin.status, 429)
  assert.match(lockedLogin.body.message, /Слишком много неудачных попыток входа/)
  const other = (await request('state')).cookie
  assert.equal(
    (
      await request(
        'do',
        { action: 'cancel', id: original.body.created, version: state.mine[0].version },
        other,
      )
    ).status,
    404,
  )
  assert.equal((await request('file/missing', undefined, cookie)).status, 404)
  const g = state.mine[0]
  const submit = {
    action: 'submit',
    id: g.id,
    version: g.version,
    report: { text: 'Evidence accepted', files: [], links: [] },
  }
  const skey = randomUUID()
  assert.equal((await request('do', submit, cookie, skey)).status, 200)
  assert.equal((await request('do', submit, cookie, skey)).status, 200)
  assert.equal((await request('state', undefined, cookie)).body.mine[0].submissions.length, 1)
  // Concurrent conflicting action on same version of an active goal returns 200 and 409
  const secondRes = await request(
    'do',
    { ...body, terms: { ...terms, title: 'Concurrent target' } },
    cookie,
  )
  assert.equal(secondRes.status, 200)
  const secondGoal = (await request('state', undefined, cookie)).body.mine.find(
    (x) => x.id === secondRes.body.created,
  )
  const [c1, c2] = await Promise.all([
    request(
      'do',
      { action: 'pause', id: secondGoal.id, version: secondGoal.version },
      cookie,
      randomUUID(),
    ),
    request(
      'do',
      { action: 'pause', id: secondGoal.id, version: secondGoal.version },
      cookie,
      randomUUID(),
    ),
  ])
  assert.deepEqual([c1.status, c2.status].sort(), [200, 409])
  await stop()
  await start()
  assert.deepEqual(
    (await request('do', body, cookie, key)).body,
    original.body,
    'retry survives process restart',
  )
  assert.equal(
    (await request('state', undefined, cookie)).body.mine.find((x) => x.id === g.id).submissions[0].text,
    'Evidence accepted',
  )
  execFileSync(process.execPath, ['server/backup.ts'], { env })
  await stop()
  const restored = mkdtempSync(join(tmpdir(), 'ant-restored-'))
  try {
    copyFileSync(
      join(dir, 'backups', readdirSync(join(dir, 'backups'))[0]),
      join(restored, 'ant.sqlite'),
    )
    copyFileSync(join(dir, 'secret.key'), join(restored, 'secret.key'))
    env.ANT_DATA = restored
    await start()
    assert.equal(
      (await request('state', undefined, cookie)).body.mine.find((x) => x.id === g.id).submissions[0]
        .text,
      'Evidence accepted',
    )
    // Twenty independent sessions with simultaneous reads, followed by ten rounds.
    const sessions = []
    for (let i = 0; i < 20; i++) sessions.push((await request('state')).cookie)
    const ro = new DatabaseSync(join(restored, 'ant.sqlite'), { readOnly: true })
    try {
      assert.equal(ro.prepare('SELECT COUNT(*) AS n FROM spaces').get().n, 1)
    } finally {
      ro.close()
    }
    const times = []
    for (let round = 0; round < 10; round++)
      await Promise.all(
        sessions.map(async (c) => {
          const t = performance.now(),
            r = await request('state', undefined, c)
          assert.equal(r.status, 200)
          times.push(performance.now() - t)
        }),
      )
    times.sort((a, b) => a - b)
    const results = {
      requests: times.length,
      concurrentSessions: 20,
      p95ms: Math.round(times[Math.ceil(times.length * 0.95) - 1]),
      maxMs: Math.round(times.at(-1)),
      environment: 'Local loopback, demo fixtures, GET /api/state, no file transfer',
    }
    assert(results.p95ms <= 1000, JSON.stringify(results))
    writeFileSync('qa/reliability.json', JSON.stringify(results, null, 2))
    console.log(
      'Idempotency, collision, access, CSRF, restart, backup restore and 20-session read load passed',
      results,
    )
    await stop()
  } finally {
    rmSync(restored, { recursive: true, force: true })
  }
} finally {
  if (server && server.exitCode === null && server.signalCode === null) await stop()
  rmSync(dir, { recursive: true, force: true })
}
