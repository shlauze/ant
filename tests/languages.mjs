import { launchBrowser } from './browser-launch.mjs'
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { mkdtempSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
const temp = mkdtempSync(join(tmpdir(), 'ant-locales-'))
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
  browser = await launchBrowser(chromium)
  const p = await browser.newPage({
    locale: 'ru-RU',
    timezoneId: 'Asia/Almaty',
    viewport: { width: 390, height: 844 },
    reducedMotion: 'reduce',
    bypassCSP: true,
  })
  const errors = []
  p.on('pageerror', (e) => errors.push(e.message))
  p.setDefaultTimeout(4000)
  await p.goto(url)
  await p.locator('.hero').waitFor()
  const locales = { RU: 'ru-RU', EN: 'en-GB', KZ: 'kk-KZ' }
  const choose = async (code, inForm = false) => {
    await p.locator((inForm ? '.taskHead' : 'header') + ' .langPicker select').selectOption(code)
    await p.locator(`html[lang="${locales[code]}"]`).waitFor()
  }
  const snap = async (name) => {
    await p.mouse.move(0, 0)
    await p.evaluate(() => document.fonts.ready)
    await p.screenshot({ path: 'qa/weekly-' + name + '.png', animations: 'disabled' })
    assert(
      await p.evaluate(
        () =>
          document.documentElement.scrollWidth <= innerWidth &&
          Array.from(document.querySelectorAll('dialog,.taskScroll')).every(
            (n) => n.scrollWidth <= n.clientWidth + 1,
          ),
      ),
      name,
    )
  }
  const button = (name) => p.getByRole('button', { name, exact: true }).last()
  const visibleRussian = async () =>
    p.evaluate(() =>
      [...(document.querySelector('dialog[open]') || document.body).querySelectorAll('*')]
        .filter(
          (n) =>
            n.offsetHeight &&
            n.tagName !== 'OPTION' &&
            n.tagName !== 'SELECT' &&
            [...n.childNodes].some((c) => c.nodeType === 3 && /[А-ЯЁа-яё]/.test(c.textContent)),
        )
        .map((e) => e.innerText.slice(0, 60)),
    )
  const shot = async (code) => {
    await choose(code)
    await snap('home-' + code)
    if (code === 'KZ') {
      assert.equal(await p.locator('html').getAttribute('lang'), 'kk-KZ')
      assert.match(
        await p.locator('.hero .date').innerText(),
        /^[А-ЯӘІҚҰҮӨҒҢҺа-яәіқұүөғңһ]+, \d+ [а-яәіқұүөғңһ]+$/iu,
      )
    }
    await p.locator('.createBtn').click()
    await p.locator('.frequency button').last().click()
    await p.locator('.presetDays button').nth(1).click()
    await p.locator('.weekRow button').nth(1).click()
    await p.locator('.weekRow button').nth(3).click()
    await p.locator('.taskTemplates button').nth(2).click()
    await p.locator('.taskScroll').evaluate((e) => (e.scrollTop = 0))
    await snap(code)
    if (code === 'EN') assert.deepEqual(await visibleRussian(), [], 'Russian in English form')
    await p.keyboard.press('Escape')
    await p.locator('.createBtn').click()
    if (await p.locator('.templateHead button').count()) await p.locator('.templateHead button').click()
    await p.keyboard.press('Escape')
  }
  for (const code of ['RU', 'KZ', 'EN']) await shot(code)
  await choose('EN')
  await p.reload()
  await p.locator('.hero').waitFor()
  assert.equal(await p.locator('html').getAttribute('lang'), 'en-GB')
  for (const i of [0, 1, 3, 4]) {
    await p.locator('.mobile button').nth(i).click()
    assert.deepEqual(await visibleRussian(), [], 'Russian on tab ' + i)
  }
  await p.locator('.mobile button').first().click()
  await p.locator('.createBtn').click()
  await button('Repeating').click()
  await button('Weekends').click()
  await p.locator('.weekRow button').nth(5).click()
  await p.locator('.weekRow button').nth(6).click()
  await p.getByText('Select at least one day of the week.').waitFor()
  await button('Weekdays').click()
  await button('Tuesday').click()
  await button('Thursday').click()
  await p.locator('.clockFields select').first().selectOption('17')
  await p.locator('.clockFields select').last().selectOption('45')
  await p.locator('#taskTitle').fill('Мой проект')
  await p.locator('#taskResult').fill('Пример отчёта')
  await p.locator('.templateHead button').click()
  assert.equal(await p.locator('.weekRow').count(), 0)
  await p.locator('.templateHead button').click()
  assert.equal(await p.locator('.weekRow button[aria-pressed=true]').count(), 3)
  await choose('KZ', true)
  await p.setViewportSize({ width: 320, height: 640 })
  await snap('320')
  await p.setViewportSize({ width: 768, height: 1024 })
  await snap('768')
  await p.setViewportSize({ width: 1440, height: 900 })
  await snap('desktop')
  await choose('EN', true)
  await p.setViewportSize({ width: 390, height: 844 })
  await p.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
  const audit = await p.evaluate(async () =>
    (
      await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
      })
    ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  )
  assert.deepEqual(audit, [], 'axe accessibility issues')
  assert.equal(await p.locator('#taskTitle').inputValue(), 'Мой проект')
  await button('Continue').click()
  await snap('review')
  await button('Create profile or sign in').click()
  await p.locator('[name=name]').fill('Test')
  await p.locator('[name=login]').fill('testuser')
  await p.locator('[name=password]').fill('test-12345')
  await p.locator('[name=accept]').check()
  await button('Start').click()
  await p.locator('.taskAccept input').check()
  await button('Start commitment').click()
  await button('Stop repeating').waitFor()
  const state = async () => (await (await p.request.get(url + '/api/state')).json()).mine[0]
  const active = await state()
  assert.deepEqual(active.repeat, { days: [1, 3, 5], time: '17:45' })
  assert.equal(active.title, 'Мой проект')
  assert(active.nextDue)
  await p.keyboard.press('Escape')
  await p.getByTestId('push-onboarding').getByRole('button', { name: 'Not now', exact: true }).click()
  await p.locator('.mobile button').nth(1).click()
  await button('Repeating').click()
  await p.getByText('Мой проект', { exact: true }).first().click()
  await button('Stop repeating').click()
  await button('Confirm').click()
  await p.locator('dialog').waitFor({ state: 'detached' })
  assert.equal((await state()).nextDue, undefined)
  assert.equal((await state()).status, 'active')
  assert.deepEqual(errors, [])
  console.log('EN/KZ/RU, saved language, schedule, demo transfer, activation and stop OK')
} finally {
  await browser?.close()
  server.kill()
  rmSync(temp, { force: true, recursive: true })
}
