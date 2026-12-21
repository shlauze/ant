import { createHmac } from 'node:crypto'
import { Api } from 'grammy'

// Use the backend origin for incoming webhooks. Pages intentionally requires a
// browser origin and X-Ant on writes, and must never see the webhook secret.
export function configuration(env: NodeJS.ProcessEnv) {
  const token = env.BOT_TOKEN?.trim()
  const publicOrigin = env.PUBLIC_URL
  const automatic = !!(
    env.RAILWAY_PUBLIC_DOMAIN ||
    env.RAILWAY_ENVIRONMENT_ID ||
    env.ANT_TELEGRAM_WEBHOOK_ORIGIN
  )
  const callback =
    env.ANT_TELEGRAM_WEBHOOK_ORIGIN ||
    (env.RAILWAY_PUBLIC_DOMAIN ? 'https://' + env.RAILWAY_PUBLIC_DOMAIN : publicOrigin)
  if (!token || !callback || !publicOrigin) return
  try {
    const origin = new URL(callback)
    const app = new URL(env.ANT_PAGES_ORIGIN || publicOrigin)
    const mini = new URL(publicOrigin)
    if (
      [origin, app, mini].some(
        (x) =>
          x.protocol !== 'https:' ||
          x.username ||
          x.password ||
          x.pathname !== '/' ||
          x.search ||
          x.hash,
      )
    )
      return
    if (env.ANT_PAGES_ORIGIN && origin.origin === app.origin) return
    const secret =
      env.WEBHOOK_SECRET ||
      createHmac('sha256', token).update('ANT Telegram webhook v1').digest('base64url')
    if (!/^[A-Za-z0-9_-]{24,128}$/.test(secret)) return
    return {
      token,
      secret,
      webhook: origin.origin + '/api/webhook',
      site: app.origin,
      mini: mini.origin,
      automatic,
    }
  } catch {
    return
  }
}

export const config = configuration(process.env)
export const api = config ? new Api(config.token, { timeoutSeconds: 10 }) : null
let active: string | undefined
export const notificationBot = () => active
type Transport = Pick<Api, 'getMe' | 'setWebhook' | 'getWebhookInfo'>
export async function register(
  client: Transport,
  settings: NonNullable<typeof config>,
  expected?: string,
) {
  const me = await client.getMe()
  if (
    !me.is_bot ||
    !me.username ||
    !/^[a-zA-Z0-9_]{5,32}$/.test(me.username) ||
    (expected && me.username.toLowerCase() !== expected.replace(/^@/, '').toLowerCase())
  )
    throw new Error('BOT_NAME mismatch')
  const previous = await client.getWebhookInfo()
  if (previous.url && previous.url !== settings.webhook)
    throw new Error('Another webhook is already installed')
  // Reapply the secret even when the URL is unchanged (token rotation).
  await client.setWebhook(settings.webhook, {
    secret_token: settings.secret,
    allowed_updates: ['message'],
  })
  const info = await client.getWebhookInfo()
  if (info.url !== settings.webhook) throw new Error('Webhook not confirmed')
  return me.username
}

export async function connectTelegram() {
  if (!api || !config) return
  active = await register(api, config, process.env.BOT_NAME)
  console.log('ANT Telegram ready @' + active)
}
export function bootstrapTelegram() {
  if (!config || !api) return
  if (!config.automatic) {
    // Self-hosted installs may use the existing manual webhook command.
    void api
      .getWebhookInfo()
      .then(async (info) => {
        if (info.url === config.webhook) active = (await api.getMe()).username
      })
      .catch(() => console.warn('ANT Telegram webhook not verified'))
    return
  }
  let attempts = 0
  const start = () =>
    void connectTelegram().catch(() => {
      console.warn(
        'ANT Telegram setup incomplete. Check BOT_TOKEN, BOT_NAME, HTTPS domain and existing webhook.',
      )
      setTimeout(start, Math.min(15 * 60000, 15000 * 2 ** Math.min(attempts++, 6))).unref()
    })
  start()
}
