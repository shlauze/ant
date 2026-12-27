import assert from 'node:assert/strict'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium, firefox, webkit } from 'playwright-core'
import { launchBrowser } from './browser-launch.mjs'

// Guard the handoff from the original SVG geometry to the shipped React icons.
execFileSync(process.execPath, ['scripts/generate-ant-icons.mjs', '--check'])
const dir = mkdtempSync(join(tmpdir(), 'ant-brand-'))
const server = spawn(process.execPath, ['server/main.ts'], {
  env: { ...process.env, ANT_DATA: dir, HOST: '127.0.0.1', PORT: '0', PUBLIC_URL: '', BOT_TOKEN: '' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
const engines = (process.env.ANT_BROWSERS || 'chromium').split(',')
const results = []
try {
  const url = String((await once(server.stdout, 'data'))[0]).trim().split(' ').at(-1)
  for (const engine of [chromium, firefox, webkit].filter((e) => engines.includes(e.name()))) {
    const browser = await launchBrowser(engine)
    const output = `qa/brand/${engine.name()}`
    mkdirSync(output, { recursive: true })
    try {
      for (const theme of ['dark', 'light']) {
        // Fixture routes must reach Playwright, including after reload in WebKit.
        // A controlling PWA worker can otherwise serve requests outside page.route.
        const page = await browser.newPage({
          locale: 'ru-RU', reducedMotion: 'reduce', bypassCSP: true, serviceWorkers: 'block',
        })
        const errors = []
        page.on('pageerror', (error) => errors.push(error.message))
        await page.addInitScript((value) => {
          localStorage.setItem('ant.theme', value)
          localStorage.setItem('ant.install', '1')
        }, theme)
        await page.goto(url)
        await page.locator('.hero').waitFor()
        await page.evaluate(() => document.fonts.ready)
        await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
        const capture = async (name) => {
          assert(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), name)
          const invalid = await page.locator('[data-ant-icon]').evaluateAll((icons) => icons.filter((icon) => {
            const box = icon.getBoundingClientRect()
            if (!box.width || !box.height) return false // hidden desktop/mobile navigation
            return icon.getAttribute('aria-hidden') !== 'true' ||
              icon.getAttribute('focusable') !== 'false' ||
              getComputedStyle(icon.querySelector('g')).strokeWidth !== '1.7px'
          }).map((icon) => icon.outerHTML))
          assert.deepEqual(invalid, [], `${name}: decorative SVGs and original stroke`)
          await page.screenshot({ path: `${output}/${theme}-${name}.png`, animations: 'disabled', fullPage: name === 'empty-home' })
        }
        const audit = async (name) => {
          const violations = await page.evaluate(async () => (await window.axe.run(document, {
            runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
          })).violations.map((v) => ({ id: v.id, targets: v.nodes.map((n) => n.target) })))
          assert.deepEqual(violations, [], name)
        }
        for (const [width, height] of [[1440, 900], [390, 844], [320, 640]]) {
          await page.setViewportSize({ width, height })
          await capture(`home-${width}`)
          await audit(`home ${theme} ${width}`)
          const nav = page.locator(width > 740 ? '.desktop' : '.mobile')
          assert.equal(await nav.locator('[aria-current="page"] [data-ant-icon]').getAttribute('data-ant-icon'), 'home')
          const navColors = await nav.locator('[aria-current="page"]').evaluate((button) => ({
            text: getComputedStyle(button).color,
            stroke: getComputedStyle(button.querySelector('g')).stroke,
          }))
          assert.equal(navColors.stroke, navColors.text, 'active icon inherits theme color')
          await nav.getByRole('button', { name: 'Статистика', exact: true }).click()
          await page.locator('.summary .metric').nth(1).click()
          const day = page.locator('.chart button').first()
          const readout = page.locator('.chartReadout')
          const previous = await readout.textContent()
          await day.focus()
          await page.keyboard.press('Enter')
          assert.equal(await day.getAttribute('aria-pressed'), 'true')
          assert.notEqual(await readout.textContent(), previous)
          assert(await day.evaluate((button) => button === document.activeElement))
          await capture(`stats-${width}`)
          await audit(`weekly chart ${theme} ${width}`)
          await page.locator('.summary .metric').nth(2).click()
          await nav.getByRole('button', { name: 'Главная', exact: true }).click()
        }
        await page.setViewportSize({ width: 390, height: 844 })
        await page.locator('.mobile').getByRole('button', { name: 'Пати', exact: true }).click()
        const partyProgress = page.locator('.partyCard').getByRole('progressbar')
        assert.equal(await partyProgress.getAttribute('aria-valuenow'), '8')
        assert.equal(await partyProgress.getAttribute('aria-valuemax'), '12')
        await capture('party')
        await audit('party ' + theme)
        await page.locator('.mobile').getByRole('button', { name: 'Главная', exact: true }).click()
        const bell = page.getByRole('button', { name: 'Уведомления', exact: true })
        await bell.focus()
        await page.keyboard.press('Enter')
        await page.locator('dialog .sheetBody').waitFor()
        await page.keyboard.press('Escape')
        assert(await bell.evaluate((button) => button === document.activeElement), 'dialog restores focus')
        assert(await bell.evaluate((button) => button.matches(':focus-visible')), 'visible keyboard focus')

        await page.locator('.createBtn').click()
        await page.getByRole('button', { name: 'Проект', exact: true }).click()
        const proof = page.locator('.taskChip').filter({ hasText: 'Формат отчёта' })
        await proof.focus()
        await page.keyboard.press('Enter')
        await page.locator('.taskOptions[open]').waitFor()
        assert.equal(await page.locator('.taskOptions > section').evaluate(
          (section) => getComputedStyle(section).animationName,
        ), 'none')
        await page.keyboard.press('Escape')
        await page.locator('.taskOptions').waitFor({ state: 'detached' })
        assert(await proof.evaluate((button) => button === document.activeElement))
        await capture('composer')
        await audit('composer ' + theme)
        await page.keyboard.press('Escape')

        await page.locator('.mobile').getByRole('button', { name: 'Цели', exact: true }).click()
        await page.getByRole('searchbox').fill('no-matching-goal-12345')
        await page.getByText('Ничего не найдено', { exact: true }).waitFor()
        await capture('empty-search')
        await audit('empty search ' + theme)
        assert(await page.locator('.antArt').evaluate((img) => img.complete && img.naturalWidth > 0 && img.width >= 96 && img.alt === ''))

        // An isolated fixture exercises the no-goals / no-party surface, without modifying accounts.
        const data = await (await page.request.get(url + '/api/state')).json()
        data.mine = []
        data.reviews = []
        data.team = null
        await page.route('**/api/state*', (route) => route.fulfill({ json: data }))
        await page.reload()
        await page.locator('.hero').waitFor()
        await page.locator('.antArt').first().waitFor()
        await page.evaluate(() => document.fonts.ready)
        await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
        await capture('empty-home')
        await audit('empty home ' + theme)
        const brokenArt = await page.locator('.antArt').evaluateAll((images) => images.filter((img) => !img.complete || !img.naturalWidth || img.width < 96).length)
        assert.equal(brokenArt, 0)

        data.me.demo = false
        data.features = { ...data.features, ff_streaks_v2: true }
        data.streaks = {
          overall: { current: 7, best: 7, activeToday: true, frozenToday: false,
            weeklyFreezeAvailable: true, canRescueYesterday: false, pendingMilestone: 7,
            celebratedMilestones: [], nextMilestone: 14 },
          byChallenge: {},
        }
        await page.route('**/api/do', (route) => route.fulfill({ json: { ok: true } }))
        await page.reload()
        await page.getByRole('dialog', { name: 'Новая веха' }).waitFor()
        await page.locator('dialog .antArt').waitFor()
        await page.evaluate(() => document.fonts.ready)
        await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
        await capture('milestone')
        assert(await page.locator('.antMilestoneMascot').evaluate((img) => img.complete && img.naturalWidth > 0))
        await audit('milestone ' + theme)
        assert(await page.locator('dialog .antArt').evaluate((img) => img.complete && img.naturalWidth > 0 && img.width === 96))
        assert.deepEqual(errors, [], 'runtime errors')
        results.push({ browser: engine.name(), theme, status: 'pass', viewports: ['1440x900', '390x844', '320x640'] })
        await page.close()
      }
    } finally {
      await browser.close()
    }
  }
  assert(results.length, 'at least one browser must run')
  writeFileSync(`qa/brand/results-${engines.join('-')}.json`, JSON.stringify(results, null, 2))
  console.log(JSON.stringify(results, null, 2))
} finally {
  const exited = once(server, 'exit')
  server.kill()
  await exited
  rmSync(dir, { recursive: true, force: true })
}
