import { Api } from 'grammy'
const { PUBLIC_URL, BOT_TOKEN, WEBHOOK_SECRET } = process.env
if (
  !PUBLIC_URL?.startsWith('https://') ||
  !BOT_TOKEN ||
  !WEBHOOK_SECRET?.match(/^[a-zA-Z0-9_-]{24,128}$/)
)
  throw new Error('Укажите в .env адрес HTTPS, токен бота и секрет webhook')
const api = new Api(BOT_TOKEN)
const url = new URL('/api/webhook', PUBLIC_URL).href
try {
  await api.setWebhook(url, { secret_token: WEBHOOK_SECRET, allowed_updates: ['message'] })
  const state = await api.getWebhookInfo()
  if (state.url !== url) throw Error()
  console.log('Webhook подключён', url)
} catch {
  console.error('Подключение webhook не подтверждено. Проверьте адрес и параметры бота.')
  process.exitCode = 1
}
