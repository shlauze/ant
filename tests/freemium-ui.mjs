import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBrowser } from './browser-launch.mjs'
const dir = mkdtempSync(join(tmpdir(), 'ant-plans-ui-'))
const env = {
  ...process.env,
  ANT_DATA: dir,
  ANT_FLAGS: 'all',
  ANT_BILLING_MODE: 'manual',
  HOST: '127.0.0.1',
  PORT: '0',
  PUBLIC_URL: '',
  BOT_TOKEN: '',
  ANT_POSTHOG_MODE: 'off',
  ANT_REMOTE_BACKUP_MODE: 'off',
  ANT_EMAIL_MODE: 'off',
}
const server = spawn(process.execPath, ['server/main.ts'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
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
    viewport: { width: 1280, height: 800 },
    reducedMotion: 'reduce',
  })
  page.setDefaultTimeout(10000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))

  const state = async () => page.request.get(url + '/api/state').then((r) => r.json())
  const sheet = page.getByTestId('plans')
  const button = (scope, name) => scope.getByRole('button', { name, exact: typeof name === 'string' })
  const openPlans = async () => {
    await page.goto(url + '/?target=plans')
    await sheet.waitFor()
  }
  await openPlans()
  await button(sheet, 'Создать профиль или войти').waitFor()
  for (const width of [320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    for (const [name, price] of [
      ['Free', /^0\s*₸/],
      ['Pro', /^990\s*₸/],
      ['Party', /^2\s*490\s*₸/],
    ]) {
      await button(sheet, name).click()
      assert.match(await sheet.locator('.tierPrice').innerText(), price)
      assert.ok(
        await sheet.evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1,
        ),
        name + ' ' + width,
      )
    }
  }
  await page.setViewportSize({ width: 390, height: 844 })
  await page.screenshot({ path: 'qa/freemium-party.png', animations: 'disabled' })
  await page.setViewportSize({ width: 1280, height: 800 })
  await page.goto(url + '/?auth=register')
  await page.locator('[name=name]').fill('Synthetic QA')
  await page.locator('[name=login]').fill('qa_plans_ui')
  await page.locator('[name=password]').fill('synthetic-password-123')
  await page.locator('[name=accept]').check()
  await page.locator('.authDialog .authSubmit').click()
  await page
    .getByTestId('push-onboarding')
    .getByRole('button', { name: 'Не сейчас', exact: true })
    .click()

  await openPlans()
  await button(sheet, /Попробовать бесплатно/).click()
  await button(sheet, 'Подтвердить').click()
  await sheet.getByText(/Пробный доступ до/).waitFor()
  assert.equal((await state()).access.kind, 'trial')
  await button(sheet, 'ИИ-партнёр и аналитика').click()
  const insights = page.getByTestId('plan-insights')
  await insights.getByLabel('Вопрос партнёру').fill('как успеть в срок')
  await button(insights, 'Спросить').click()
  assert.equal(await button(insights, 'Срок').getAttribute('aria-pressed'), 'true')
  await page.goto(url + '/?new=1')
  await page.locator('#taskTitle').fill('Write a short note')
  await page.locator('#taskResult').fill('A ten word paragraph')
  await page.getByRole('checkbox', { name: /Автопроверка объёма текста/ }).check()
  await page.getByLabel('Минимум слов').fill('10')
  await button(page, 'Продолжить').last().click()
  await page.locator('.taskAccept input').check()
  await button(page, 'Начать обязательство').click()
  const modal = page.getByRole('dialog')
  await modal.getByText('История и условия').waitFor()
  await button(modal, 'Отправить отчёт').click()
  const field = modal.getByPlaceholder('Опишите результат')
  await field.fill('One two three')
  assert.ok(await button(modal, 'Отправить отчёт').isDisabled())
  await field.fill('One two three four five six seven eight nine ten')
  await button(modal, 'Отправить отчёт').click()
  await modal.getByText('История и условия').waitFor()
  assert.equal((await state()).mine[0].verified, 'auto')
  await openPlans()
  await button(sheet, /Оставить заявку/).click()
  await button(sheet, 'Подтвердить').click()
  await button(sheet, 'Отозвать заявку').click()
  const pending = await state()
  assert.equal(pending.access.kind, 'trial')
  assert.equal(pending.access.request.price, 990)
  await button(sheet, 'Подтвердить').click()
  await button(sheet, /Оставить заявку/).waitFor()
  assert.equal((await state()).access.request, undefined)
  // Exercise the manual queue using two different local accounts. There is
  // no payment provider. The temporary store is removed in the finally block.
  const buyer = await browser.newContext()
  const send = async (path, data) => {
    const res = await buyer.request.post(url + '/api/' + path, {
      headers: { 'x-ant': '1', 'idempotency-key': crypto.randomUUID() },
      data,
    })
    assert.equal(res.status(), 200)
  }
  await send('auth', {
    action: 'register',
    login: 'sample_buyer',
    name: 'Synthetic Buyer',
    password: crypto.randomUUID(),
    zone: 'Asia/Almaty',
    preference: 'social',
    obstacle: '',
    accept: true,
  })
  await send('do', { action: 'requestPlan', plan: 'party', price: 2490, accept: true })
  execFileSync(process.execPath, ['server/admin.ts', 'qa_plans_ui'], { env })
  await page.goto(url + '/')
  await button(page, /^Профиль ·/).click()
  await button(modal, 'Управление пилотом').click()
  await button(page, 'Подписки').click()
  const panel = page.getByTestId('plan-admin')
  const mrr = panel.locator('.planStats').first().locator('div').first().locator('b')
  await panel.getByText(/@sample_buyer/).waitFor()
  assert.match(await mrr.innerText(), /^0\s*₸$/)
  assert.match(await panel.innerText(), /495\s*000\s*₸/)
  assert.match(await panel.innerText(), /5\s*940\s*000\s*₸/)
  const activate = button(panel, 'Активировать на месяц')
  assert.ok(await activate.isDisabled())
  await panel.getByRole('checkbox').check()
  await activate.click()
  await activate.waitFor({ state: 'detached' })
  assert.match(await mrr.innerText(), /^2\s*490\s*₸$/)
  const paid = await buyer.request.get(url + '/api/state').then((r) => r.json())
  assert.equal(paid.access.plan, 'party')
  assert.equal(paid.access.kind, 'paid')
  await buyer.close()
  assert.deepEqual(errors, [])
  console.log('ANT Free, Pro, Party, trial, local advice, word checks and request cancellation passed')
} finally {
  await browser?.close()
  server.kill()
  await once(server, 'exit')
  rmSync(dir, { recursive: true, force: true })
}
