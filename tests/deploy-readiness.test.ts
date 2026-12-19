import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { request as httpRequest } from 'node:http'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'

function postJsonWithRawHeaders(targetUrl: string, headers: Record<string, string>, payload: unknown) {
  const u = new URL(targetUrl)
  const body = JSON.stringify(payload)
  return new Promise<{ status: number; body: string }>((resolve, reject) => {
    const req = httpRequest(
      {
        hostname: u.hostname,
        port: u.port,
        path: u.pathname + u.search,
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'content-length': String(Buffer.byteLength(body)),
          ...headers,
        },
      },
      (res) => {
        let out = ''
        res.setEncoding('utf8')
        res.on('data', (chunk) => {
          out += chunk
        })
        res.on('end', () => resolve({ status: res.statusCode ?? 0, body: out }))
      },
    )
    req.on('error', reject)
    req.end(body)
  })
}

async function startServer(dataDir: string, extraEnv: Record<string, string> = {}) {
  const proc = spawn(process.execPath, ['server/main.ts'], {
    env: {
      ...process.env,
      ANT_DATA: dataDir,
      PORT: '0',
      HOST: '127.0.0.1',
      PUBLIC_URL: '',
      BOT_TOKEN: '',
      ...extraEnv,
    },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  const url = String((await once(proc.stdout!, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)!
  return { proc, url }
}

async function stopServer(proc: ReturnType<typeof spawn>, signal: NodeJS.Signals = 'SIGTERM') {
  if (proc.exitCode !== null || proc.signalCode !== null) {
    return { code: proc.exitCode, signal: proc.signalCode }
  }
  const exited = once(proc, 'exit')
  proc.kill(signal)
  const [code, sig] = (await exited) as [number | null, NodeJS.Signals | null]
  return { code, signal: sig }
}

test('TRUST_PROXY=1 supports PaaS HTTPS edge proxies before PUBLIC_URL is configured', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ant-deploy-proxy-on-'))
  const { proc, url } = await startServer(dir, { TRUST_PROXY: '1' })
  try {
    const health = await fetch(url + '/api/health')
    assert.equal(health.status, 200)
    assert.deepEqual(await health.json(), { ok: true })

    const res = await postJsonWithRawHeaders(
      url + '/api/auth',
      {
        'x-ant': '1',
        origin: 'https://ant-preview.up.railway.app',
        host: 'ant-preview.up.railway.app',
        'x-forwarded-proto': 'https',
        'x-forwarded-for': '203.0.113.42',
      },
      {
        action: 'register',
        login: 'paas_proxy_user',
        name: 'Proxy User',
        password: 'password-12345',
        zone: 'Asia/Almaty',
        preference: 'free',
        obstacle: '',
        accept: true,
      },
    )
    assert.equal(res.status, 200)
  } finally {
    await stopServer(proc)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('TRUST_PROXY=0 disables proxy trust', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ant-deploy-proxy-off-'))
  const { proc, url } = await startServer(dir, { TRUST_PROXY: '0' })
  try {
    const res = await fetch(url + '/api/auth', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-ant': '1',
        origin: 'https://spoofed.example',
        'x-forwarded-proto': 'https',
        'x-forwarded-host': 'spoofed.example',
      },
      body: JSON.stringify({
        action: 'register',
        login: 'spoofed_user',
        name: 'Spoofed',
        password: 'password-12345',
        zone: 'Asia/Almaty',
        preference: 'free',
        obstacle: '',
        accept: true,
      }),
    })
    assert.equal(res.status, 403)
  } finally {
    await stopServer(proc)
    rmSync(dir, { recursive: true, force: true })
  }
})

test('Graceful shutdown on SIGTERM exits cleanly (code 0) and preserves SQLite data', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'ant-deploy-sigterm-'))
  const { proc, url } = await startServer(dir)
  try {
    const reg = await fetch(url + '/api/auth', {
      method: 'POST',
      headers: {
        'content-type': 'application/json',
        'x-ant': '1',
      },
      body: JSON.stringify({
        action: 'register',
        login: 'sigterm_user',
        name: 'Graceful User',
        password: 'password-12345',
        zone: 'Asia/Almaty',
        preference: 'free',
        obstacle: '',
        accept: true,
      }),
    })
    assert.equal(reg.status, 200)

    const exited = await stopServer(proc, 'SIGTERM')
    assert.equal(exited.code, 0)
    assert.equal(exited.signal, null)

    const ro = new DatabaseSync(join(dir, 'ant.sqlite'), { readOnly: true })
    try {
      const check = ro.prepare('PRAGMA integrity_check').get() as
        { integrity_check?: string } | undefined
      assert.equal(check?.integrity_check, 'ok')
    } finally {
      ro.close()
    }
  } finally {
    await stopServer(proc, 'SIGKILL')
    rmSync(dir, { recursive: true, force: true })
  }
})
