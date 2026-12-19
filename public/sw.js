const version = 'ant-shell-19'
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
self.addEventListener('fetch', (event) => {
  const req = event.request,
    u = new URL(req.url)
  if (req.method !== 'GET' || u.origin !== location.origin || u.pathname.startsWith('/api/')) return
  if (req.mode === 'navigate') {
    event.respondWith(
      fetch(req)
        .then(async (r) => {
          if (r.ok && u.pathname === '/') await (await caches.open(version)).put('/', r.clone())
          return r
        })
        .catch(() => caches.match('/')),
    )
  } else if (/^\/(assets\/|ant[-.]|avatars(-ant)?\.|task-icons\.|icon-|early\.js)/.test(u.pathname)) {
    event.respondWith(
      (async () => {
        const cache = await caches.open(version)
        const found = await cache.match(req)
        if (found) return found
        const r = await fetch(req)
        if (r.ok) await cache.put(req, r.clone())
        return r
      })(),
    )
  }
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
