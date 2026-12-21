import { launchBrowser } from './browser-launch.mjs'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { once } from 'node:events'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chromium } from 'playwright-core'
import { PILOT_READY_FLAGS } from '../server/flags.ts'

// Use the same known midweek time for the server and all browser contexts.
// Sunday-evening report finalization has its own unit and acceptance tests.
const pilotNow = Date.parse('2026-01-07T07:00:00Z')
const dir = mkdtempSync(join(tmpdir(), 'ant-pilot-e2e-'))
const env = {
  ...process.env,
  ANT_DATA: dir,
  ANT_FLAGS: PILOT_READY_FLAGS.join(','),
  PORT: '0',
  HOST: '127.0.0.1',
  PUBLIC_URL: '',
  BOT_TOKEN: '',
  BOT_NAME: '',
}

execFileSync(process.execPath, ['server/pilot.ts'], { env })

const server = spawn(process.execPath, ['--import', './tests/pilot-clock.mjs', 'server/main.ts'], {
  env,
  stdio: ['ignore', 'pipe', 'inherit'],
})

let browser
try {
  const url = String((await once(server.stdout, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)
  assert.ok(url && url.startsWith('http://127.0.0.1:'), 'Failed to bind staging server')

  browser = await launchBrowser(chromium)
  const errors = []

  const attachMonitors = (page, label) => {
    page.on('pageerror', (e) => errors.push(label + ' pageerror: ' + e.message))
    page.on('console', (m) => {
      if (m.type() === 'error') errors.push(label + ' console.error: ' + m.text())
    })
  }

  const navClick = (page, label) => page.locator('nav button:visible', { hasText: label }).click()

  const assertNoHorizontalOverflow = async (page, contextLabel) => {
    const diffs = await page.evaluate(() => {
      const out = []
      if (document.documentElement.scrollWidth > window.innerWidth + 1) {
        out.push(['document', document.documentElement.scrollWidth - window.innerWidth])
      }
      const dlg = document.querySelector('dialog[open]')
      if (dlg && dlg.scrollWidth > dlg.clientWidth + 1) {
        out.push(['dialog', dlg.scrollWidth - dlg.clientWidth])
      }
      return out
    })
    assert.deepEqual(diffs, [], 'Horizontal overflow in ' + contextLabel)
  }

  const verifyModalAccessibilityAndClose = async (
    page,
    triggerLocator,
    label,
    { testScroll = false } = {},
  ) => {
    await triggerLocator.scrollIntoViewIfNeeded()
    await triggerLocator.focus()
    await triggerLocator.click()
    const dlg = page.locator('dialog[open]')
    await dlg.waitFor()
    await page.waitForFunction(() => !document.querySelector('dialog[open] .loader'))
    await assertNoHorizontalOverflow(page, label)

    const initialFocusInside = await dlg.evaluate((el) => el.contains(document.activeElement))
    assert.equal(initialFocusInside, true, label + ': initial focus must be inside dialog')

    for (let i = 0; i < 4; i++) {
      await page.keyboard.press('Tab')
      const inside = await dlg.evaluate((el) => el.contains(document.activeElement))
      assert.equal(inside, true, label + ': Tab escaped dialog at step ' + i)
    }
    await page.keyboard.press('Shift+Tab')
    assert.equal(
      await dlg.evaluate((el) => el.contains(document.activeElement)),
      true,
      label + ': Shift+Tab escaped dialog',
    )

    if (testScroll) {
      const prevSize = page.viewportSize()
      await page.setViewportSize({ width: 390, height: 520 })
      const scrolled = await dlg.evaluate((el) => {
        el.scrollTop = 120
        return {
          scrollHeight: el.scrollHeight,
          clientHeight: el.clientHeight,
          scrollTop: el.scrollTop,
        }
      })
      await page.setViewportSize(prevSize)
      assert.ok(
        scrolled.scrollHeight > scrolled.clientHeight && scrolled.scrollTop > 0,
        label + ': modal failed vertical scroll check ' + JSON.stringify(scrolled),
      )
    }

    await page.keyboard.press('Escape')
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
    const focusRestored = await triggerLocator.evaluate((el) => document.activeElement === el)
    assert.equal(focusRestored, true, label + ': Escape did not restore focus to trigger')

    await triggerLocator.click()
    await dlg.waitFor()
    await dlg.getByRole('button', { name: 'Закрыть' }).click()
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
  }

  const registerUser = async (page, login, name) => {
    await page.goto(url)
    await page.locator('.hero').waitFor()
    await page.getByRole('button', { name: /^Профиль ·/ }).click()
    await page.getByRole('button', { name: 'Создать личный профиль' }).click()
    await page.locator('dialog[open] [name=name]').fill(name)
    await page.locator('dialog[open] [name=login]').fill(login)
    await page.locator('dialog[open] [name=password]').fill('pilot-pass-' + login)
    await page.locator('dialog[open] [name=accept]').check()
    await page.locator('dialog[open]').getByRole('button', { name: 'Начать' }).click()
    await page.locator('.user').getByText(name, { exact: true }).waitFor()
    await page
      .getByTestId('push-onboarding')
      .getByRole('button', { name: 'Не сейчас', exact: true })
      .click()
    await page.waitForFunction(() => !document.querySelector('dialog[open]'))
  }

  const ctxA = await browser.newContext({
    locale: 'ru-RU',
    timezoneId: 'Asia/Almaty',
    viewport: { width: 390, height: 844 },
  })
  const ctxB = await browser.newContext({
    locale: 'ru-RU',
    timezoneId: 'Asia/Almaty',
    viewport: { width: 1280, height: 800 },
  })
  const ctxC = await browser.newContext({
    locale: 'ru-RU',
    timezoneId: 'Asia/Almaty',
    viewport: { width: 1280, height: 800 },
  })

  const pageA = await ctxA.newPage()
  const pageB = await ctxB.newPage()
  const pageC = await ctxC.newPage()
  for (const page of [pageA, pageB, pageC]) await page.clock.setFixedTime(pilotNow)
  pageA.setDefaultTimeout(7000)
  pageB.setDefaultTimeout(7000)
  pageC.setDefaultTimeout(7000)
  attachMonitors(pageA, 'UserA-mobile')
  attachMonitors(pageB, 'UserB')
  attachMonitors(pageC, 'UserC')

  await registerUser(pageA, 'pilot_a', 'Алия')
  await registerUser(pageB, 'pilot_b', 'Болат')
  await registerUser(pageC, 'pilot_c', 'Сара')

  // 1) All new modals: partyCreate + groupNew (mobile 390x844: open/close, focus, Tab trap, scroll, validation, double-submit)
  await navClick(pageA, 'Пати')
  await verifyModalAccessibilityAndClose(
    pageA,
    pageA.getByRole('button', { name: 'Создать пати' }).first(),
    'partyCreate',
  )

  await pageA.getByRole('button', { name: 'Создать пати' }).first().click()
  await pageA.locator('dialog[open] [name=name]').fill('Пилот Пати')
  await pageA.locator('dialog[open] button[type=submit]').click()
  await pageA.locator('dialog[open]').getByLabel('Ссылка').waitFor()
  await pageA.locator('dialog[open]').getByRole('button', { name: 'Закрыть' }).click()
  await pageA.waitForFunction(() => !document.querySelector('dialog[open]'))

  const groupTrigger = pageA.getByRole('button', { name: 'Создать', exact: true }).first()
  await verifyModalAccessibilityAndClose(pageA, groupTrigger, 'groupNew', { testScroll: true })

  // Group commitment validation + Отмена + double-submit guard
  await groupTrigger.click()
  await pageA.locator('dialog[open] input').first().fill('   ')
  await pageA.locator('dialog[open] textarea').fill('Сделать 20 минут')
  await pageA.locator('dialog[open] button[type=submit]').click()
  await pageA.locator('dialog[open]').getByText('Введите название группового обязательства').waitFor()
  await pageA.locator('dialog[open]').getByRole('button', { name: 'Отмена' }).click()
  await pageA.waitForFunction(() => !document.querySelector('dialog[open]'))
  assert.equal(
    await pageA.request
      .get(url + '/api/state')
      .then((r) => r.json())
      .then((s) => s.groupCommitments.length),
    0,
  )

  await groupTrigger.click()
  await pageA.locator('dialog[open] input').first().fill('Общая зарядка')
  await pageA.locator('dialog[open] textarea').fill('Сделать 20 минут разминки до вечера')
  let groupDoCount = 0
  await pageA.route('**/api/do', async (route) => {
    const req = route.request()
    if (req.postData()?.includes('"groupCommitmentCreate"')) {
      groupDoCount++
      await new Promise((r) => setTimeout(r, 250))
    }
    await route.continue()
  })
  await pageA.locator('dialog[open] button[type=submit]').evaluate((btn) => {
    btn.click()
    btn.click()
  })
  await pageA.waitForFunction(() => !document.querySelector('dialog[open]'))
  await pageA.unroute('**/api/do')
  assert.equal(groupDoCount, 1, 'Double-submit sent multiple groupCommitmentCreate requests')
  assert.equal(
    await pageA.request
      .get(url + '/api/state')
      .then((r) => r.json())
      .then((s) => s.groupCommitments.length),
    1,
  )

  // 2) Challenges: modal accessibility, validation, Отмена, double-submit, creation, invite & join
  await navClick(pageA, 'Цели')
  const challengeTrigger = pageA.getByRole('button', { name: 'Новый челлендж' })
  await verifyModalAccessibilityAndClose(pageA, challengeTrigger, 'challengeNew', { testScroll: true })

  await challengeTrigger.click()
  await pageA.locator('dialog[open] input').first().fill('   ')
  await pageA.locator('dialog[open] button[type=submit]').click()
  await pageA.locator('dialog[open]').getByText('Введите название челленджа').waitFor()
  await pageA.locator('dialog[open]').getByRole('button', { name: 'Отмена' }).click()
  await pageA.waitForFunction(() => !document.querySelector('dialog[open]'))
  assert.equal(
    await pageA.request
      .get(url + '/api/state')
      .then((r) => r.json())
      .then((s) => s.challenges.length),
    0,
  )

  await challengeTrigger.click()
  await pageA.locator('dialog[open] select').first().selectOption('tpl_focus_7')
  let challengeDoCount = 0
  await pageA.route('**/api/do', async (route) => {
    const req = route.request()
    if (req.postData()?.includes('"challengeCreate"')) {
      challengeDoCount++
      await new Promise((r) => setTimeout(r, 250))
    }
    await route.continue()
  })
  await pageA.locator('dialog[open] button[type=submit]').evaluate((btn) => {
    btn.click()
    btn.click()
  })
  await pageA.waitForFunction(() => !document.querySelector('dialog[open]'))
  await pageA.unroute('**/api/do')
  assert.equal(challengeDoCount, 1, 'Double-submit sent multiple challengeCreate requests')
  await pageA.getByRole('heading', { name: '7 дней фокуса утром' }).waitFor()

  // User A checks in and invites User B to challenge
  await pageA.getByRole('button', { name: 'Отметить день' }).click()
  await pageA.getByRole('button', { name: 'Отмечено сегодня' }).waitFor()
  await pageA.getByRole('button', { name: 'Пригласить', exact: true }).click()
  const challengeInviteLink = await pageA.getByLabel('Ссылка', { exact: true }).inputValue()
  assert.ok(challengeInviteLink.includes('?join='), 'Expected ?join= challenge invite link')

  // User B opens challenge invite on desktop, joins, and checks in
  await pageB.goto(challengeInviteLink)
  await pageB.locator('dialog[open]').getByRole('button', { name: 'Участвовать' }).click()
  await pageB.waitForFunction(() => !document.querySelector('dialog[open]'))
  await pageB.getByRole('heading', { name: '7 дней фокуса утром' }).waitFor()
  await pageB.getByRole('button', { name: 'Отметить день' }).click()
  await pageB.getByRole('button', { name: 'Отмечено сегодня' }).waitFor()

  // 3) Reactions on mobile 390x844: add, persist across reload, remove, persist across reload
  await pageB.setViewportSize({ width: 390, height: 844 })
  await navClick(pageB, 'Цели')
  const fireBtn = pageB.getByRole('button', { name: 'Мощный темп!' })
  await fireBtn.click()
  await pageB.waitForFunction(
    () =>
      document.querySelector('button[aria-label="Мощный темп!"]')?.getAttribute('aria-pressed') ===
      'true',
  )
  assert.match(await fireBtn.innerText(), /1/)
  await assertNoHorizontalOverflow(pageB, 'Reactions-mobile')

  await pageB.reload()
  await navClick(pageB, 'Цели')
  assert.equal(await fireBtn.getAttribute('aria-pressed'), 'true')
  assert.match(await fireBtn.innerText(), /1/)

  await fireBtn.click()
  await pageB.waitForFunction(
    () =>
      document.querySelector('button[aria-label="Мощный темп!"]')?.getAttribute('aria-pressed') ===
      'false',
  )
  await pageB.reload()
  await navClick(pageB, 'Цели')
  assert.equal(await fireBtn.getAttribute('aria-pressed'), 'false')
  assert.ok(!(await fireBtn.innerText()).includes('1'))

  // 4) Weekly Report: empty state (User C desktop) + populated state & scroll (User A mobile)
  const stateC1 = await pageC.request.get(url + '/api/state').then((r) => r.json())
  if (stateC1.features.exp_social_onboarding) {
    await pageC.locator('[data-testid="social-onboarding-banner"]').waitFor()
  }
  await navClick(pageC, 'Статистика')
  await pageC.getByRole('button', { name: 'Открыть итоги недели' }).click()
  const wrEmptyDlg = pageC.locator('dialog[open]')
  await wrEmptyDlg.waitFor()
  await wrEmptyDlg.getByText('Данных за неделю немного', { exact: false }).waitFor()
  await wrEmptyDlg.getByText('Данных за неделю пока недостаточно', { exact: false }).waitFor()
  await wrEmptyDlg.getByRole('button', { name: 'Закрыть' }).click()
  await pageC.waitForFunction(() => !document.querySelector('dialog[open]'))

  // A chooses B to verify both commitments for the weekly report.
  const sendAction = async (p, data, expected = 200) => {
    const res = await p.request.post(url + '/api/do', {
      headers: { 'x-ant': '1', 'idempotency-key': crypto.randomUUID() },
      data,
    })
    assert.equal(res.status(), expected, data.action)
  }
  const readState = async (p) => (await p.request.get(url + '/api/state')).json()
  const reviewer = (await readState(pageB)).me.id
  await sendAction(pageA, { action: 'friendRequest', user: reviewer })
  await sendAction(pageB, {
    action: 'friendRespond',
    user: (await readState(pageA)).me.id,
    decision: 'accept',
  })
  await pageA.reload()
  const createAndVerify = async (title) => {
    await pageA.getByRole('button', { name: 'Новое обязательство' }).first().click()
    await pageA.getByLabel('Кто проверит цель').selectOption(reviewer)
    await pageA.getByRole('button', { name: /Формат отчёта/ }).click()
    await pageA.getByRole('button', { name: 'Текст', exact: true }).click()
    await pageA.locator('#taskTitle').fill(title)
    await pageA.locator('#taskResult').fill('Подтвердить выполнение текстом')
    await pageA.getByRole('button', { name: 'Продолжить' }).last().click()
    await pageA.locator('.taskAccept input').check()
    await pageA.getByRole('button', { name: 'Начать обязательство' }).click()
    const dlg = pageA.locator('dialog[open]')
    await dlg.getByText('История и условия').waitFor()
    await dlg.getByRole('button', { name: 'Отправить отчёт' }).click()
    await dlg.locator('textarea').first().fill('Задача выполнена')
    await dlg.getByRole('button', { name: 'Отправить отчёт' }).click()
    await dlg.getByText('На проверке', { exact: true }).waitFor()
    const goal = (await readState(pageA)).mine.find((g) => g.title === title)
    await sendAction(pageB, { action: 'review', id: goal.id, version: goal.version, decision: 'yes' })
    await pageA.reload()
    await pageA.locator('.hero').waitFor()
  }
  await navClick(pageA, 'Главная')
  await createAndVerify('Утренняя разминка 1')
  await createAndVerify('Чтение 20 минут 2')

  await navClick(pageA, 'Статистика')
  const wrBtnA = pageA.getByRole('button', { name: 'Открыть итоги недели' })
  await verifyModalAccessibilityAndClose(pageA, wrBtnA, 'weeklyReport', { testScroll: true })
  await wrBtnA.click()
  const wrPopDlg = pageA.locator('dialog[open]')
  await wrPopDlg.getByText('100%').first().waitFor()
  assert.equal(await wrPopDlg.getByText('Данных за неделю немного', { exact: false }).count(), 0)
  await wrPopDlg.getByText('Лучший день недели —', { exact: false }).waitFor()
  await assertNoHorizontalOverflow(pageA, 'weeklyReport-populated-mobile')
  await wrPopDlg.getByRole('button', { name: 'Закрыть' }).click()
  await pageA.waitForFunction(() => !document.querySelector('dialog[open]'))

  // Partner modal accessibility on mobile via deep link /?target=partner
  await pageA.goto(url + '/?target=partner')
  await pageA.locator('dialog[open]').getByRole('heading', { name: 'Партнёр ответственности' }).waitFor()
  await assertNoHorizontalOverflow(pageA, 'partner-modal-mobile')
  await pageA.keyboard.press('Escape')
  await pageA.waitForFunction(() => !document.querySelector('dialog[open]'))

  // 5) Admin A/B: unauthorized denial + promotion + save settings + reload persistence + sticky assignment
  assert.equal((await pageA.request.get(url + '/api/admin')).status(), 403)
  assert.equal(
    (
      await pageA.request.post(url + '/api/do', {
        headers: { 'x-ant': '1', 'idempotency-key': 'non-admin-ab-1' },
        data: { action: 'featureFlag', key: 'exp_social_onboarding', enabled: true, rolloutPct: 10 },
      })
    ).status(),
    403,
  )
  await pageA.getByRole('button', { name: /^Профиль ·/ }).click()
  assert.equal(
    await pageA.locator('dialog[open]').getByRole('button', { name: 'Управление пилотом' }).count(),
    0,
  )
  await pageA.keyboard.press('Escape')
  await pageA.waitForFunction(() => !document.querySelector('dialog[open]'))

  execFileSync(process.execPath, ['server/admin.ts', 'pilot_a'], { env })

  // Switch Admin to desktop then also check mobile overflow
  await pageA.setViewportSize({ width: 1280, height: 800 })
  await pageA.reload()
  await pageA.getByRole('button', { name: /^Профиль ·/ }).click()
  await pageA.locator('dialog[open]').getByRole('button', { name: 'Управление пилотом' }).click()
  await pageA.getByRole('button', { name: 'A/B', exact: true }).click()

  const expPctInput = pageA.getByLabel('Процент раскатки exp_social_onboarding')
  await expPctInput.waitFor()
  assert.equal(await expPctInput.inputValue(), '50')
  await pageA.getByText('24ч активация', { exact: false }).first().waitFor()
  await pageA.getByText('1-я цель вып.', { exact: false }).first().waitFor()
  await pageA.getByText('Предварительные данные').first().waitFor()

  // Update rollout 50 -> 40, reload & verify persisted; also check stability of User C assignment
  const saveSplit = async (pct) => {
    await pageA.getByLabel('Процент раскатки exp_social_onboarding').fill(String(pct))
    await Promise.all([
      pageA.waitForResponse((r) => r.url().includes('/api/do') && r.status() === 200),
      pageA
        .locator('.lined', { hasText: 'exp_social_onboarding' })
        .getByRole('button', { name: /Применить сплит/ })
        .click(),
    ])
  }

  await saveSplit(40)
  await pageA.getByText('Настройка сохранена').waitFor()

  await pageA.reload()
  await pageA.getByRole('button', { name: /^Профиль ·/ }).click()
  await pageA.locator('dialog[open]').getByRole('button', { name: 'Управление пилотом' }).click()
  await pageA.getByRole('button', { name: 'A/B', exact: true }).click()
  assert.equal(await pageA.getByLabel('Процент раскатки exp_social_onboarding').inputValue(), '40')

  // Check mobile viewport on Admin A/B and configurable A/B user_id exclusions (analytics-only)
  const stateB = await pageB.request.get(url + '/api/state').then((r) => r.json())
  const userBId = stateB.me.id
  await pageA.setViewportSize({ width: 390, height: 844 })
  await pageA.getByLabel('user_id для исключения из A/B').fill(userBId)
  await Promise.all([
    pageA.waitForResponse((r) => r.url().includes('/api/do') && r.status() === 200),
    pageA.getByRole('button', { name: 'Исключить из A/B' }).click(),
  ])
  await pageA.getByText('Исключён из аналитики A/B').waitFor()
  await assertNoHorizontalOverflow(pageA, 'admin-ab-mobile')

  // Persists across reload and still denies /api/admin & experimentExclude for excluded User B
  await pageA.reload()
  await pageA.getByRole('button', { name: /^Профиль ·/ }).click()
  await pageA.locator('dialog[open]').getByRole('button', { name: 'Управление пилотом' }).click()
  await pageA.getByRole('button', { name: 'A/B', exact: true }).click()
  const exclRow = pageA.locator('.row.lined', { hasText: userBId })
  await exclRow.waitFor()
  assert.equal((await pageB.request.get(url + '/api/admin')).status(), 403)
  assert.equal(
    (
      await pageB.request.post(url + '/api/do', {
        headers: { 'x-ant': '1', 'idempotency-key': 'excluded-user-no-priv' },
        data: { action: 'experimentExclude', user: userBId, excluded: false },
      })
    ).status(),
    403,
  )

  await Promise.all([
    pageA.waitForResponse((r) => r.url().includes('/api/do') && r.status() === 200),
    exclRow.getByRole('button', { name: 'Вернуть' }).click(),
  ])
  await pageA.getByText('Возвращён в аналитику A/B').waitFor()
  await pageA.locator('.row.lined', { hasText: userBId }).waitFor({ state: 'detached' })

  // Toggle rollout to 10 -> 50 and verify User C assignment never flipped across reloads
  await saveSplit(10)
  await pageC.reload()
  const stateC2 = await pageC.request.get(url + '/api/state').then((r) => r.json())
  assert.equal(stateC2.features.exp_social_onboarding, stateC1.features.exp_social_onboarding)

  await saveSplit(50)
  await pageC.reload()
  const stateC3 = await pageC.request.get(url + '/api/state').then((r) => r.json())
  assert.equal(stateC3.features.exp_social_onboarding, stateC1.features.exp_social_onboarding)

  assert.deepEqual(errors, [], 'Unexpected browser console/page errors: ' + JSON.stringify(errors))
  console.log('Pilot E2E (Challenges, Reactions, Weekly Report, Admin A/B, Modals desktop+mobile) OK')

  await ctxA.close()
  await ctxB.close()
  await ctxC.close()
} finally {
  if (browser) await browser.close()
  if (server.exitCode === null && server.signalCode === null) {
    const exited = once(server, 'exit')
    server.kill()
    await exited
  }
  rmSync(dir, { recursive: true, force: true })
}
