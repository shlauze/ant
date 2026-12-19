// Same-origin API proxy for Cloudflare Pages. Never forward arbitrary destinations.
const GET_ROUTES = /^\/api\/(?:health|install|state|admin|case\/[^/]+|file\/[^/]+)$/
const POST_ROUTES = /^\/api\/(?:auth|do|upload)$/
const FORWARDED = ['authorization', 'content-type', 'idempotency-key', 'if-none-match', 'x-ant', 'x-filename']
const error = (message, status) => Response.json({ message }, {
  status, headers: { 'Cache-Control': 'private, no-store', 'X-Content-Type-Options': 'nosniff' },
})
function httpsOrigin(value) {
  try {
    const url = new URL(value)
    return url.protocol === 'https:' && url.origin === value ? url.origin : null
  } catch { return null }
}

export async function proxyApi(request, env, fetcher = fetch) {
  const url = new URL(request.url)
  const backend = httpsOrigin(env.ANT_BACKEND_ORIGIN)
  const frontend = httpsOrigin(env.ANT_PAGES_ORIGIN)
  if (!backend || !frontend || backend === frontend) return error('API configuration unavailable', 503)
  // Production backend must not be exposed to arbitrary preview hosts.
  if (url.origin !== frontend) return error('API disabled for this host', 403)
  const method = request.method
  if (!(method === 'GET' && GET_ROUTES.test(url.pathname)) &&
      !(method === 'POST' && POST_ROUTES.test(url.pathname))) return error('Not found', 404)
  const origin = request.headers.get('origin')
  if (origin && origin !== frontend) return error('Forbidden origin', 403)
  if (method === 'POST' && (origin !== frontend || request.headers.get('x-ant') !== '1')) {
    return error('Forbidden request', 403)
  }
  const headers = new Headers()
  for (const name of FORWARDED) {
    const value = request.headers.get(name)
    if (value !== null) headers.set(name, value)
  }
  if (origin) headers.set('origin', origin)
  const cookie = request.headers.get('cookie')?.split(';').find(v => v.trim().startsWith('ant='))
  if (cookie) headers.set('cookie', cookie.trim())
  try {
    const upstream = await fetcher(backend + url.pathname + url.search, {
      method, headers, redirect: 'manual',
      ...(method === 'POST' ? { body: request.body } : {}),
      signal: AbortSignal.timeout(25000),
    })
    // Never follow a redirect with credentials, or expose an upstream redirect.
    if (upstream.status >= 300 && upstream.status < 400 && upstream.status !== 304) return error('Unexpected upstream redirect', 502)
    const result = new Headers(upstream.headers)
    result.set('Cache-Control', 'private, no-store')
    result.delete('access-control-allow-origin')
    result.delete('access-control-allow-credentials')
    return new Response(upstream.body, { status: upstream.status, headers: result })
  } catch {
    return error('API unavailable', 502)
  }
}
export const onRequest = ({ request, env }) => proxyApi(request, env)
