import { after, test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import type { Account } from '../server/db.ts'
import { hour } from '../shared.ts'

const root = mkdtempSync(join(tmpdir(), 'ant-notify-'))
Object.assign(process.env, {
  ANT_DATA: root,
  ANT_FLAGS: 'all,!ff_multi_party',
  BOT_TOKEN: '123456:mock_telegram_bot',
  BOT_NAME: '',
  PUBLIC_URL: 'https://api.example.test',
  RAILWAY_PUBLIC_DOMAIN: 'api.example.test',
  ANT_PAGES_ORIGIN: 'https://app.example.test',
  ANT_TELEGRAM_WEBHOOK_ORIGIN: '',
  WEBHOOK_SECRET: '',
})
const { api, register, connectTelegram, configuration, config } =
  await import('../server/telegram-config.ts')
const { db, empty, save, load, id } = await import('../server/db.ts')
const { perform, view, notify } = await import('../server/domain.ts')
const { issueCode, pair } = await import('../server/telegram-links.ts')
const { webhook, deliver } = await import('../server/bot.ts')
after(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})

const out: any[] = []
let installed = ''
let failure = 0
// No network. Intercept every Telegram operation at the grammY transport.
api!.config.use(async (_prev, method, payload: any): Promise<any> => {
  if (method === 'getMe') return { ok: true, result: { is_bot: true, username: 'ant_test_bot' } }
  if (method === 'getWebhookInfo') return { ok: true, result: { url: installed } }
  if (method === 'setWebhook') {
    assert.deepEqual(payload.allowed_updates, ['message'])
    assert.equal(payload.secret_token, config!.secret)
    installed = payload.url
    return { ok: true, result: true }
  }
  assert.equal(method, 'sendMessage')
  if (failure)
    return { ok: false, error_code: failure, description: 'temporary', parameters: { retry_after: 80 } }
  out.push(payload)
  return { ok: true, result: { message_id: 42 } }
})
const actor = (login: string) =>
  ({
    login,
    name: login,
    id: id(),
    alerts: [],
    reminders: true,
    created: Date.now(),
    zone: 'Asia/Almaty',
    reporting: 'Asia/Almaty',
    quiet: '00:00',
    endQuiet: '00:00',
  }) as Account
function init() {
  const s = empty()
  s.users = [actor('alex'), actor('beth')]
  save('live', s)
  out.length = 0
  failure = 0
  return s
}
let counter = 0
const chat = 81319242
function update(text: string, type = 'private') {
  return {
    update_id: ++counter,
    message: { text, from: { id: chat, language_code: 'ru' }, chat: { id: chat, type } },
  }
}
const send = (text: string) => webhook(config!.secret, update(text))

test('Railway callback is separate from the public site and never replaces another webhook', async () => {
  assert.equal(config!.webhook, 'https://api.example.test/api/webhook')
  assert.match(config!.secret, /^[A-Za-z0-9_-]{43}$/)
  assert.equal(configuration({ ...process.env, BOT_TOKEN: '' }), undefined)
  assert.equal(configuration({ ...process.env, ANT_TELEGRAM_WEBHOOK_ORIGIN: config!.site }), undefined)
  assert.equal(
    configuration({ ...process.env, ANT_TELEGRAM_WEBHOOK_ORIGIN: 'http://demo.test' }),
    undefined,
  )
  installed = 'https://other.example.test/webhook'
  await assert.rejects(() => register(api!, config!), /Another webhook/)
  assert.equal(installed, 'https://other.example.test/webhook')
  installed = ''
  await assert.rejects(() => register(api!, config!, 'unexpected_bot'), /BOT_NAME/)
  await connectTelegram()
  assert.equal(installed, config!.webhook)
})

