import { chromium, devices } from 'playwright-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const externalUrl = process.env.ANT_TEST_URL
const temp = externalUrl ? '' : mkdtempSync(join(tmpdir(), 'ant-qa-'))
const server = externalUrl
  ? null
  : spawn(process.execPath, ['server/main.ts'], {
      env: {
        ...process.env,
        ANT_DATA: temp,
        HOST: '127.0.0.1',
        PORT: '0',
        PUBLIC_URL: '',
        BOT_TOKEN: '',
      },
      stdio: ['ignore', 'pipe', 'inherit'],
    })
let browser
try {
  const url =
    externalUrl ||
    String((await once(server.stdout, 'data'))[0])
      .trim()
      .split(' ')
      .at(-1)
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] })
  const page = await browser.newPage({ locale: 'ru-RU', bypassCSP: true, reducedMotion: 'reduce' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.route(
    '**/api/state*',
    async (route) => {
      await new Promise((r) => setTimeout(r, 800))
      await route.continue()
    },
    { times: 1 },
  )
  const audit = async (label) => {
    const result = await page.evaluate(async () =>
      (
        await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
        })
      ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    )
    assert.deepEqual(result, [], label)
    console.log(label, JSON.stringify(result))
  }
  const errors = []
  page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push(r.url() + ' -> ' + r.status())
  })
  await page.goto(url)
  await page.getByRole('status').first().waitFor()
  await page.screenshot({ path: 'qa/loading.png' })
  await page.locator('.hero').waitFor({ timeout: 6500 })
  await page.evaluate(() => document.fonts.ready)
  await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
  await page.keyboard.press('Tab')
  assert(await page.evaluate(() => document.activeElement.matches(':focus-visible')))
  await page.keyboard.press('Enter')
  await page.evaluate(() => document.activeElement.blur())
  for (const [width, height] of [
    [1440, 900],
    [375, 812],
    [320, 640],
    [768, 1024],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await page.screenshot({ path: 'qa/' + width + '.png', animations: 'disabled' })
    if ([1440, 390].includes(width)) await audit(width)
    assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), true)
  }
  await page.locator('.heroFocus').waitFor()
  await page.locator('.heroFocus').click()
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.locator('.deadlineAnt').scrollIntoViewIfNeeded()
  await page.waitForFunction(() => {
    const img = document.querySelector('.deadlineAnt')
    return img && img.complete && img.naturalWidth === 840 && img.naturalHeight === 504
  })
  const antCheck = await page.evaluate(() => {
    const img = document.querySelector('.deadlineAnt')
    const btn = document.querySelector('.deadlineCta')
    const ir = img.getBoundingClientRect()
    const br = btn.getBoundingClientRect()
    return {
      alt: img.getAttribute('alt'),
      pointerEvents: getComputedStyle(img).pointerEvents,
      naturalWidth: img.naturalWidth,
      naturalHeight: img.naturalHeight,
      bottomGap: ir.bottom - br.top,
    }
  })
  assert.equal(antCheck.alt, '', 'deadlineAnt must have empty alt')
  assert.equal(antCheck.pointerEvents, 'none', 'deadlineAnt must have pointer-events: none')
  assert.equal(antCheck.naturalWidth, 840)
  assert.equal(antCheck.naturalHeight, 504)
  assert.ok(antCheck.bottomGap <= 2 && antCheck.bottomGap >= -2, `unexpected gap: ${antCheck.bottomGap}`)
  await page.locator('.deadline').screenshot({ path: 'qa/deadline-390.png', animations: 'disabled' })
  await page.setViewportSize({ width: 1440, height: 900 })
  await page.locator('.deadline').screenshot({ path: 'qa/deadline-1440.png', animations: 'disabled' })
  await page.setViewportSize({ width: 320, height: 640 })
  await page.locator('.deadline').screenshot({ path: 'qa/deadline-320.png', animations: 'disabled' })
  await page.setViewportSize({ width: 390, height: 844 })
  await page.locator('.deadlineCta').click()
  await page.getByRole('dialog').waitFor()
  await page.keyboard.press('Escape')
  await page.getByRole('dialog').waitFor({ state: 'detached' })
  await page.locator('.installTip button').first().click()
  await page.getByText('iPhone', { exact: true }).click()
  await page.screenshot({ path: 'qa/install.png' })
  await page.keyboard.press('Escape')
  await page.locator('.createBtn').click()
  await page.getByRole('button', { name: 'Проект', exact: true }).click()
  await page.getByRole('button', { name: 'Продолжить' }).click()
  await page.getByRole('heading', { name: 'Проверьте условия' }).waitFor()
  await page.screenshot({ path: 'qa/create.png' })
  await audit('create')
  await page.keyboard.press('Escape')
  for (const k of ['Цели', 'Пати', 'Статистика']) {
    await page.locator('.mobile').getByText(k, { exact: true }).click()
    await page.screenshot({ path: 'qa/' + k + '.png', fullPage: true })
    await audit(k)
  }
  await page.getByRole('button', { name: /^Профиль ·/ }).click()
  await page.locator('dialog select').selectOption('light')
  await page.keyboard.press('Escape')
  await page.locator('.mobile').getByText('Главная').click()
  await audit('light')
  await page.screenshot({ path: 'qa/light.png' })
  await page.locator('.deadline').screenshot({ path: 'qa/deadline-light.png', animations: 'disabled' })
  for (const [device, tab, instruction] of [
    ['iPhone 13', 'iPhone', 'Safari'],
    ['Pixel 5', 'Android', 'Chrome'],
  ]) {
    const phone = await browser.newPage({ ...devices[device], locale: 'ru-RU', reducedMotion: 'reduce' })
    phone.on('pageerror', (e) => errors.push(tab + ' pageerror: ' + e.message))
    phone.on('response', (r) => {
      if (r.status() >= 400) errors.push(tab + ' ' + r.url() + ' -> ' + r.status())
    })
    phone.setDefaultTimeout(6000)
    await phone.goto(url)
    const banner = phone.locator('.installTip')
    await banner.waitFor()
    assert((await banner.innerText()).includes(instruction))
    await banner.locator('button').first().click()
    await phone.getByRole('dialog').waitFor()
    assert.equal(await phone.locator('dialog .selected').innerText(), tab)
    await phone.evaluate(() => document.fonts.ready)
    await phone.screenshot({ path: 'qa/' + tab + '.png', animations: 'disabled' })
    await phone.getByText('Понятно', { exact: true }).click()
    await phone.reload()
    await phone.locator('.hero').waitFor()
    assert.equal(await banner.count(), 0)
    await phone.getByRole('button', { name: /^Профиль ·/ }).click()
    await phone.getByRole('dialog').getByText('На главный экран', { exact: true }).click()
    assert.equal(await phone.locator('dialog .selected').innerText(), tab)
    await phone.close()
    console.log(tab, '— подсказка при первом входе, скрытие и повторное открытие проверены')
  }
  assert.deepEqual(errors, [], 'QA runtime/network errors')
} finally {
  await browser?.close()
  if (server && server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit')
    server.kill()
    await exited
  }
  if (temp) rmSync(temp, { recursive: true, force: true })
}
