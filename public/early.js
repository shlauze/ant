;(() => {
  try {
    const hash = new URLSearchParams(location.hash.slice(1))
    if (hash.has('tgWebAppData')) return
    const start = hash.get('tgWebAppStartParam') || ''
    const join =
      new URLSearchParams(location.search).get('join') || start.replace(/^(party_|verify_)/, '') || ''
    const promise = fetch('/api/state?join=' + encodeURIComponent(join), {
      cache: 'no-store',
      headers: { 'x-ant': '1' },
    })
    promise.catch(() => {})
    window.__antEarly = { join, promise }
  } catch {}
})()
