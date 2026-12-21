// Only imported in a separate local Playwright process. Intercept grammY before
// main.ts loads, while keeping the HTTP test server on its real localhost origin.
import { writeFileSync } from 'node:fs'
import { join } from 'node:path'
import assert from 'node:assert/strict'
assert.equal(process.env.BOT_TOKEN, '123456:mock_local_test')
process.env.PUBLIC_URL = 'https://api.example.test'
const { api } = await import('../server/telegram-config.ts')
process.env.PUBLIC_URL = ''
let url = ''
api.config.use(async (_prev, method, payload) => {
  if (method === 'getMe') return { ok: true, result: { is_bot: true, username: 'ant_test_bot' } }
  if (method === 'getWebhookInfo') return { ok: true, result: { url } }
  if (method === 'setWebhook') {
    url = payload.url
    return { ok: true, result: true }
  }
  assert.equal(method, 'sendMessage')
  const code = payload.text.match(/<code>([0-9A-F]{16})<\/code>/)?.[1]
  if (code) writeFileSync(join(process.env.ANT_DATA, 'mock-code'), code)
  return { ok: true, result: { message_id: 1 } }
})
