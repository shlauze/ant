import assert from 'node:assert/strict'
import { chromium, firefox, webkit } from 'playwright-core'
import { launchBrowser, isKnownWebKitViewportWarning } from './browser-launch.mjs'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

// CSS pixels: narrow foldables, small phones, landscape, tablets/split-screen,
// the mobile navigation breakpoint, laptops and wide displays.
const allProfiles = [
  ['fold-cover', 280, 653, true],
  ['small-phone', 320, 568, true],
  ['android', 360, 780, true],
  ['iphone-se', 375, 667, true],
  ['iphone', 390, 844, true],
  ['pixel', 412, 915, true],
  ['large-phone', 430, 932, true],
  ['phone-landscape', 568, 320, true],
  ['fold-open', 600, 800, true],
  ['phone-landscape-wide', 844, 390, true],
  ['mobile-breakpoint', 740, 840, true],
  ['desktop-breakpoint', 741, 840, false],
  ['tablet-mini', 768, 1024, true],
  ['tablet-landscape', 1024, 768, true],
  ['tablet-pro', 1024, 1366, true],
  ['laptop', 1280, 720, false],
  ['desktop', 1440, 900, false],
  ['wide-desktop', 1920, 1080, false],
  ['ultrawide', 2560, 1080, false],
]
const profileFilter = process.env.ANT_DEVICE_PROFILES?.split(',').filter(Boolean)
const profiles = profileFilter ? allProfiles.filter(([name]) => profileFilter.includes(name)) : allProfiles
assert.ok(profiles.length, 'ANT_DEVICE_PROFILES must select at least one profile')
const engines = [chromium, firefox, webkit].filter((engine) =>
  (process.env.ANT_BROWSERS || 'chromium,firefox,webkit').split(',').includes(engine.name()),
)
assert.ok(engines.length, 'ANT_BROWSERS must select at least one engine')
const dir = mkdtempSync(join(tmpdir(), 'ant-responsive-'))
const server = spawn(process.execPath, ['server/main.ts'], {
  env: {
    ...process.env,
    ANT_DATA: dir,
    ANT_FLAGS: 'all,!ff_multi_party,!ff_weekly_report_llm',
    ANT_POSTHOG_MODE: 'off',
    ANT_REMOTE_BACKUP_MODE: 'off',
    ANT_EMAIL_MODE: 'off',
    HOST: '127.0.0.1',
    PORT: '0',
    PUBLIC_URL: '',
    BOT_TOKEN: '',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const results = []
const langCodes = { RU: 'ru-RU', EN: 'en-GB', KZ: 'kk-KZ' }
try {
  const baseUrl = String((await once(server.stdout, 'data'))[0]).trim().split(' ').at(-1)
  for (const engine of engines) {
    const browser = await launchBrowser(engine)
    try {
      for (const [name, width, height, touch] of profiles) {
        const context = await browser.newContext({
          viewport: { width, height },
          // Firefox does not implement mobile emulation; exercise the same CSS
          // viewport and input flows on Gecko without pretending it is iOS.
          ...(engine.name() === 'firefox' ? {} : { isMobile: touch, hasTouch: touch }),
          locale: 'ru-RU',
          timezoneId: 'Asia/Almaty',
          reducedMotion: 'reduce',
        })
        const page = await context.newPage()
        page.setDefaultTimeout(8000)
        const errors = []
        const expectedWarnings = []
        const failures = []
        let step = 'load'
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('console', (e) => {
          if (isKnownWebKitViewportWarning(engine, e.text())) expectedWarnings.push(e.text())
          else if (e.type() === 'error') errors.push(e.text())
        })
        const check = async (label) => {
          step = label
          // Compare against the CSS viewport configured by the test, not
          // innerWidth (which may itself expand due to overflow on mobile).
          const geometry = await page.evaluate(() => {
            const visible = (el) => {
              const r = el.getBoundingClientRect()
              return r.width > 0 && r.height > 0 && getComputedStyle(el).visibility !== 'hidden'
            }
            const rect = (el) => {
              const r = el.getBoundingClientRect()
              return { left: r.left, right: r.right, top: r.top, bottom: r.bottom, width: r.width, scrollWidth: el.scrollWidth, clientWidth: el.clientWidth }
            }
            const dialogs = [...document.querySelectorAll('dialog[open]')].filter(visible).map(rect)
            const navigation = [...document.querySelectorAll('header .topbar, header .userBlock, nav.mobile, nav.desktop')].filter(visible).map(rect)
            return { scrollWidth: document.documentElement.scrollWidth, innerWidth, dialogs, navigation }
          })
          if (geometry.scrollWidth > width + 1 || geometry.innerWidth > width + 1) {
            failures.push(`${label}: document overflow ${geometry.scrollWidth}/${geometry.innerWidth} > ${width}`)
          }
          for (const d of geometry.dialogs) {
            if (d.scrollWidth > d.clientWidth + 1) failures.push(`${label}: dialog content overflow ${d.scrollWidth} > ${d.clientWidth}`)
            if (d.left < -1 || d.right > width + 1 || d.top < -1 || d.bottom > height + 1) {
              failures.push(`${label}: dialog outside viewport ${JSON.stringify(d)}`)
            }
          }
          for (const n of geometry.navigation) {
            if (n.scrollWidth > n.clientWidth + 1) failures.push(`${label}: nav content overflow ${n.scrollWidth} > ${n.clientWidth}`)
            if (n.left < -1 || n.right > width + 1) failures.push(`${label}: nav outside viewport ${JSON.stringify(n)}`)
          }
        }
        const close = async () => {
          await page.locator('dialog[open]').last().getByRole('button', { name: 'Закрыть', exact: true }).click()
          await page.locator('dialog[open]').waitFor({ state: 'detached' })
        }
        const nav = (desktop, mobile) => page.locator(width <= 740 ? 'nav.mobile button' : 'nav.desktop button').nth(width <= 740 ? mobile : desktop)
        try {
          await page.goto(baseUrl)
          await page.locator('.hero').waitFor()
          await page.evaluate(() => document.fonts.ready)
          await check('home')
          await page.getByRole('button', { name: /Тарифы и возможности/ }).click()
          const plans = page.getByTestId('plans')
          await plans.locator('.tierPrice').waitFor()
          for (const plan of ['Pro', 'Party', 'Free']) {
            await plans.getByRole('button', { name: plan, exact: true }).click()
            await plans.locator('.planName').filter({ hasText: 'ANT ' + plan }).waitFor()
            await check('plan-' + plan)
          }
          await close()
          await nav(1, 1).click()
          await page.getByRole('searchbox').waitFor()
          await check('goals')
          await page.locator('.list > button').first().click()
          // The sheet shell also exists during lazy loading. Wait for the actual
          // goal before measuring or clicking the close button on a moving sheet.
          await page.locator('dialog[open] .sheetBody').getByText('История и условия', { exact: true }).waitFor()
          await check('goal-detail')
          await close()
          await nav(2, 3).click()
          await check('party')
          await nav(3, 4).click()
          await check('stats')
          await page.locator('header .bell').click()
          await page.locator('dialog[open] .sheetBody').waitFor()
          await check('notifications')
          await close()
          await page.locator('header .user').click()
          await page.getByRole('button', { name: 'Создать личный профиль', exact: true }).waitFor()
          await check('profile')
          await page.getByRole('button', { name: 'Создать личный профиль', exact: true }).click()
          await page.locator('.authDialog input[name=password]').waitFor()
          await check('registration')
          await page.locator('.authDialog [role=tab]').first().click()
          await check('login')
          await close()
          await nav(0, 0).click()
          await page.locator('.hero').waitFor()
          if (width <= 740) await page.locator('.createBtn').click()
          else await page.locator('.hero .primary').click()
          await page.locator('#taskTitle').waitFor()
          await check('create')
          await page.locator('#taskTitle').fill('A long synthetic commitment title — '.repeat(3))
          await page.getByRole('button', { name: /Формат отчёта/ }).click()
          await page.locator('.taskOptions[open]').waitFor()
          await check('create-options')
          await page.getByRole('button', { name: 'Закрыть выбор', exact: true }).click()
          await close()
          // All three localized labels on narrow & boundary layouts as well as desktop.
          if ([280, 320, 390, 740, 741, 1024, 1440].includes(width)) {
            for (const code of ['EN', 'KZ', 'RU']) {
              await page.locator('header .langPicker select').selectOption(code)
              await page.waitForFunction((lang) => document.documentElement.lang === lang, langCodes[code])
              // Load localized glyphs before measuring or navigating away.
              await page.evaluate(async (language) => {
                await new Promise(resolve => requestAnimationFrame(resolve))
                if (language === 'KZ') {
                  const faces = await document.fonts.load('400 16px "Inter Variable"', 'Қазақ')
                  if (!faces.length) throw new Error('Missing Inter font for Kazakh text')
                }
                await document.fonts.ready
              }, code)
              await check(`home-${code}`)
            }
          }
          step = 'landing'
          await page.goto(baseUrl + '/about')
          await page.locator('.heroCtas').first().waitFor()
          await page.evaluate(() => document.fonts.ready)
          await check('landing')
          if (errors.length) failures.push(...errors.map((error) => `runtime: ${error}`))
        } catch (e) {
          failures.push(`${step}: ${String(e).slice(0, 1500)}`)
        } finally {
          const status = failures.length ? 'failed' : 'passed'
          if (failures.length) await page.screenshot({ path: `qa/responsive-${engine.name()}-${name}.png` }).catch(() => {})
          results.push({ engine: engine.name(), profile: name, width, height, status, failures, expectedWarnings })
          console.log(`${engine.name()} ${name} ${width}x${height}: ${status}${failures.length ? ` — ${failures.join('; ')}` : ''}`)
          await context.close()
        }
      }
    } finally {
      await browser.close()
    }
  }
} finally {
  const exited = once(server, 'exit')
  server.kill()
  await exited
  writeFileSync('qa/responsive.json', JSON.stringify(results, null, 2))
  rmSync(dir, { recursive: true, force: true })
}
assert.ok(results.length === profiles.length * engines.length && results.every((r) => r.status === 'passed'), 'Responsive matrix failed; see qa/responsive.json')