test('Opt in from a private chat only, validate single-use code, notify without login binding, stop immediately', async () => {
  init()
  const incoming = update('/start notify')
  await assert.rejects(() => webhook('wrong', incoming), { statusCode: 403 })
  await webhook(config!.secret, update('/connect', 'group'))
  assert.equal(out.length, 0)
  await webhook(config!.secret, incoming)
  await webhook(config!.secret, incoming)
  assert.equal(out.length, 1)
  const code = out[0].text.match(/<code>([A-F0-9]{16})<\/code>/)[1]
  assert.ok(!JSON.stringify(load('live')).includes(code))
  const s = load('live'),
    u = s.users[0]
  const req = { action: 'telegramConnect', code }
  assert.throws(() => perform(s, u, 'demo', req))
  perform(s, u, 'live', req)
  assert.equal(u.tg, undefined)
  assert.equal(u.bot, true)
  assert.throws(() => perform(s, s.users[1], 'live', req))
  assert.throws(() => perform(s, u, 'live', req))
  assert.equal(view(s, u).telegramBot, 'ant_test_bot')
  assert.ok(!JSON.stringify(view(s, u)).includes(String(chat)))
  save('live', s)
  await deliver()
  assert.equal(out[1].text, 'Уведомления Telegram подключены')
  assert.match(out[1].reply_markup.inline_keyboard[0][0].url, /^https:\/\/app\.example\.test\/\?alert=/)
  const cur = load('live')
  perform(cur, cur.users[0], 'live', { action: 'telegramTest' })
  assert.throws(() => perform(cur, cur.users[0], 'live', { action: 'telegramTest' }), {
    statusCode: 429,
  })
  save('live', cur)
  await send('/stop')
  assert.equal(load('live').jobs.length, 0)
  assert.equal(load('live').users[0].bot, false)
  await send('/status')
  assert.equal(out.at(-1).text, 'Для подключения введите /connect')
})
test('Rotated, expired, cross-account codes are denied, disconnect revokes jobs without removing Telegram login', () => {
  const s = init(),
    u = s.users[0],
    t = Date.now()
  const old = issueCode(s, String(chat), t)
  const current = issueCode(s, String(chat), t + 1)
  assert.equal(pair(s, u, old, t + 2), false)
  assert.equal(pair(s, u, current, t + 600001), false)
  u.tg = String(chat)
  const own = issueCode(s, String(chat), t + 3)
  assert.equal(pair(s, s.users[1], own, t + 4), false)
  assert.ok(pair(s, u, own, t + 4))
  notify(s, u.id, 'Test')
  perform(s, u, 'live', { action: 'telegramDisconnect' })
  assert.equal(s.jobs.length, 0)
  assert.equal(u.tg, String(chat))
  assert.equal(u.bot, false)
})
test('Reminder text hides titles and amounts, respects quiet hours and ignores closed goals', async () => {
  const s = init(),
    u = s.users[0],
    t = Date.now()
  pair(s, u, issueCode(s, String(chat), t), t)
  u.language = 'EN'
  const g = { id: id(), owner: u.id, status: 'active', title: 'private 5000 ₸', due: t + hour } as any
  s.goals.push(g)
  u.quiet = '00:01'
  u.endQuiet = '23:59'
  const noon = Date.UTC(2026, 11, 10, 7)
  notify(s, u.id, 'private', undefined, false, noon)
  assert.ok(s.jobs[0].next > noon)
  s.jobs = []
  u.quiet = u.endQuiet
  notify(s, u.id, g.title, g, true, t - 1)
  save('live', s)
  await deliver()
  assert.match(out[0].text, /Time to send your report/)
  assert.ok(!JSON.stringify(out).includes('private'))
  const cur = load('live')
  notify(cur, u.id, 'private', cur.goals[0], true, t - 1)
  cur.goals[0].status = 'confirmed'
  save('live', cur)
  await deliver()
  assert.equal(out.length, 1)
})
test('Telegram rate limits postpone delivery and a blocked bot clears the subscription and pending queue', async () => {
  const s = init(),
    u = s.users[0],
    t = Date.now()
  pair(s, u, issueCode(s, String(chat), t), t)
  notify(s, u.id, 'confidential', undefined, false, t - 1)
  save('live', s)
  failure = 429
  await deliver()
  const cur = load('live')
  assert.ok(cur.jobs[0].next >= t + 80000)
  cur.jobs[0].next = t - 1
  notify(cur, u.id, 'another', undefined, false, t - 1)
  save('live', cur)
  failure = 403
  await deliver()
  assert.equal(load('live').jobs.length, 0)
  assert.equal(load('live').users[0].bot, false)
})
