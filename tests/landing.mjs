import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const dir = mkdtempSync(join(tmpdir(), 'ant-landing-'))
const server = spawn(process.execPath, ['server/main.ts'], {
  env: {
    ...process.env,
    ANT_DATA: dir,
    HOST: '127.0.0.1',
    PORT: '0',
    PUBLIC_URL: '',
    BOT_TOKEN: '',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})

let browser
try {
  const url = String((await once(server.stdout, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] })

  // Strict CSP test on /about
  const cspPage = await browser.newPage({
    locale: 'ru-RU',
    viewport: { width: 1440, height: 900 },
    bypassCSP: false,
    reducedMotion: 'reduce',
  })
  const errors = []
  await cspPage.addInitScript(() => {
    window.__csp = []
    document.addEventListener('securitypolicyviolation', (e) => {
      window.__csp.push(`${e.violatedDirective}:${e.blockedURI || e.effectiveDirective}`)
    })
  })
  cspPage.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  cspPage.on('console', (e) => {
    if (e.type() === 'error') errors.push('console: ' + e.text())
  })
  const res = await cspPage.goto(url + '/about')
  assert.ok(res && res.ok(), 'Expected /about HTTP 200')
  await cspPage.evaluate(() => document.fonts.ready)
  await cspPage.waitForLoadState('networkidle')
  assert.deepEqual(await cspPage.evaluate(() => window.__csp), [], 'Expected 0 CSP violations on /about')
  assert.deepEqual(errors, [], 'Expected 0 runtime errors on /about')
  await cspPage.close()

  // Accessibility, responsive widths, language switching, mode switching, FAQ, light theme & CTA handoff
  const page = await browser.newPage({
    locale: 'ru-RU',
    viewport: { width: 1440, height: 900 },
    bypassCSP: true,
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(6000)
  await page.goto(url + '/about')
  await page.evaluate(() => document.fonts.ready)
  await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })

  const runAxe = async (label) => {
    const violations = await page.evaluate(async () =>
      (
        await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
        })
      ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    )
    assert.deepEqual(violations, [], label)
  }

  await runAxe('landing-dark-1440')
  await page.screenshot({ path: 'qa/landing-1440.png', fullPage: true, animations: 'disabled' })

  // Mode switcher updates content
  await page.locator('.modeTabs button[data-mode="party"]').click()
  assert.match(await page.locator('#modeBadge').innerText(), /Party/)
  await page.locator('.modeTabs button[data-mode="friend"]').click()
  assert.match(await page.locator('#modeBadge').innerText(), /Friend/)

  // FAQ accordion opens
  await page.locator('#faq details summary').first().click()
  assert.equal(await page.locator('#faq details').first().getAttribute('open'), '')

  // Responsive overflow check across phone/tablet/landscape/desktop
  for (const [w, h] of [
    [280, 653],
    [320, 568],
    [375, 667],
    [390, 844],
    [667, 375],
    [768, 1024],
    [1440, 900],
  ]) {
    await page.setViewportSize({ width: w, height: h })
    const overflow = await page.evaluate(() => ({
      sw: document.documentElement.scrollWidth,
      iw: window.innerWidth,
    }))
    assert.ok(overflow.sw <= overflow.iw, `Overflow at ${w}x${h}: ${overflow.sw} > ${overflow.iw}`)
    if (w === 390) {
      await page.screenshot({ path: 'qa/landing-390.png', fullPage: true, animations: 'disabled' })
      await runAxe('landing-dark-390')
    }
  }

  // EN/KZ/RU language switching
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('#langSelect').selectOption('EN')
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'en-GB')
  await page.locator('#langSelect').selectOption('KZ')
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'kk-KZ')
  await page.locator('#langSelect').selectOption('RU')
  assert.equal(await page.evaluate(() => document.documentElement.lang), 'ru-RU')

  // Light theme WCAG & screenshot (scroll to top first so sticky header renders cleanly)
  await page.evaluate(() => window.scrollTo(0, 0))
  await page.locator('#themeToggle').click()
  assert.equal(await page.evaluate(() => document.documentElement.dataset.theme), 'light')
  await runAxe('landing-light-1440')
  await page.screenshot({ path: 'qa/landing-light.png', fullPage: true, animations: 'disabled' })

  // Deep-link handoff: "Создать профиль" opens /?auth=register -> redesigned .authDialog
  await page.locator('.heroCtas .btnSecondary').first().click()
  await page.locator('.authDialog').waitFor()
  assert.ok(
    await page
      .locator('.authDialog [role=tab][aria-selected="true"]')
      .innerText()
      .then((t) => t === 'Регистрация'),
    'Expected register tab selected via /?auth=register',
  )
  await page.close()
  console.log(
    'Landing /about CSP, WCAG dark+light, 7 viewports, RU/EN/KZ, modes, FAQ & /?auth=register OK',
  )
} finally {
  await browser?.close()
  const exited = once(server, 'exit')
  server.kill()
  await exited
  rmSync(dir, { recursive: true, force: true })
}
