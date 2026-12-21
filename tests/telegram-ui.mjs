import assert from 'node:assert/strict'
import { chromium } from 'playwright-core'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchBrowser } from './browser-launch.mjs'
const dir = mkdtempSync(join(tmpdir(), 'ant-tg-ui-'))
const env = {
  ...process.env,
  ANT_DATA: dir,
  ANT_FLAGS: 'all',
  ANT_BILLING_MODE: 'manual',
  HOST: '127.0.0.1',
  PORT: '0',
  PUBLIC_URL: '',
  BOT_TOKEN: '123456:mock_local_test',
  BOT_NAME: '',
  WEBHOOK_SECRET: 'synthetic_local_webhook_test_secret',
  ANT_TELEGRAM_WEBHOOK_ORIGIN: 'https://api.example.test',
  ANT_PAGES_ORIGIN: '',
  ANT_POSTHOG_MODE: 'off',
  ANT_REMOTE_BACKUP_MODE: 'off',
  ANT_EMAIL_MODE: 'off',
}
const server = spawn(
  process.execPath,
  ['--import', './tests/telegram-transport.mjs', 'server/main.ts'],
  { env, stdio: ['ignore', 'pipe', 'inherit'] },
)
let browser
try {
  const url = String((await once(server.stdout, 'data'))[0])
    .trim()
    .split('\n')[0]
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
  await page.goto(url + '/?auth=register')
  await page.locator('[name=name]').fill('Synthetic QA')
  await page.locator('[name=login]').fill('qa_telegram_ui')
  await page.locator('[name=password]').fill('synthetic-password-123')
  await page.locator('[name=accept]').check()
  await page.locator('.authDialog .authSubmit').click()
  await page
    .getByTestId('push-onboarding')
    .getByRole('button', { name: 'Не сейчас', exact: true })
    .click()

  await page.goto(url + '/?target=telegram')
  const box = page.getByTestId('telegram-settings')
  const link = box.getByRole('link')
  await link.waitFor()
  assert.equal(await link.getAttribute('href'), 'https://t.me/ant_test_bot?start=notify')
  for (const width of [280, 320, 390, 768, 1280]) {
    await page.setViewportSize({ width, height: 800 })
    assert.ok(
      await page
        .locator('dialog[open]')
        .evaluate(
          (el) =>
            el.scrollWidth <= el.clientWidth + 1 && el.getBoundingClientRect().right <= innerWidth + 1,
        ),
      'telegram dialog ' + width,
    )
  }
  const result = await page.request.post(url + '/api/webhook', {
    headers: { 'x-telegram-bot-api-secret-token': env.WEBHOOK_SECRET },
    data: {
      update_id: 1,
      message: { text: '/start notify', chat: { id: 12345, type: 'private' }, from: { id: 12345 } },
    },
  })
  assert.equal(result.status(), 200)
  await box.getByLabel('Код из Telegram').fill(readFileSync(join(dir, 'mock-code'), 'utf8'))
  await box.getByRole('button', { name: 'Подключить уведомления', exact: true }).click()
  await box.getByRole('button', { name: 'Отправить тест в Telegram' }).click()
  await box.getByText(/Сообщение поставлено в очередь/).waitFor()
  const user = (await state()).me
  assert.equal(user.bot, true)
  assert.equal(user.tg, undefined)
  await box.getByRole('button', { name: 'Отключить уведомления Telegram' }).click()
  await link.waitFor()
  assert.equal((await state()).me.bot, false)
  assert.deepEqual(errors, [])
  console.log('Telegram mock webhook, code, opt-in, test and disconnect passed')
} finally {
  await browser?.close()
  server.kill()
  await once(server, 'exit')
  rmSync(dir, { recursive: true, force: true })
}
