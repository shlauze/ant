import { launchBrowser } from './browser-launch.mjs'
import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
const dir = mkdtempSync(join(tmpdir(), 'ant-composer-'))
const server = spawn(process.execPath, ['server/main.ts'], {
  env: { ...process.env, ANT_DATA: dir, HOST: '127.0.0.1', PORT: '0', PUBLIC_URL: '', BOT_TOKEN: '' },
  stdio: ['ignore', 'pipe', 'inherit'],
})
let browser
try {
  const url = String((await once(server.stdout, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)
  browser = await launchBrowser(chromium)
  const page = await browser.newPage({
    locale: 'ru-RU',
    timezoneId: 'Asia/Almaty',
    viewport: { width: 1440, height: 900 },
    bypassCSP: true,
    reducedMotion: 'reduce',
  })
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  page.on('console', (m) => {
    if (m.type() === 'error') errors.push(m.text())
  })
  page.on('response', (r) => {
    if (r.status() >= 400) errors.push([r.url().split('?')[0], r.status()])
  })
  page.setDefaultTimeout(5000)
  const button = (name) => page.getByRole('button', { name, exact: typeof name === 'string' }).last()
  const click = (name) => button(name).click()
  const open = () => click('Новое обязательство')
  const title = page.locator('#taskTitle'),
    result = page.locator('#taskResult')
  const snap = async (name) => {
    await page.mouse.move(0, 0)
    await page.evaluate(() => document.fonts.ready)
    const overflow = await page
      .locator('.composerDialog, .taskOptions, .taskScroll, .optionBody')
      .evaluateAll((items) =>
        items
          .map((el) => [el.className, el.scrollWidth - el.clientWidth])
          .filter(([, diff]) => diff > 1),
      )
    assert.deepEqual(overflow, [], name)
    await page.screenshot({ path: 'qa/composer-' + name + '.png', animations: 'disabled' })
  }
  const audit = async (name) => {
    const issues = await page.evaluate(async () =>
      (
        await window.axe.run(document, {
          runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
        })
      ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
    )
    console.log(name, JSON.stringify(issues))
    assert.deepEqual(issues, [])
  }
  await page.goto(url + '/?new=1')
  await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })
  await title.waitFor()
  assert.equal(new URL(page.url()).search, '')
  await page.evaluate(async () => {
    const image = new Image()
    image.src = '/task-icons.webp'
    await image.decode()
  })
  await snap('1440')
  await audit('Пустая форма')
  for (const [width, height] of [
    [827, 750],
    [768, 1024],
    [320, 640],
    [390, 844],
  ]) {
    await page.setViewportSize({ width, height })
    await snap(width === 390 ? 'mobile' : width)
    assert(await button('Продолжить').evaluate((n) => n.getBoundingClientRect().bottom <= innerHeight))
    const clipped = await page.locator('.taskScroll').evaluate((scroll) => {
      const bounds = scroll.getBoundingClientRect()
      return [...scroll.querySelectorAll('#taskTitle, #taskResult, .taskDeadline, .peerSetup summary')]
        .filter((field) => {
          const rect = field.getBoundingClientRect()
          return rect.top < bounds.top - 1 || rect.bottom > bounds.bottom + 1
        })
        .map((field) => field.id || field.textContent)
    })
    assert.deepEqual(clipped, [], 'Initial fields obscured at width ' + width)
  }
  const price = page.locator('.peerSetup summary').filter({ hasText: 'Цена слова' })
  await price.focus()
  await page.keyboard.press('Enter')
  await page.locator('.pledgeHelp button').waitFor()
  await snap('pledge-help')
  await page.keyboard.press('Enter')
  await page.locator('.pledgeHelp button').waitFor({ state: 'hidden' })
  await click('Продолжить')
  await page.locator('#titleError').waitFor()
  await page.waitForFunction(() => document.activeElement.id === 'taskTitle')
  await snap('error')
  await title.fill('Собрать новый стол')
  await page.keyboard.press('Enter')
  assert.equal(await result.evaluate((e) => e === document.activeElement), true)
  await result.fill('Фото готового стола')
  await click('Учёба')
  await click('Отменить')
  assert.equal(await title.inputValue(), 'Собрать новый стол')
  await click('Спорт')
  await page.locator('.taskScroll').evaluate((n) => n.scrollTo(0, 0))
  await snap('390')
  await click(/Формат отчёта/)
  await snap('formats')
  await audit('Выбор отчёта')
  await page.keyboard.press('Escape')
  await page.locator('.taskOptions').waitFor({ state: 'detached' })
  assert.equal(await button(/Формат отчёта/).evaluate((n) => document.activeElement === n), true)
  await page.keyboard.press('Enter')
  await click('Ссылка')
  await click(/Категория Спорт/)
  await click('Работа')
  assert.equal(await title.inputValue(), 'Пробежать 5 км')
  await click('Проект')
  await page.getByTestId('peer-setup').getByText('Проверка другом', { exact: true }).waitFor()
  await page.getByTestId('peer-setup').getByText('Цена слова', { exact: true }).waitFor()
  await click(/Срок выполнения/)
  await snap('deadline')
  await audit('Выбор даты')
  await click('7 дней')
  await page
    .locator('.dateGrid')
    .getByRole('button', { name: /Завтра/ })
    .click()
  await page.getByLabel('Часы', { exact: true }).selectOption('18')
  await page.getByLabel('Минуты', { exact: true }).selectOption('35')
  await click(/Готово · Завтра, 18:35/)
  await page.keyboard.press('Escape')
  await open()
  assert.equal(await title.inputValue(), 'Собрать прототип')
  assert.equal(await page.getByTestId('peer-setup').isVisible(), true)
  await button(/Срок выполнения Завтра, 18:35/).waitFor()
  await snap('restored')
  await title.fill('Я'.repeat(100))
  await result.fill('Д'.repeat(600))
  await page.setViewportSize({ width: 320, height: 640 })
  await click('Продолжить')
  await snap('long')
  await click('Изменить условия')
  await click('Спорт')
  await page.setViewportSize({ width: 390, height: 844 })
  await click('Продолжить')
  await snap('review')
  await audit('Проверка условий')
  await click('Создать профиль или войти')
  await page.locator('[name=name]').fill('Анна')
  await page.locator('[name=login]').fill('anna_test')
  await page.locator('[name=password]').fill('test-not-a-real-password')
  await page.locator('[name=accept]').check()
  await click('Начать')
  await page.getByRole('heading', { name: 'Проверьте условия' }).waitFor()
  assert.equal(await button('Начать обязательство').isDisabled(), true)
  await page.locator('.taskAccept input').check()
  let release
  const hold = new Promise((resolve) => (release = resolve))
  await page.route('**/api/do', async (route) => {
    if (route.request().postDataJSON().action === 'activate') await hold
    await route.continue()
  })
  await click('Начать обязательство')
  await button('Сохранение…').waitFor()
  assert.equal(await button('Сохранение…').isDisabled(), true)
  await snap('saving')
  release()
  await page.getByText('История и условия').waitFor()
  await snap('success')
  const state = await page.request.get(url + '/api/state').then((r) => r.json())
  assert.equal(state.mine.length, 1)
  const goal = state.mine[0]
  assert.equal(goal.title, 'Пробежать 5 км')
  assert.equal(goal.mode, 'social')
  assert.equal(goal.proof, 'photo')
  assert.equal(new Date(goal.due).toLocaleTimeString('ru', { timeZone: 'Asia/Almaty' }), '18:35:00')
  await page.keyboard.press('Escape')
  await page
    .getByTestId('push-onboarding')
    .getByRole('button', { name: 'Не сейчас', exact: true })
    .click()
  await page.getByRole('button', { name: /^Профиль ·/ }).click()
  await page.locator('dialog select').selectOption('light')
  await page.keyboard.press('Escape')
  await open()
  assert.equal(await title.inputValue(), '')
  await click('Дом')
  await snap('light')
  await audit('Светлая тема')
  await page.setViewportSize({ width: 844, height: 390 })
  await title.fill('Один новый проект')
  await snap('landscape')
  await click('Продолжить')
  await page.getByRole('heading', { name: 'Проверьте условия' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Черновик, отмена, выбор времени, вход, отправка и повторное создание проверены')
} finally {
  await browser?.close()
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
