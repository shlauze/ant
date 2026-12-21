import { launchBrowser } from './browser-launch.mjs'
import { chromium } from 'playwright-core'
import { spawn, execFileSync } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { strict as assert } from 'node:assert'
const dir = mkdtempSync(join(tmpdir(), 'ant-flow-'))
const env = {
  ...process.env,
  ANT_DATA: dir,
  PORT: '0',
  HOST: '127.0.0.1',
  PUBLIC_URL: '',
  BOT_TOKEN: '',
}
const server = spawn(process.execPath, ['server/main.ts'], { env, stdio: ['ignore', 'pipe', 'inherit'] })
let browser
try {
  const url = String((await once(server.stdout, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)
  browser = await launchBrowser(chromium)
  const pageError = []
  const click = (p, name) =>
    p
      .getByRole('button', { name: name === 'Профиль' ? /^Профиль ·/ : name, exact: name !== 'Профиль' })
      .last()
      .click()
  const close = (p) => p.keyboard.press('Escape')
  async function user(login) {
    const p = await browser.newPage({ locale: 'ru-RU', viewport: { width: 390, height: 844 } })
    p.setDefaultTimeout(4500)
    p.on('pageerror', (e) => pageError.push(e.message))
    await p.goto(url)
    await click(p, 'Профиль')
    await click(p, 'Создать личный профиль')
    await p.locator('[name=name]').fill(login)
    await p.locator('[name=login]').fill(login)
    await p.locator('[name=password]').fill('test-pass-' + login)
    await p.locator('[name=accept]').check()
    await click(p, 'Начать')
    await p
      .getByTestId('push-onboarding')
      .getByRole('button', { name: 'Не сейчас', exact: true })
      .click()
    await p.getByText('Всё начинается с обещания').waitFor()
    return p
  }
  const a = await user('author'),
    b = await user('friend'),
    m = await user('moderator')
  const screenshot = async (p, name) => {
    await p.waitForTimeout(240)
    await p.screenshot({ path: 'qa/' + name + '.png' })
  }
  await screenshot(a, 'empty')
  const state = (p) => p.request.get(url + '/api/state').then((r) => r.json())
  const sendAction = async (p, data, expected = 200) => {
    const res = await p.request.post(url + '/api/do', {
      headers: { 'x-ant': '1', 'idempotency-key': crypto.randomUUID() },
      data,
    })
    assert.equal(res.status(), expected, data.action)
  }
  const admin = () => execFileSync(process.execPath, ['server/admin.ts', 'moderator'], { env })
  admin()
  await m.reload()
  const modal = (p) => p.locator('dialog')
  const create = async (p, social = false) => {
    await click(p, 'Новое обязательство')
    await click(p, 'Продолжить')
    assert(await p.locator('#taskTitle').evaluate((n) => !n.checkValidity()))
    await click(p, 'Учёба')
    await p.getByRole('button', { name: /Формат отчёта/ }).click()
    await click(p, social ? 'Фото' : 'Текст')
    await p.getByTestId('peer-setup').getByText('Проверка другом', { exact: true }).waitFor()
    if (!social) await p.getByLabel('Кто проверит цель').selectOption((await state(b)).me.id)
    await click(p, 'Продолжить')
    await p.locator('.taskAccept input').check()
    await click(p, 'Начать обязательство')
    await modal(p).getByText('История и условия').waitFor()
  }
  await create(a, true)
  await click(a, 'Пригласить друга')
  const invite = await a.getByLabel('Ссылка', { exact: true }).inputValue()
  await b.goto(invite)
  await click(b, 'Согласен проверить')
  await b.getByText('Ожидаем подтверждения автора').waitFor()
  await a.reload()
  await a.getByTestId('attention').getByText('Подтвердить проверяющего').waitFor()
  await a.locator('.deadline .titleRow').click()
  await click(a, 'Подтвердить проверяющего')
  await a.getByText('Проверяет friend').filter({ visible: true }).first().waitFor()
  await a.locator('.deadline .primary').click()
  await a.locator('input[type=file]').setInputFiles('public/icon-192.png')
  await modal(a).getByText('icon-192.png').waitFor()
  await modal(a).getByRole('button', { name: 'Отправить отчёт' }).click()
  await modal(a).getByText('На проверке', { exact: true }).waitFor()
  const authorState = await state(a),
    g = authorState.mine[0]
  assert.equal(g.status, 'submitted')
  const file = url + '/api/file/' + g.submissions[0].files[0].id
  assert.equal((await b.request.get(file)).status(), 200)
  await b.reload()
  const inbox = b.getByTestId('attention')
  await inbox.getByText('Проверить отчёт').waitFor()
  await screenshot(b, 'attention')
  await inbox.getByRole('button').click()
  await modal(b).getByText('Подтвердить результат').waitFor()
  await close(b)
  const notice = (await state(b)).alerts.find((n) => n.target === g.id)
  assert.ok(notice)
  const deepLink = url + '/?alert=' + encodeURIComponent(notice.id)
  const via = await browser.newPage({ locale: 'ru-RU', viewport: { width: 320, height: 640 } })
  via.setDefaultTimeout(8000)
  via.on('pageerror', (e) => pageError.push(e.message))
  await via.goto(deepLink)
  await via.locator('.authDialog [name=login]').waitFor()
  await close(via)
  await via.waitForURL((u) => !u.searchParams.has('alert'))
  await via.goto(deepLink)
  await via.locator('.authDialog [name=login]').fill('friend')
  await via.locator('[name=password]').fill('test-pass-friend')
  await via.locator('.authDialog .authSubmit').click()
  await modal(via).getByText('Подтвердить результат').waitFor()
  assert.equal(new URL(via.url()).search, '')
  await via.close()
  await b.locator('.mobile').getByText('Пати').click()
  await b.getByText('Написать план главы', { exact: true }).first().click()
  await modal(b).getByText('Подтвердить результат').waitFor()
  await screenshot(b, 'review')
  await click(b, 'Подтвердить результат')
  await b.getByText('Изменения сохранены').waitFor()
  assert.equal((await state(a)).mine[0].verified, 'peer')
  assert.equal((await b.request.get(file)).status(), 404)
  await b.goto(deepLink)
  await modal(b).getByText('Ссылка больше недоступна. Проверьте свои уведомления.').waitFor()
  assert.equal(await modal(b).getByText('Подтвердить результат').count(), 0)
  await close(b)
  console.log('Home attention, signed-out alert, cancel and expired destination — OK')
  console.log('Social, фото, назначение, решение, отзыв доступа — OK')
  await sendAction(a, { action: 'friendRequest', user: (await state(b)).me.id })
  await sendAction(b, { action: 'friendRespond', user: (await state(a)).me.id, decision: 'accept' })
  await a.reload()
  await create(a)
  await modal(a).getByText('Отправить отчёт').click()
  await modal(a).locator('textarea').first().fill('Готовый план работы')
  await modal(a).getByRole('button', { name: 'Отправить отчёт' }).click()
  await modal(a).getByText('На проверке', { exact: true }).waitFor()
  const second = (await state(a)).mine.find((goal) => goal.status === 'submitted')
  await sendAction(m, { action: 'review', id: second.id, version: second.version, decision: 'yes' }, 403)
  const reviewText = async (reason, decision) => {
    await b.reload()
    await b.locator('.mobile').getByText('Пати').click()
    await b.getByText('Написать план главы', { exact: true }).first().click()
    await modal(b).locator('textarea').fill(reason)
    await click(b, decision)
    await b.getByText('Изменения сохранены').waitFor()
  }
  await reviewText('Добавьте описание разделов', 'Отклонить')
  await a.reload()
  await a.locator('.mobile').getByText('Цели').click()
  await click(a, 'Архив')
  await a.getByText('Написать план главы', { exact: true }).first().click()
  await a.getByText(/Обжаловать до/).click()
  await modal(a).locator('textarea').first().fill('Все пять разделов есть в отчёте.')
  await click(a, 'Подать апелляцию')
  await modal(a).getByRole('status').filter({ hasText: 'Апелляция подана' }).waitFor()
  assert.equal((await state(a)).mine[0].status, 'appeal')
  await reviewText('Отчёт принят после пересмотра.', 'Подтвердить результат')
  assert.equal((await state(a)).mine[0].verified, 'peer')
  console.log('Free, друг, апелляция, пересмотр — OK')
  await close(a)
  await a.locator('.mobile').getByText('Пати').click()
  await click(a, 'Создать пати')
  await a.locator('dialog input').fill('Тестовая группа')
  await click(a, 'Создать пати')
  const party = await a.getByLabel('Ссылка', { exact: true }).inputValue()
  await b.goto(party)
  await click(b, 'Вступить')
  await b.getByText('Вы вступили в пати').waitFor()
  assert.equal((await state(b)).team.members.length, 2)
  assert.equal((await state(b)).team.feed.length, 0)
  assert.equal((await b.request.get(file)).status(), 404)
  assert.equal((await b.request.get(url + '/api/admin')).status(), 403)
  await b.goto(url + '/?join=invalid')
  await b.getByText(/Ссылка отозвана/).waitFor()
  await screenshot(b, 'permission')
  await close(b)
  await click(b, 'Профиль')
  await click(b, 'Выйти')
  await b.locator('[name=login]').fill('friend')
  await b.locator('[name=password]').fill('wrong-pwd')
  await b.locator('form button.primary').click()
  await b.getByText('Неверный логин или пароль').waitFor()
  await screenshot(b, 'error')
  await b.locator('[name=password]').fill('test-pass-friend')
  await b.locator('form button.primary').click()
  await b.getByText('Вы вошли в ANT').waitFor()
  await b.context().setOffline(true)
  await b.evaluate(() => window.dispatchEvent(new Event('online')))
  await b.getByText(/Связь потеряна/).waitFor()
  await screenshot(b, 'partial')
  await b.context().setOffline(false)
  console.log('Пати, приватность, вход и обработка ошибок — OK')
  assert.deepEqual(pageError, [])
} finally {
  await browser?.close()
  server.kill()
  rmSync(dir, { recursive: true, force: true })
}
