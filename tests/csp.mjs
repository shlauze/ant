import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'

const temp = mkdtempSync(join(tmpdir(), 'ant-csp-'))
const server = spawn(process.execPath, ['server/main.ts'], {
  env: { ...process.env, ANT_DATA: temp, HOST: '127.0.0.1', PORT: '0', PUBLIC_URL: '', BOT_TOKEN: '' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  const url = String((await once(server.stdout, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] })

  const monitor = (page, label) => {
    const issues = []
    const assetCaches = []
    const paths = new Set()
    page.on('pageerror', (e) => issues.push(label + ' pageerror: ' + e.message))
    page.on('console', (msg) => {
      if (msg.type() === 'error') issues.push(label + ' console: ' + msg.text())
    })
    page.on('requestfailed', (req) => {
      issues.push(label + ' requestfailed: ' + req.url() + ' ' + (req.failure()?.errorText || ''))
    })
    page.on('response', (res) => {
      if (res.status() >= 400) issues.push(label + ' http ' + res.status() + ': ' + res.url())
      const p = new URL(res.url()).pathname
      paths.add(p)
      if (/^\/assets\/.*\.js$/.test(p)) assetCaches.push(res.headers()['cache-control'] || '')
    })
    return { issues, assetCaches, paths }
  }

  const installCspTrap = async (page) => {
    await page.addInitScript(() => {
      window.__cspViolations = []
      document.addEventListener('securitypolicyviolation', (e) => {
        window.__cspViolations.push(`${e.violatedDirective}:${e.blockedURI || e.effectiveDirective}`)
      })
    })
  }

  // Mobile strict CSP check
  const mobile = await browser.newPage({
    locale: 'ru-RU',
    timezoneId: 'Asia/Almaty',
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
    bypassCSP: false,
  })
  const mobileMonitor = monitor(mobile, 'mobile')
  await installCspTrap(mobile)
  mobile.setDefaultTimeout(5000)

  const docRes = await mobile.goto(url)
  assert.ok(docRes, 'mobile document response missing')
  const cspHeader = docRes.headers()['content-security-policy'] || ''
  assert.match(cspHeader, /object-src 'none'/)
  assert.match(cspHeader, /frame-ancestors 'self'/)

  await mobile.locator('.hero').waitFor()
  await mobile.waitForLoadState('networkidle')
  assert.ok(
    mobileMonitor.assetCaches.some((c) => c.includes('immutable')),
    'Expected immutable Cache-Control on /assets/*.js',
  )

  const mobileBg = await mobile.evaluate(
    () => getComputedStyle(document.querySelector('.heroImg')).backgroundImage,
  )
  const mobileAvatarBg = await mobile.evaluate(
    () => getComputedStyle(document.querySelector('.avatar')).backgroundImage,
  )
  assert.match(mobileBg, /\/ant-mobile\.webp/)
  assert.doesNotMatch(mobileBg, /\/ant\.webp/)
  assert.match(mobileAvatarBg, /\/avatars\.webp/)

  const initialResources = [...mobileMonitor.paths]
  assert.ok(
    initialResources.some((p) => p === '/early.js'),
    'should load /early.js prefetch script',
  )
  assert.equal(
    await mobile.evaluate(() =>
      Array.from(document.querySelectorAll('link[rel="preload"][as="image"]')).every(
        (l) => l.getAttribute('fetchpriority') === 'high',
      ),
    ),
    true,
    'hero preloads must have fetchpriority=high',
  )
  assert.equal(
    initialResources.some((p) => /\/assets\/create-.*\.css$/.test(p)),
    false,
    'initial boot must not load create.css',
  )
  assert.ok(
    initialResources.some((p) => p === '/ant-mobile.webp'),
    'mobile hero should load /ant-mobile.webp',
  )
  assert.ok(
    initialResources.some((p) => p === '/avatars.webp'),
    'page should load /avatars.webp',
  )
  assert.equal(
    initialResources.some((p) => p === '/ant.webp'),
    false,
    'mobile must not fetch desktop /ant.webp',
  )
  assert.equal(
    initialResources.some((p) => p === '/avatars.png'),
    false,
    'must not fetch removed /avatars.png',
  )
  assert.equal(
    initialResources.some((p) => p.includes('messages-en')),
    false,
    'RU boot must not load messages-en',
  )
  assert.equal(
    initialResources.some((p) => p.includes('messages-kz')),
    false,
    'RU boot must not load messages-kz',
  )

  await mobile.locator('.createBtn').click()
  await mobile.locator('.taskDraft').waitFor()
  await mobile.keyboard.press('Escape')

  await mobile.locator('header .langPicker select').selectOption('EN')
  await mobile.locator('html[lang="en-GB"]').waitFor()
  assert.doesNotMatch(await mobile.locator('.createBtn').innerText(), /[А-ЯЁа-яё]/)

  await mobile.locator('header .langPicker select').selectOption('KZ')
  await mobile.locator('html[lang="kk-KZ"]').waitFor()

  await mobile.locator('header .langPicker select').selectOption('RU')
  await mobile.locator('html[lang="ru-RU"]').waitFor()

  const afterResources = [...mobileMonitor.paths]
  assert.ok(
    afterResources.some((p) => /\/assets\/create-.*\.css$/.test(p)),
    'opening composer should lazy-load create.css',
  )
  assert.ok(
    afterResources.some((p) => p.includes('messages-en')),
    'EN switch should load messages-en chunk',
  )
  assert.ok(
    afterResources.some((p) => p.includes('messages-kz')),
    'KZ switch should load messages-kz chunk',
  )

  const mobileCsp = await mobile.evaluate(() => window.__cspViolations)
  assert.deepEqual(mobileCsp, [], 'mobile CSP violations')
  assert.deepEqual(mobileMonitor.issues, [], 'mobile errors')
  await mobile.close()

  // Desktop strict CSP check
  const desktop = await browser.newPage({
    locale: 'ru-RU',
    timezoneId: 'Asia/Almaty',
    viewport: { width: 1440, height: 900 },
    reducedMotion: 'reduce',
    bypassCSP: false,
  })
  const desktopMonitor = monitor(desktop, 'desktop')
  await installCspTrap(desktop)
  desktop.setDefaultTimeout(5000)

  await desktop.goto(url)
  await desktop.locator('.hero').waitFor()
  await desktop.waitForLoadState('networkidle')
  const desktopBg = await desktop.evaluate(
    () => getComputedStyle(document.querySelector('.heroImg')).backgroundImage,
  )
  const desktopAvatarBg = await desktop.evaluate(
    () => getComputedStyle(document.querySelector('.avatar')).backgroundImage,
  )
  assert.match(desktopBg, /\/ant\.webp/)
  assert.doesNotMatch(desktopBg, /\/ant-mobile\.webp/)
  assert.match(desktopAvatarBg, /\/avatars\.webp/)

  const desktopResources = [...desktopMonitor.paths]
  assert.ok(
    desktopResources.some((p) => p === '/ant.webp'),
    'desktop hero should load /ant.webp',
  )
  assert.ok(
    desktopResources.some((p) => p === '/avatars.webp'),
    'desktop should load /avatars.webp',
  )
  assert.equal(
    desktopResources.some((p) => p === '/ant-mobile.webp'),
    false,
    'desktop must not fetch /ant-mobile.webp',
  )
  assert.equal(
    desktopResources.some((p) => p === '/avatars.png'),
    false,
    'desktop must not fetch /avatars.png',
  )

  const desktopCsp = await desktop.evaluate(() => window.__cspViolations)
  assert.deepEqual(desktopCsp, [], 'desktop CSP violations')
  assert.deepEqual(desktopMonitor.issues, [], 'desktop errors')
  await desktop.close()

  console.log('Strict CSP, responsive WebP images, lazy Create and lazy EN/KZ locales OK')
} finally {
  await browser?.close()
  const exited = once(server, 'exit')
  server.kill()
  await exited
  rmSync(temp, { recursive: true, force: true })
}
