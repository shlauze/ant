import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { hour, nextWallEpoch } from '../shared.ts'

const root = mkdtempSync(join(tmpdir(), 'ant-bot-'))
process.env.ANT_DATA = root
process.env.BOT_TOKEN = '123456:TEST_BOT_TOKEN'
process.env.PUBLIC_URL = 'https://ant.example.com'
process.env.WEBHOOK_SECRET = 'test_webhook_secret_token_123456'

const { db } = await import('../server/db.ts')
const { telegram, webhook } = await import('../server/bot.ts')

after(() => {
  db.close()
  rmSync(root, { recursive: true, force: true })
})

function signInitData(params: Record<string, string>) {
  const entries = Object.entries(params).sort(([a], [b]) => a.localeCompare(b))
  const dataCheckString = entries.map(([k, v]) => k + '=' + v).join('\n')
  const secret = createHmac('sha256', 'WebAppData').update(process.env.BOT_TOKEN!).digest()
  const hash = createHmac('sha256', secret).update(dataCheckString).digest('hex')
  const q = new URLSearchParams({ ...params, hash })
  return q.toString()
}

test('telegram() validates HMAC signature and rejects tampered or expired initData', () => {
  const nowSec = Math.floor(Date.now() / 1000)
  const valid = signInitData({
    auth_date: String(nowSec),
    user: JSON.stringify({ id: 987654, first_name: 'Алина', allows_write_to_pm: true }),
  })
  const parsed = telegram(valid)
  assert.equal(parsed.tg, '987654')
  assert.equal(parsed.name, 'Алина')
  assert.equal(parsed.bot, true)

  const tampered = valid.replace('987654', '987655')
  assert.throws(() => telegram(tampered), { statusCode: 401 })

  const expired = signInitData({
    auth_date: String(nowSec - 301),
    user: JSON.stringify({ id: 987654, first_name: 'Алина' }),
  })
  assert.throws(() => telegram(expired), { statusCode: 401 })
})

test('webhook() enforces secret token and ignores non-start updates safely', async () => {
  await assert.rejects(() => webhook('wrong-secret', {}), { statusCode: 403 })
  await assert.doesNotReject(() =>
    webhook(process.env.WEBHOOK_SECRET, { update_id: 1, message: { text: 'hi' } }),
  )
})

test('nextWallEpoch() computes exact wake time after quiet hours across midnight', () => {
  const zone = 'Asia/Almaty'
  const night = Date.parse('2026-12-18T22:30+05:00')
  const wake = nextWallEpoch('09:00', zone, night)
  assert.equal(wake, Date.parse('2026-12-19T09:00+05:00'))
  assert.equal(wake - night, 10.5 * hour)
})
