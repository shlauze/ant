import assert from 'node:assert/strict'
import { chromium, firefox, webkit } from 'playwright-core'
import { launchBrowser, isKnownWebKitViewportWarning } from './browser-launch.mjs'
import { mkdtempSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const engines = [chromium, firefox, webkit].filter((engine) =>
  (process.env.ANT_BROWSERS || 'chromium').split(',').includes(engine.name()),
)
assert.ok(engines.length)
const dir = mkdtempSync(join(tmpdir(), 'ant-push-onboarding-'))
const server = spawn(process.execPath, ['server/main.ts'], {
  env: {
    ...process.env,
    ANT_DATA: dir,
    HOST: '127.0.0.1',
    PORT: '0',
    PUBLIC_URL: '',
    BOT_TOKEN: '',
    ANT_POSTHOG_MODE: 'off',
    ANT_REMOTE_BACKUP_MODE: 'off',
    ANT_EMAIL_MODE: 'off',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const IOS =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1'
const ANDROID =
  'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36'
const cases = [
  {
    name: 'desktop-allow',
    width: 1440,
    height: 900,
    lang: 'RU',
    target: 'granted',
    enable: 'Включить уведомления',
    done: 'Продолжить',
  },
  {
    name: 'android-deny',
    width: 360,
    height: 640,
    lang: 'EN',
    ua: ANDROID,
    target: 'denied',
    enable: 'Enable notifications',
    done: 'Not now',
  },
  {
    name: 'iphone-install',
    width: 280,
    height: 653,
    lang: 'KZ',
    ua: IOS,
    target: 'unsupported',
    done: 'Қазір емес',
  },
  {
    name: 'iphone-standalone',
    width: 390,
    height: 844,
    lang: 'RU',
    ua: IOS,
    standalone: true,
    target: 'granted',
    enable: 'Включить уведомления',
    done: 'Продолжить',
  },
  {
    name: 'landscape-dismiss',
    width: 568,
    height: 320,
    lang: 'EN',
    ua: ANDROID,
    target: 'default',
    enable: 'Enable notifications',
    done: 'Not now',
  },
  {
    name: 'desktop-prior-block',
    width: 1280,
    height: 720,
    lang: 'RU',
    initial: 'denied',
    target: 'denied',
    done: 'Не сейчас',
  },
]
try {
  const url = String((await once(server.stdout, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)
  for (const engine of engines) {
    const browser = await launchBrowser(engine)
    try {
      for (const c of cases) {
        const context = await browser.newContext({
          viewport: { width: c.width, height: c.height },
          ...(c.ua ? { userAgent: c.ua } : {}),
          ...(engine.name() !== 'firefox' && c.ua ? { isMobile: true, hasTouch: true } : {}),
          locale: 'ru-RU',
          timezoneId: 'Asia/Almaty',
          reducedMotion: 'reduce',
          bypassCSP: true,
        })
        await context.addInitScript(
          ({ lang, target, initial, standalone }) => {
            localStorage.setItem('ant.lang', lang)
            window.__antPermissionRequests = 0
            if (standalone)
              Object.defineProperty(navigator, 'standalone', { configurable: true, value: true })
            if (target === 'unsupported') {
              // Keep the real platform flow: guide only, no Notification API.
              try {
                delete window.Notification
              } catch {}
              return
            }
            let permission = initial || 'default'
            class TestNotification {
              static get permission() {
                return permission
              }
              static async requestPermission() {
                window.__antPermissionRequests++
                permission = target
                return permission
              }
              close() {}
            }
            Object.defineProperty(window, 'Notification', {
              configurable: true,
              value: TestNotification,
            })
            // Test the UI contract without needing an OS-level notification daemon.
            if (window.ServiceWorkerRegistration) {
              Object.defineProperty(ServiceWorkerRegistration.prototype, 'showNotification', {
                configurable: true,
                value: async () => {},
              })
            }
          },
          { lang: c.lang, target: c.target, initial: c.initial, standalone: c.standalone },
        )
        const page = await context.newPage()
        page.setDefaultTimeout(10000)
        const errors = []
        page.on('pageerror', (e) => errors.push(e.message))
        page.on('console', (m) => {
          if (m.type() === 'error' && !isKnownWebKitViewportWarning(engine, m.text()))
            errors.push(m.text())
        })
        const guide = page.getByTestId('push-onboarding')
        try {
          await page.goto(url + '/?auth=register')
          await page.locator('.authDialog input[name=name]').waitFor()
          const login = ('pu_' + engine.name() + '_' + c.name).replaceAll('-', '_')
          await page.locator('[name=name]').fill('QA user')
          await page.locator('[name=login]').fill(login)
          await page.locator('[name=password]').fill('qa-pass-12345')
          await page.locator('[name=accept]').check()
          const response = page.waitForResponse(
            (r) => r.url().endsWith('/api/auth') && r.request().method() === 'POST',
          )
          await page.locator('.authDialog .authSubmit').click()
          assert.equal((await (await response).json()).registered, true)
          await guide.waitFor()
          assert.equal(
            await page.evaluate(() => window.__antPermissionRequests),
            0,
            'never prompt automatically',
          )
          const bounds = await page.locator('.pushOnboardingDialog').evaluate((el) => {
            const r = el.getBoundingClientRect()
            return {
              left: r.left,
              right: r.right,
              top: r.top,
              bottom: r.bottom,
              overflow: el.scrollWidth - el.clientWidth,
            }
          })
          assert.ok(
            bounds.left >= -1 &&
              bounds.right <= c.width + 1 &&
              bounds.top >= -1 &&
              bounds.bottom <= c.height + 1 &&
              bounds.overflow <= 1,
            JSON.stringify(bounds),
          )
          await page.screenshot({ path: `qa/push-${engine.name()}-${c.name}.png` })
          if (c.enable) {
            await guide.getByRole('button', { name: c.enable, exact: true }).click()
            await page.waitForFunction(() => window.__antPermissionRequests === 1)
            if (c.target === 'granted') {
              await guide.getByText('Тестовое уведомление отправлено', { exact: true }).waitFor()
              assert.equal(await page.evaluate(() => localStorage.getItem('ant.push.enabled')), '1')
            } else if (c.target === 'denied') {
              await guide.getByText('Notification permission blocked', { exact: true }).waitFor()
              assert.equal(await guide.getByRole('button', { name: c.enable, exact: true }).count(), 0)
              assert.notEqual(await page.evaluate(() => localStorage.getItem('ant.push.enabled')), '1')
            } else {
              await guide
                .getByText('Permission was not granted. Try again or continue without notifications.', {
                  exact: true,
                })
                .waitFor()
            }
          } else {
            assert.equal(
              await guide
                .getByRole('button', {
                  name: /Enable notifications|Включить уведомления|Хабарламаларды қосу/,
                })
                .count(),
              0,
            )
            if (c.name === 'iphone-install')
              await guide
                .getByText('iPhone және iPad · iOS 16.4 немесе жаңасы', { exact: true })
                .waitFor()
          }
          await guide.getByRole('button', { name: c.done, exact: true }).click()
          await guide.waitFor({ state: 'detached' })
          await page.reload()
          await page.locator('.hero').waitFor()
          assert.equal(await guide.count(), 0, 'must not pop up again after reload')
          // The same account signing in on a fresh browser is not a new signup.
          if (c.name === 'desktop-allow') {
            const other = await browser.newContext({
              viewport: { width: 390, height: 844 },
              locale: 'ru-RU',
            })
            try {
              const loginPage = await other.newPage()
              await loginPage.goto(url + '/?auth=login')
              await loginPage.locator('.authDialog [name=login]').fill(login)
              await loginPage.locator('.authDialog [name=password]').fill('qa-pass-12345')
              const result = loginPage.waitForResponse(
                (r) => r.url().endsWith('/api/auth') && r.request().method() === 'POST',
              )
              await loginPage.locator('.authDialog .authSubmit').click()
              assert.equal((await (await result).json()).registered, false)
              await loginPage.locator('.user').getByText('QA user', { exact: true }).waitFor()
              assert.equal(await loginPage.getByTestId('push-onboarding').count(), 0)
            } finally {
              await other.close()
            }
          }
          if (c.name === 'iphone-install') {
            await page.locator('header .bell').click()
            await page.getByRole('button', { name: 'Push-хабарламаларды қосу', exact: true }).click()
            await guide.waitFor()
            await guide.getByRole('button', { name: 'Қазір емес', exact: true }).click()
          }
          assert.deepEqual(errors, [], `${engine.name()} ${c.name}`)
          console.log(`PASS ${engine.name()} ${c.name}`)
        } finally {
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
  rmSync(dir, { recursive: true, force: true })
}
console.log(`Push onboarding: ${engines.length * cases.length} scenarios passed`)
