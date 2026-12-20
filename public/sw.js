const version = 'ant-shell-21'
self.addEventListener('install', (e) =>
  e.waitUntil(
    (async () => {
      const c = await caches.open(version)
      const response = await fetch('/', { cache: 'reload' })
      if (!response.ok) throw Error('shell')
      const html = await response.clone().text()
      await c.addAll(
        [
          '/ant.webp',
          '/ant-mobile.webp',
          '/ant-cta.webp',
          '/ant.svg',
          '/avatars.webp',
          '/avatars-ant.webp',
          '/task-icons.webp',
          '/icon-192.png',
          '/early.js',
          ...Array.from(html.matchAll(/"(\/assets\/[^"]+)"/g), (m) => m[1]),
        ].map((url) => new Request(url, { cache: 'reload' })),
      )
      await c.put('/', response)
      await self.skipWaiting()
    })(),
  ),
)
self.addEventListener('activate', (e) =>
  e.waitUntil(
    (async () => {
      for (const k of await caches.keys())
        if (k.startsWith('ant-shell-') && k !== version) await caches.delete(k)
      await self.clients.claim()
    })(),
  ),
)
// Cache Storage is an optional optimization. Quota, private browsing, and
// worker lifecycle races must not turn a successful network fetch into a failure.
async function cached(request) {
  try {
    return await (await caches.open(version)).match(request)
  } catch {
    return undefined
  }
}

function cacheResponse(request, response) {
  if (!response.ok) return
  // Clone before returning the response to the browser. Keep cache writes
  // independent of delivery (a canceled stream or failed put is non-fatal).
  const copy = response.clone()
  return caches
    .open(version)
    .then((cache) => cache.put(request, copy))
    .catch(() => {})
}

self.addEventListener('fetch', (event) => {
  const req = event.request,
    u = new URL(req.url)
  if (req.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return
  const navigate = req.mode === 'navigate'
  const asset = /^\/(assets\/|ant[-.]|avatars(-ant)?\.|task-icons\.|icon-|early\.js)/.test(u.pathname)
  if (!navigate && !asset) return

  // Register both promises while the FetchEvent is active. The page receives
  // its response immediately; the worker may finish the best-effort cache write.
  const result = (async () => {
    if (!navigate) {
      const found = await cached(req)
      if (found) return { response: found }
    }
    let response
    try {
      response = await fetch(req)
    } catch (error) {
      if (navigate) {
        const fallback = await cached('/')
        if (fallback) return { response: fallback }
      }
      throw error
    }
    let saved
    if (!navigate || u.pathname === '/') {
      try {
        saved = cacheResponse(navigate ? '/' : req, response)
      } catch {
        // A cloning failure also must not invalidate the network response.
      }
    }
    return { response, saved }
  })()
  event.respondWith(result.then(({ response }) => response))
  event.waitUntil(result.then(({ saved }) => saved).catch(() => {}))
})
self.addEventListener('push', (event) => {
  let payload = {}
  try {
    payload = event.data ? event.data.json() : {}
  } catch {
    payload = { body: event.data ? event.data.text() : '' }
  }
  const title = payload.title || 'ANT'
  const options = {
    body: payload.body || 'Один честный шаг сегодня сильнее идеального плана на потом.',
    icon: '/icon-192.png',
    badge: '/icon-192.png',
    tag: payload.tag || 'ant-push',
    data: { url: typeof payload.url === 'string' && payload.url.startsWith('/') ? payload.url : '/' },
  }
  event.waitUntil(self.registration.showNotification(title, options))
})
self.addEventListener('notificationclick', (event) => {
  event.notification.close()
  const rawUrl = event.notification?.data?.url
  const target = typeof rawUrl === 'string' && rawUrl.startsWith('/') ? rawUrl : '/'
  event.waitUntil(
    self.clients.matchAll({ type: 'window', includeUncontrolled: true }).then((list) => {
      for (const client of list) {
        if ('focus' in client) {
          client.focus()
          if ('navigate' in client && target !== '/') client.navigate(target).catch(() => {})
          return
        }
      }
      if (self.clients.openWindow) return self.clients.openWindow(target)
    }),
  )
})
