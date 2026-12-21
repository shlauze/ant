import { config, connectTelegram } from './telegram-config.ts'
if (!config) throw new Error('Укажите HTTPS PUBLIC_URL и BOT_TOKEN. Проверьте настройки webhook.')
try {
  await connectTelegram()
  console.log('Webhook подключён', config.webhook)
} catch {
  console.error('Проверьте токен, имя бота и адрес существующего webhook. Чужой webhook не заменяется.')
  process.exitCode = 1
}
