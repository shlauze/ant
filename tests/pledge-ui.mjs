import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBrowser } from './browser-launch.mjs'
const dir = mkdtempSync(join(tmpdir(), 'ant-pledge-ui-'))
const env = {
  ...process.env,
  ANT_DATA: dir,
  ANT_FLAGS: 'all',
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
  await page.goto(url + '/?new=1')
  await page.locator('#taskTitle').fill('Draft survives registration')
  await page.locator('#taskResult').fill('Keep the original proof')
  await page.locator('.peerSetup summary').filter({ hasText: 'Цена слова' }).click()
  await page.locator('.pledgeHelp button').click()
  await page.locator('[name=name]').fill('Synthetic QA')
  await page.locator('[name=login]').fill('qa_pledge_ui')
  await page.locator('[name=password]').fill('synthetic-password-123')
  await page.locator('[name=accept]').check()
  await page.locator('.authDialog .authSubmit').click()
  await page.getByTestId('pledge-composer').waitFor()
  assert.equal(await page.locator('#taskTitle').inputValue(), 'Draft survives registration')
  assert.equal(await page.locator('#taskResult').inputValue(), 'Keep the original proof')
  await page.keyboard.press('Escape')
  await page
    .getByTestId('push-onboarding')
    .getByRole('button', { name: 'Не сейчас', exact: true })
    .click()
  await page.getByTestId('pledge-intro').getByRole('button', { name: 'Дать слово' }).click()
  const setup = page.getByTestId('peer-setup')
  assert.equal(await setup.getByRole('checkbox', { name: 'Цена слова' }).isDisabled(), true)
  await setup.getByRole('button', { name: 'Добавить друга' }).click()
  await page.getByRole('button', { name: 'Создать приглашение в друзья' }).waitFor()
  await page.keyboard.press('Escape')
  const peer = await browser.newContext()
  const send = async (request, path, data) => {
    const res = await request.post(url + '/api/' + path, {
      headers: { 'x-ant': '1', 'idempotency-key': crypto.randomUUID() },
      data,
    })
    assert.equal(res.status(), 200)
  }
  await send(peer.request, 'auth', {
    action: 'register',
    login: 'qa_peer',
    name: 'Peer',
    password: 'synthetic-password-123',
    zone: 'Asia/Almaty',
    preference: 'social',
    obstacle: '',
    accept: true,
  })
  const me = async (request) => (await (await request.get(url + '/api/state')).json()).me.id
  await send(page.request, 'do', { action: 'friendRequest', user: await me(peer.request) })
  await send(peer.request, 'do', {
    action: 'friendRespond',
    user: await me(page.request),
    decision: 'accept',
  })
  await page.reload()
  await page.getByRole('button', { name: 'Новое обязательство', exact: true }).last().click()
  const box = page.getByTestId('pledge-composer')
  await box.waitFor()
  await page.getByRole('button', { name: /Формат отчёта/ }).click()
  await page.getByRole('button', { name: 'Текст', exact: true }).last().click()
  const privacy = page.locator('.taskSettings > details summary')
  await privacy.click()
  await page.getByLabel('Скрыть название от других').check()
  await privacy.click()
  await box.getByRole('checkbox', { name: 'Цена слова' }).check()
  await page.locator('#taskTitle').fill('Synthetic goal')
  await page.locator('#taskResult').fill('A measurable result')
  const preset = box.getByRole('button', { name: /5\s*000 ₸/ })
  await preset.focus()
  await page.keyboard.press('Enter')
  assert.equal(await preset.getAttribute('aria-pressed'), 'true')
  const amount = box.getByRole('spinbutton', { name: 'Сумма в тенге' })
  assert.equal(await amount.inputValue(), '5000')
  await amount.fill('99')
  assert.equal(await preset.getAttribute('aria-pressed'), 'false')
  await box.getByLabel('Получатель при невыполнении').selectOption('charity')
  await box.getByLabel('Название благотворительной организации').selectOption('dara')
  await page.getByRole('button', { name: 'Продолжить', exact: true }).last().click()
  await box.getByText('Проверьте сумму и получателя цены слова').waitFor()
  await page.waitForFunction(() => document.activeElement?.matches('.pledgeFields input[type=number]'))
  await box.getByLabel('Сумма в тенге').fill('1000')
  for (const [width, height] of [
    [1280, 800],
    [768, 1024],
    [390, 844],
    [320, 640],
  ]) {
    await page.setViewportSize({ width, height })
    await page.waitForFunction(
      () => {
        const field = document.querySelector('.pledgeFields input[type=number]').getBoundingClientRect()
        const area = document.querySelector('.taskScroll').getBoundingClientRect()
        return field.top >= area.top - 1 && field.bottom <= area.bottom + 1
      },
      null,
      { timeout: 3000 },
    )
    assert.equal(
      await box.evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
      'pledge box overflow at ' + width,
    )
    assert.equal(
      await page.locator('.composerDialog').evaluate((el) => el.scrollWidth <= el.clientWidth + 1),
      true,
      'dialog overflow at ' + width,
    )
    await page.screenshot({ path: 'qa/pledge-' + width + '.png', animations: 'disabled' })
  }
  await page.getByRole('button', { name: 'Продолжить', exact: true }).last().click()
  await page
    .getByText('Перевод совершается вне ANT. Залог не резервируется на банковском счёте.')
    .waitFor()
  const begin = page.getByRole('button', { name: 'Начать обязательство', exact: true })
  assert.equal(await begin.isDisabled(), true)
  await page.locator('.taskAccept input').check()
  await begin.click()
  const detail = page.getByTestId('pledge-detail')
  await detail.waitFor()
  assert.equal(await detail.getByText('Обещание зафиксировано').isVisible(), true)
  assert.equal(
    await page.getByRole('button', { name: 'Подтвердить выполнение', exact: true }).count(),
    0,
  )
  const state = await page.request.get(url + '/api/state').then((r) => r.json())
  assert.equal(state.mine[0].commitmentMode, 'financial')
  assert.equal(state.mine[0].pledge.amountKzt, 1000)
  await page.screenshot({ path: 'qa/pledge-detail.png', animations: 'disabled' })
  const controls = page.getByTestId('goal-privacy')
  const title = controls.getByLabel('Скрыть название от других')
  const failure = controls.getByLabel('Скрыть провал от других')
  assert.equal(await title.isChecked(), true)
  assert.equal(await failure.isChecked(), false)
  await failure.click()
  await controls.locator('input:checked').nth(1).waitFor()
  await title.click()
  await controls.locator('input:not(:checked)').waitFor()
  assert.equal(await failure.isChecked(), true)
  const updated = (await page.request.get(url + '/api/state').then((r) => r.json())).mine[0]
  assert.equal(updated.hideTitle, false)
  assert.equal(updated.hideFailure, true)
  await page.screenshot({ path: 'qa/goal-privacy.png', animations: 'disabled' })
  await send(page.request, 'do', {
    action: 'submit',
    id: updated.id,
    version: updated.version,
    report: { text: 'Synthetic evidence', links: [], files: [] },
  })
  const submitted = (await peer.request.get(url + '/api/state').then((r) => r.json())).reviews[0]
  await send(peer.request, 'do', {
    action: 'review',
    id: submitted.id,
    version: submitted.version,
    decision: 'no',
    reason: 'Synthetic reviewer decision',
  })
  await page.reload()
  await page.getByTestId('pledge-home').getByRole('button', { name: /Расчёт приостановлен/ }).click()
  const dialog = page.getByRole('dialog')
  await dialog.getByText('Оспорить решение друга', { exact: true }).waitFor()
  assert.equal(await dialog.getByText(/Обжаловать до/).count(), 0)
  assert.equal(await dialog.getByRole('button', { name: 'Перейти к расчёту' }).isDisabled(), true)
  await dialog.getByText('Оспорить решение друга', { exact: true }).click()
  await dialog.getByRole('button', { name: 'Подать апелляцию' }).waitFor()
  assert.deepEqual(errors, [])
  console.log('Pledge browser flow passed at 1280, 768, 390 and 320 px')
} finally {
  await browser?.close()
  server.kill()
  await once(server, 'exit')
  rmSync(dir, { recursive: true, force: true })
}
