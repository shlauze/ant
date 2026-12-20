import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { runInNewContext } from 'node:vm'

const source = readFileSync(new URL('../public/sw.js', import.meta.url), 'utf8')
const origin = 'https://ant.example'
type Cache = {
  match: (key: unknown) => Promise<Response | undefined>
  put: (...args: unknown[]) => Promise<void>
}
type Event = {
  request: { method: string; mode: string; url: string }
  respondWith: (p: Promise<Response>) => void
  waitUntil: (p: Promise<unknown>) => void
}

function worker({ open, fetch }: { open: () => Promise<Cache>; fetch: () => Promise<Response> }) {
  let handler: ((e: Event) => void) | undefined
  runInNewContext(source, {
    URL,
    location: { origin },
    caches: { open },
    fetch,
    self: {
      addEventListener(name: string, cb: (e: Event) => void) {
        if (name === 'fetch') handler = cb
      },
    },
  })
  assert.ok(handler)
  return (path: string, mode = 'cors', method = 'GET') => {
    let response: Promise<Response> | undefined
    let lifetime: Promise<unknown> | undefined
    handler!({
      request: { method, mode, url: origin + path },
      respondWith(p) {
        response = p
      },
      waitUntil(p) {
        lifetime = p
      },
    })
    return { response, lifetime }
  }
}

const fail = async (): Promise<never> => {
  throw new Error('Cache Storage unavailable')
}

test('static asset remains available when opening or reading Cache Storage fails', async () => {
  for (const open of [fail, async () => ({ match: fail, put: fail })]) {
    const handle = worker({ open, fetch: async () => new Response('font bytes') })
    const result = handle('/assets/font.woff2')
    assert.equal(await (await result.response!).text(), 'font bytes')
    await result.lifetime
  }
})

test('static asset delivery is not blocked by a pending or failed cache write', async () => {
  let rejectWrite!: (e: Error) => void
  const pending = new Promise<void>((_, reject) => {
    rejectWrite = reject
  })
  const handle = worker({
    open: async () => ({ match: async () => undefined, put: () => pending }),
    fetch: async () => new Response('font bytes'),
  })
  const result = handle('/assets/font.woff2')
  try {
    assert.equal(
      await (
        await Promise.race([
          result.response!,
          new Promise<never>((_, reject) => {
            const timer = setTimeout(() => reject(new Error('response waited for cache write')), 200)
            timer.unref()
          }),
        ])
      ).text(),
      'font bytes',
    )
  } finally {
    rejectWrite(new Error('aborted cache write'))
  }
  await result.lifetime
})

test('asset cache hits avoid a network request; API traffic bypasses worker', async () => {
  let calls = 0
  const handle = worker({
    open: async () => ({ match: async () => new Response('cached'), put: fail }),
    fetch: async () => {
      calls++
      return new Response('network')
    },
  })
  const asset = handle('/assets/font.woff2')
  assert.equal(await (await asset.response!).text(), 'cached')
  await asset.lifetime
  assert.equal(handle('/api/health').response, undefined)
  assert.equal(handle('/assets/font.woff2', 'cors', 'POST').response, undefined)
  assert.equal(calls, 0)
})

test('navigation retains a fresh online response even when caching fails, and uses shell offline', async () => {
  const online = worker({
    open: async () => ({ match: async () => new Response('old shell'), put: fail }),
    fetch: async () => new Response('new shell'),
  })('/', 'navigate')
  assert.equal(await (await online.response!).text(), 'new shell')
  await online.lifetime
  const offline = worker({
    open: async () => ({ match: async () => new Response('offline shell'), put: fail }),
    fetch: fail,
  })('/', 'navigate')
  assert.equal(await (await offline.response!).text(), 'offline shell')
  await offline.lifetime
})
