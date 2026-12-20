import { launchBrowser, isKnownWebKitViewportWarning } from './browser-launch.mjs'
import { chromium, firefox, webkit } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
let server, dir
let baseUrl = process.env.ANT_TEST_URL
if (!baseUrl) {
  dir = mkdtempSync(join(tmpdir(), 'ant-browsers-'))
  server = spawn(process.execPath, ['server/main.ts'], {
    env: { ...process.env, ANT_DATA: dir, HOST: '127.0.0.1', PORT: '0', PUBLIC_URL: '', BOT_TOKEN: '' },
    stdio: ['ignore', 'pipe', 'inherit'],
  })
  baseUrl = String((await once(server.stdout, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)
}
const allEngines = [chromium, firefox, webkit]
const engineFilter = (process.env.ANT_BROWSERS || '')
  .split(',')
  .map((s) => s.trim().toLowerCase())
  .filter(Boolean)
const engines = engineFilter.length
  ? allEngines.filter((e) => engineFilter.includes(e.name()))
  : allEngines
const results = []
try {
  for (const engine of engines) {
    let browser
    try {
      browser = await launchBrowser(engine)
      const page = await browser.newPage({
        viewport: { width: 390, height: 844 },
        reducedMotion: 'reduce',
        timezoneId: 'Asia/Almaty',
      })
      page.setDefaultTimeout(6000)
      const errors = []
      const expectedWarnings = []
      page.on('pageerror', (e) => errors.push(e.message))
      page.on('console', (e) => {
        if (isKnownWebKitViewportWarning(engine, e.text())) expectedWarnings.push(e.text())
        else if (e.type() === 'error') errors.push(e.text())
      })
      await page.goto(baseUrl + '/')
      await page.locator('.hero').waitFor()
      await page.locator('.mobile button').nth(1).click()
      await page.getByRole('searchbox').fill('Закончить')
      assert.equal(await page.locator('.list > button').count(), 1)
      await page.getByRole('searchbox').fill('xyznotfound')
      await page.getByText('Ничего не найдено', { exact: true }).waitFor()
      await page.getByRole('searchbox').fill('')
      await page.getByLabel('Сортировка').selectOption('recent')
      await page.locator('.createBtn').click()
      await page.getByRole('button', { name: 'Повторяющаяся', exact: true }).click()
      await page.getByRole('button', { name: 'Будни', exact: true }).click()
      for (const code of ['RU', 'EN', 'KZ']) {
        await page.locator('.taskHead select').selectOption(code)
        for (const width of [320, 390, 768, 1440]) {
          await page.setViewportSize({ width, height: 900 })
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth))
        }
      }
      await page.setViewportSize({ width: 390, height: 844 })
      await page.locator('#taskTitle').fill('My task')
      await page.keyboard.press('Escape')
      await page.locator('.createBtn').click()
      assert.equal(await page.locator('#taskTitle').inputValue(), 'My task')
      assert.equal(await page.locator('.weekRow button[aria-pressed=true]').count(), 5)
      await page.screenshot({ path: 'qa/audit-' + engine.name() + '.png' })
      assert.deepEqual(errors, [])
      results.push({
        engine: engine.name(),
        status: 'passed',
        expectedWarnings,
        checks:
          'Search, empty search, sorting, RU/EN/KZ, widths 320/390/768/1440, recurring days, draft restore, console',
      })
    } catch (e) {
      results.push({ engine: engine.name(), status: 'failed', error: String(e).slice(0, 1000) })
    } finally {
      await browser?.close()
    }
  }
} finally {
  if (server) {
    const exited = once(server, 'exit')
    server.kill()
    await exited
  }
  if (dir) rmSync(dir, { recursive: true, force: true })
}
writeFileSync('qa/browsers.json', JSON.stringify(results, null, 2))
console.log(results)
assert(results.every((r) => r.status === 'passed'))
