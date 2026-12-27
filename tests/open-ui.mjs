import { build } from 'vite'
import { mkdir, mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { resolve, extname } from 'node:path'
import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { launchBrowser } from './browser-launch.mjs'

const out = await mkdtemp(resolve(tmpdir(), 'ant-open-ui-'))
const types = {
  '.html': 'text/html',
  '.js': 'text/javascript',
  '.css': 'text/css',
  '.woff2': 'font/woff2',
  '.webp': 'image/webp',
}
async function fixture(page) {
  await page.route('http://ant.test/**', async (route) => {
    const name = new URL(route.request().url()).pathname.replace(/^\//, '') || 'index.html'
    try {
      await route.fulfill({
        body: await readFile(resolve(out, name)),
        contentType: types[extname(name)] || 'application/octet-stream',
      })
    } catch {
      await route.abort()
    }
  })
  await page.goto('http://ant.test/')
}
let browser
try {
  await build({
    configFile: false,
    root: resolve('design-lab'),
    publicDir: resolve('public'),
    base: '/',
    build: { outDir: out, emptyOutDir: true },
  })
  browser = await launchBrowser(chromium)
  await mkdir('qa/open-ui', { recursive: true })
  const page = await browser.newPage({ viewport: { width: 1120, height: 800 } })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await fixture(page)
  await page.evaluate(() => document.fonts.ready)
  await page.screenshot({ path: 'qa/open-ui/lab-dark-1120.png', animations: 'disabled' })
  const preset = page.getByRole('button', { name: /5\s*000 ₸/ })
  await preset.focus()
  await page.keyboard.press('Enter')
  assert.equal(await preset.getAttribute('aria-pressed'), 'true')
  assert.equal(await page.locator('.pledgeAmountInput').inputValue(), '5000')
  assert.equal(await preset.evaluate((el) => document.activeElement === el), true)
  await page.locator('.pledgeAmountInput').fill('4200')
  assert.equal(await page.locator('.antPresetPicker [aria-pressed=true]').count(), 0)
  await page.getByRole('button', { name: '+ День', exact: true }).click()
  assert.equal(await page.getByRole('progressbar').getAttribute('aria-valuenow'), '5')
  await page.getByRole('button', { name: 'Светлая тема' }).click()
  assert.equal(await page.locator('html').getAttribute('data-theme'), 'light')
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'qa/open-ui/lab-light-390.png', fullPage: true, animations: 'disabled' })
  await page.getByRole('button', { name: 'Тёмная тема' }).click()
  await page.emulateMedia({ reducedMotion: 'reduce' })
  await page.getByRole('button', { name: '100 дней', exact: true }).click()
  assert.equal(await page.getByRole('heading', { name: '100 дней подряд!' }).count(), 1)
  await page.getByRole('button', { name: 'Повторить анимацию' }).click()
  assert.equal(
    await page.locator('.antMilestoneMedal').evaluate((el) => getComputedStyle(el).animationName),
    'none',
  )
  assert.equal(
    await page
      .locator('.antProgressTrack > span')
      .evaluate((el) => getComputedStyle(el).transitionDuration),
    '0s',
  )
  for (const width of [320, 390, 1120]) {
    await page.setViewportSize({ width, height: 800 })
    assert(
      await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth),
      'horizontal overflow at ' + width,
    )
    assert.equal(
      await page.locator('.antPresetPicker').evaluate((el) => getComputedStyle(el).display),
      'grid',
    )
  }
  const touch = await browser.newPage({
    viewport: { width: 390, height: 844 },
    hasTouch: true,
    isMobile: true,
  })
  await fixture(touch)
  await touch.getByRole('button', { name: /10\s*000 ₸/ }).tap()
  assert.equal(await touch.locator('.pledgeAmountInput').inputValue(), '10000')
  await touch.close()
  assert.deepEqual(errors, [])
  console.log(
    'Open UI: keyboard, touch, custom amount, progress, theme, reduced motion, 320/390/1120px passed',
  )
} finally {
  await browser?.close()
  await rm(out, { recursive: true, force: true })
}
