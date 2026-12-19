import { chromium } from 'playwright-core'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, readFileSync, rmSync } from 'node:fs'
import { spawn } from 'node:child_process'
import { once } from 'node:events'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const PILOT_FLAGS =
  'ff_privacy_v2,ff_friends,ff_invitations_v2,ff_self_verify,ff_party_v2,ff_accountability_partner,ff_challenges,ff_streaks_v2,ff_reactions,ff_weekly_report,ff_notifications_v2,ff_scheduler_v2,ff_analytics_v2'

// Verify built CSS contains vendor prefixes & solid fallbacks
const cssFiles = readdirSync('dist/assets').filter((f) => f.endsWith('.css'))
assert.ok(cssFiles.length >= 1, 'Expected built CSS files in dist/assets')
const combinedCss = cssFiles.map((f) => readFileSync(join('dist/assets', f), 'utf8')).join('\n')
for (const token of ['-webkit-mask-image', '-webkit-backdrop-filter', '-webkit-text-size-adjust']) {
  assert.ok(combinedCss.includes(token), `Missing ${token} in built CSS`)
}
assert.ok(combinedCss.includes('color-mix('), 'Expected color-mix progressive enhancements')

const PROFILES = [
  {
    name: 'Galaxy Fold cover 280x653',
    width: 280,
    height: 653,
    isMobile: true,
    hasTouch: true,
    ua: 'Mozilla/5.0 (Linux; Android 13; SM-F946B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/23.0 Chrome/115.0 Mobile Safari/537.36',
  },
  {
    name: 'iPhone SE 1st gen 320x568',
    width: 320,
    height: 568,
    isMobile: true,
    hasTouch: true,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 15_8 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/15.6 Mobile/15E148 Safari/604.1',
  },
  {
    name: 'Galaxy S24 360x780',
    width: 360,
    height: 780,
    isMobile: true,
    hasTouch: true,
    ua: 'Mozilla/5.0 (Linux; Android 14; SM-S921B) AppleWebKit/537.36 (KHTML, like Gecko) SamsungBrowser/25.0 Chrome/121.0 Mobile Safari/537.36',
  },
  {
    name: 'iPhone SE 3rd gen 375x667',
    width: 375,
    height: 667,
    isMobile: true,
    hasTouch: true,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  },
  {
    name: 'iPhone 13/14 390x844',
    width: 390,
    height: 844,
    isMobile: true,
    hasTouch: true,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  },
  {
    name: 'iPhone 15/16 Pro 393x852',
    width: 393,
    height: 852,
    isMobile: true,
    hasTouch: true,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
  {
    name: 'Pixel 7/8 412x915',
    width: 412,
    height: 915,
    isMobile: true,
    hasTouch: true,
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  },
  {
    name: 'iPhone 16 Pro Max 430x932',
    width: 430,
    height: 932,
    isMobile: true,
    hasTouch: true,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/18.0 Mobile/15E148 Safari/604.1',
  },
  {
    name: 'iPhone Landscape 667x375',
    width: 667,
    height: 375,
    isMobile: true,
    hasTouch: true,
    ua: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  },
  {
    name: 'Android Landscape 844x390',
    width: 844,
    height: 390,
    isMobile: true,
    hasTouch: true,
    ua: 'Mozilla/5.0 (Linux; Android 14; Pixel 8) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0.0.0 Mobile Safari/537.36',
  },
  {
    name: 'iPad Mini 768x1024',
    width: 768,
    height: 1024,
    isMobile: false,
    hasTouch: true,
    ua: 'Mozilla/5.0 (iPad; CPU OS 17_4 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.4 Mobile/15E148 Safari/604.1',
  },
  {
    name: 'Desktop 1440x900',
    width: 1440,
    height: 900,
    isMobile: false,
    hasTouch: false,
    ua: 'Mozilla/5.0 (X11; Linux x86_64; rv:128.0) Gecko/20100101 Firefox/128.0',
  },
]

const dir = mkdtempSync(join(tmpdir(), 'ant-devices-'))
const server = spawn(process.execPath, ['server/main.ts'], {
  env: {
    ...process.env,
    ANT_DATA: dir,
    ANT_FLAGS: PILOT_FLAGS,
    HOST: '127.0.0.1',
    PORT: '0',
    PUBLIC_URL: '',
    BOT_TOKEN: '',
  },
  stdio: ['ignore', 'pipe', 'inherit'],
})

let browser
try {
  const url = String((await once(server.stdout, 'data'))[0])
    .trim()
    .split(' ')
    .at(-1)
  browser = await chromium.launch({ channel: 'chrome', headless: true, args: ['--no-sandbox'] })

  for (const p of PROFILES) {
    const ctx = await browser.newContext({
      viewport: { width: p.width, height: p.height },
      userAgent: p.ua,
      isMobile: p.isMobile,
      hasTouch: p.hasTouch,
      locale: 'ru-RU',
      timezoneId: 'Asia/Almaty',
      reducedMotion: 'reduce',
    })
    const page = await ctx.newPage()
    page.setDefaultTimeout(6000)
    const errors = []
    page.on('pageerror', (e) => errors.push('pageerror: ' + e.message))
    page.on('console', (e) => {
      if (e.type() === 'error') errors.push('console: ' + e.text())
    })
    await page.goto(url)
    await page.locator('.hero').waitFor()
    await page.evaluate(() => document.fonts.ready)

    const checkOverflow = async (label) => {
      const m = await page.evaluate(() => ({
        sw: document.documentElement.scrollWidth,
        iw: window.innerWidth,
      }))
      assert.ok(
        m.sw <= m.iw,
        `${p.name} [${label}] horizontal overflow: scrollWidth=${m.sw} > innerWidth=${m.iw}`,
      )
    }
    const checkInputFontSize = async (label) => {
      if (!p.isMobile) return
      const small = await page.evaluate(() =>
        Array.from(document.querySelectorAll('input, select, textarea'))
          .filter((el) => {
            const rect = el.getBoundingClientRect()
            return rect.width > 0 && rect.height > 0 && !el.closest('.visuallyHidden')
          })
          .map((el) => ({
            tag: el.tagName,
            type: el.getAttribute('type') || '',
            cls: el.className,
            size: parseFloat(getComputedStyle(el).fontSize),
          }))
          .filter((x) => x.type !== 'checkbox' && x.size < 16),
      )
      assert.deepEqual(small, [], `${p.name} [${label}] inputs <16px cause iOS auto-zoom`)
    }

    await checkOverflow('Home')
    await checkInputFontSize('Home')

    // Navigate tabs (mobile floating nav vs desktop nav)
    const navSelector = p.width <= 740 ? '.mobile button' : 'nav.desktop button'
    const navIdx = p.width <= 740 ? [1, 3, 4] : [1, 2, 3]
    const labels = ['Goals', 'Party', 'Stats']
    for (let i = 0; i < 3; i++) {
      await page.locator(navSelector).nth(navIdx[i]).click()
      await checkOverflow(labels[i])
      await checkInputFontSize(labels[i])
    }

    // Open Create modal and check overflow + font size
    if (p.width <= 740) await page.locator('.createBtn').click()
    else {
      await page.locator('nav.desktop button').first().click()
      await page.locator('.hero .primary').click()
    }
    await page.locator('.composerDialog').waitFor()
    await checkOverflow('Create')
    await checkInputFontSize('Create')
    await page.keyboard.press('Escape')

    // Narrow phone RU/EN/KZ check
    if (p.width <= 320) {
      for (const code of ['EN', 'KZ', 'RU']) {
        await page.locator('header .langPicker select').selectOption(code)
        await page.waitForTimeout(150)
        await checkOverflow('Home-' + code)
      }
    }

    assert.deepEqual(errors, [], `${p.name} runtime errors`)
    await ctx.close()
  }

  // Interactive checks: clickable .partyPulse, keyboard shortcuts, Auth dark+light axe & screenshots, Profile Push panel
  const desk = await browser.newContext({
    viewport: { width: 1280, height: 840 },
    locale: 'ru-RU',
    timezoneId: 'Asia/Almaty',
    reducedMotion: 'reduce',
    bypassCSP: true,
  })
  const page = await desk.newPage()
  page.setDefaultTimeout(6000)
  const errors = []
  page.on('pageerror', (e) => errors.push(e.message))
  await page.goto(url)
  await page.locator('.hero').waitFor()
  await page.evaluate(() => document.fonts.ready)
  await page.addScriptTag({ path: 'node_modules/axe-core/axe.min.js' })

  // Clickable .partyPulse opens pending review Detail or Party tab cleanly
  const pulseBtn = page.locator('button.partyPulse')
  if ((await pulseBtn.count()) > 0) {
    await pulseBtn.click()
    await page.waitForTimeout(150)
    if ((await page.locator('dialog[open]').count()) > 0) {
      await page.keyboard.press('Escape')
      await page.waitForFunction(() => !document.querySelector('dialog[open]'))
    }
  }

  // Keyboard shortcuts: 2 -> Goals, / -> search focus, 'n' inside input does NOT open modal, blur + n opens Create
  await page.keyboard.press('2')
  await page.locator('.goalTools input[type="search"]').waitFor()
  await page.keyboard.press('/')
  await page.waitForFunction(() => document.activeElement?.getAttribute('type') === 'search')
  await page.keyboard.type('n')
  assert.equal(
    await page.locator('.composerDialog').count(),
    0,
    'Typing n in search must not open dialog',
  )
  await page.evaluate(() => document.activeElement?.blur())
  await page.keyboard.press('n')
  await page.locator('.composerDialog').waitFor()
  await page.keyboard.press('Escape')
  await page.keyboard.press('1')
  await page.locator('.hero').waitFor()

  // Daily Colony focus ritual lights up today's hex cell
  await page.locator('.colonyChip').first().click()
  await page.locator('.hexSlot.today.lit').waitFor()

  // Check distinct visualizations on Stats tabs ("Выполнено" bar chart vs "В срок" radial gauge)
  await page.keyboard.press('4')
  await page.locator('.summary button').nth(1).click()
  await page.locator('.chart').waitFor()
  await page.screenshot({ path: 'qa/stats-done.png', animations: 'disabled' })
  await page.locator('.summary button').nth(2).click()
  await page.locator('.rateRing').waitFor()
  await page.screenshot({ path: 'qa/stats-rate.png', animations: 'disabled' })
  assert.equal(await page.locator('.chart').count(), 0, 'Rate tab must not duplicate bar chart')
  await page.keyboard.press('1')
  await page.locator('.hero').waitFor()

  // Auth modal (dark) + password toggle + Google/Telegram honest notice + axe WCAG 2.2 AA
  await page.getByRole('button', { name: /^Профиль ·/ }).click()
  await page.getByText('Аватар профиля', { exact: true }).click()
  await page.locator('.avatarGrid button').nth(2).click()
  await page.screenshot({ path: 'qa/profile-avatars.png', animations: 'disabled' })
  await page.getByText('Push-уведомления и мотивация', { exact: true }).click()
  await page.locator('.phrasePreview p').waitFor()
  const firstPhrase = await page.locator('.phrasePreview p').innerText()
  await page.getByRole('button', { name: 'Другая фраза', exact: true }).click()
  const secondPhrase = await page.locator('.phrasePreview p').innerText()
  assert.notEqual(firstPhrase, secondPhrase, 'Expected phrase cycling to update preview')
  await page.screenshot({ path: 'qa/profile-push.png', animations: 'disabled' })
  await page.getByRole('button', { name: 'Создать личный профиль', exact: true }).click()
  await page.locator('.authDialog').waitFor()
  await page.locator('.authDialog .socialGoogle').click()
  await page.locator('.authDialog .authNote').waitFor()
  await page.locator('.authDialog .pwToggle').click()
  assert.equal(await page.locator('.authDialog [name=password]').getAttribute('type'), 'text')
  const authDarkAxe = await page.evaluate(async () =>
    (
      await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
      })
    ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  )
  assert.deepEqual(authDarkAxe, [], 'Auth dark WCAG violations')
  await page.screenshot({ path: 'qa/auth-dark.png', animations: 'disabled' })

  // Switch to Login tab and capture
  await page.locator('.authDialog [role=tab]').first().click()
  await page.screenshot({ path: 'qa/auth-login-dark.png', animations: 'disabled' })
  await page.keyboard.press('Escape')

  // Light theme Auth screenshot + axe
  await page.getByRole('button', { name: /^Профиль ·/ }).click()
  await page.locator('dialog select').selectOption('light')
  await page.getByRole('button', { name: 'Создать личный профиль', exact: true }).click()
  await page.locator('.authDialog').waitFor()
  const authLightAxe = await page.evaluate(async () =>
    (
      await window.axe.run(document, {
        runOnly: { type: 'tag', values: ['wcag2a', 'wcag2aa', 'wcag21aa', 'wcag22aa'] },
      })
    ).violations.map((v) => [v.id, v.nodes.map((n) => n.target)]),
  )
  assert.deepEqual(authLightAxe, [], 'Auth light WCAG violations')
  await page.screenshot({ path: 'qa/auth-light.png', animations: 'disabled' })
  await page.keyboard.press('Escape')

  assert.deepEqual(errors, [], 'Desktop interactive errors')
  await desk.close()

  console.log(
    `All ${PROFILES.length} device profiles, CSS fallbacks, shortcuts, pulse, push preview & Auth dark/light WCAG OK`,
  )
} finally {
  await browser?.close()
  const exited = once(server, 'exit')
  server.kill()
  await exited
  rmSync(dir, { recursive: true, force: true })
}
