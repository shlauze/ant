import Fastify from 'fastify'
import cookies from '@fastify/cookie'
import rateLimit from '@fastify/rate-limit'
import staticPlugin from '@fastify/static'
import { scrypt, randomBytes, timingSafeEqual } from 'node:crypto'
import { promisify } from 'node:util'
import { resolve, sep } from 'node:path'
import { brotliCompressSync, gzipSync, constants as zlibConstants } from 'node:zlib'
import { networkInterfaces } from 'node:os'
import QRCode from 'qrcode'
import sharp from 'sharp'
import { PDFDocument, PDFDict, PDFArray, PDFName } from 'pdf-lib'
import { z } from 'zod'
import {
  db,
  transaction,
  load,
  loadReadonly,
  save,
  id,
  open,
  seal,
  sha,
  signToken,
  verifyToken,
  audit,
  logEvent,
} from './db.ts'
import { tick, view, perform, check, zone, str, adminView, notify } from './domain.ts'
import { getPledgeRowByGoal, findPledgeByReceiptFile, projectPledgeForViewer, canAccessReceipt } from './pledges.ts'
import { isFeatureEnabled } from './flags.ts'
import { canViewProof } from './policy.ts'
import { purgeOldJobs, registerJobHandler, runDueJobs } from './scheduler.ts'
import { generateWeeklyReportForUser } from './weekly-report.ts'
import { buildAccessContext } from './social.ts'
import {bootstrapTelegram} from './telegram-config.ts'
import { webhook, deliver, telegram } from './bot.ts'
import { sample } from './sample.ts'
import { flushPostHogPilot } from './posthog.ts'
import { runRemoteBackup } from './remote-backup.ts'
import { day, hour } from '../shared.ts'
const publicOrigin = process.env.PUBLIC_URL ? new URL(process.env.PUBLIC_URL).origin : null
const pagesOrigin = process.env.ANT_PAGES_ORIGIN
  ? new URL(process.env.ANT_PAGES_ORIGIN).origin
  : null
if (pagesOrigin && (!pagesOrigin.startsWith('https:') || pagesOrigin !== process.env.ANT_PAGES_ORIGIN)) {
  throw new Error('ANT_PAGES_ORIGIN must be an exact HTTPS origin')
}
const isHttps = Boolean(publicOrigin?.startsWith('https:'))
const PRIVATE_PROXY_RANGES = ['loopback', 'linklocal', 'uniquelocal', '100.64.0.0/10']
function resolveTrustProxy(raw: string | undefined, hasPublicOrigin: boolean): boolean | string[] {
  const value = raw?.trim()
  if (!value) return hasPublicOrigin ? PRIVATE_PROXY_RANGES : false
  if (value === 'false' || value === '0') return false
  if (value === 'true') return true
  if (value === '1') return PRIVATE_PROXY_RANGES
  return value
    .split(',')
    .map((entry) => entry.trim())
    .filter(Boolean)
}
const app = Fastify({
  bodyLimit: 65536,
  forceCloseConnections: 'idle',
  trustProxy: resolveTrustProxy(process.env.TRUST_PROXY, Boolean(publicOrigin)),
})
function currentPhoneUrl() {
  if (publicOrigin) return publicOrigin
  if (process.env.HOST !== '0.0.0.0') return undefined
  const lanIp = Object.values(networkInterfaces())
    .flat()
    .find(
      (a) =>
        a?.family === 'IPv4' &&
        !a.internal &&
        /^(192\.168\.|10\.|172\.(1[6-9]|2[0-9]|3[01])\.)/.test(a.address),
    )?.address
  return lanIp ? 'http://' + lanIp + ':' + (process.env.PORT || 4173) : undefined
}
const phoneUrl = currentPhoneUrl()
let cachedQr: { url: string; qr: string } | null = null
const derive = promisify(scrypt)
const stmtFindSession = db.prepare('SELECT space,uid FROM sessions WHERE hash=? AND expires>?')
const stmtFindLiveSession = db.prepare(
  "SELECT uid FROM sessions WHERE hash=? AND space='live' AND expires>?",
)
const stmtDeleteSession = db.prepare('DELETE FROM sessions WHERE hash=?')
const stmtInsertSession = db.prepare('INSERT INTO sessions VALUES(?,?,?,?)')
const stmtFindReceipt = db.prepare('SELECT fingerprint,result FROM receipts WHERE key=? AND expires>?')
const stmtInsertReceipt = db.prepare('INSERT INTO receipts VALUES(?,?,?,?,?)')
const stmtUserFileSize = db.prepare('SELECT SUM(length(body)) AS total FROM files WHERE uid=?')
const stmtInsertFile = db.prepare(
  'INSERT INTO files(id,space,uid,at,meta,digest,body) VALUES(?,?,?,?,?,?,?)',
)
const stmtGetFile = db.prepare('SELECT body,meta FROM files WHERE id=? AND space=?')
const stmtHealth = db.prepare('SELECT 1')
const stmtMaintainSessions = db.prepare('DELETE FROM sessions WHERE expires<?')
const stmtMaintainDedup = db.prepare('DELETE FROM dedup WHERE expires<?')
const stmtMaintainReceipts = db.prepare('DELETE FROM receipts WHERE expires<?')
const stmtMaintainSpaces = db.prepare(
  "DELETE FROM spaces WHERE id!='live' AND modified<? AND id NOT IN (SELECT space FROM sessions)",
)
const stmtMaintainFiles = db.prepare(
  'DELETE FROM files WHERE (used=0 AND at<?) OR space NOT IN (SELECT id FROM spaces)',
)
await app.register(cookies)
await app.register(rateLimit, {
  max: 350,
  timeWindow: 60000,
  allowList: (req) => !req.url.startsWith('/api/'),
})
const frameAncestors =
  process.env.BOT_TOKEN && publicOrigin
    ? " 'self' https://web.telegram.org https://*.telegram.org"
    : " 'self'"
app.addHook('onRequest', async (req, reply) => {
  reply
    .header('X-Content-Type-Options', 'nosniff')
    .header('Referrer-Policy', 'no-referrer')
    .header(
      'Content-Security-Policy',
      "default-src 'self'; script-src 'self' https://telegram.org; style-src 'self' 'unsafe-inline'; font-src 'self' data:; img-src 'self' blob: data:; connect-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'; frame-ancestors" +
        frameAncestors,
    )
  if (isHttps) reply.header('Strict-Transport-Security', 'max-age=31536000; includeSubDomains')
  if (req.url.startsWith('/api/')) {
    reply.header('Cache-Control', 'private, no-store')
    if (req.method === 'POST' && req.url !== '/api/webhook') {
      const origin = req.headers.origin
      check(
        req.headers['x-ant'] === '1' &&
          (!origin || origin === (publicOrigin || req.protocol + '://' + req.host) || origin === pagesOrigin),
        'Откройте ANT в этом браузере',
        403,
      )
    }
  }
})
app.addHook('onSend', async (req, reply, payload) => {
  if (reply.statusCode === 304 || reply.statusCode === 204 || reply.getHeader('content-encoding')) {
    return payload
  }
  if (typeof payload !== 'string' && !Buffer.isBuffer(payload)) return payload
  const contentType = String(reply.getHeader('content-type') || '')
  if (!/^(application\/(json|javascript|manifest\+json)|text\/|image\/svg\+xml)/i.test(contentType)) {
    return payload
  }
  const buf = typeof payload === 'string' ? Buffer.from(payload) : payload
  if (buf.length < 1024) return payload
  const accept = String(req.headers['accept-encoding'] || '')
  let compressed: Buffer
  if (/\bbr\b/i.test(accept)) {
    compressed = brotliCompressSync(buf, {
      params: {
        [zlibConstants.BROTLI_PARAM_QUALITY]: 4,
        [zlibConstants.BROTLI_PARAM_MODE]: zlibConstants.BROTLI_MODE_TEXT,
      },
    })
    reply.header('Content-Encoding', 'br')
  } else if (/\bgzip\b/i.test(accept)) {
    compressed = gzipSync(buf, { level: 6 })
    reply.header('Content-Encoding', 'gzip')
  } else {
    return payload
  }
  const vary = reply.getHeader('vary')
  const varyList = (Array.isArray(vary) ? vary : vary ? [String(vary)] : [])
    .flatMap((v) => v.split(','))
    .map((v) => v.trim())
    .filter(Boolean)
  if (!varyList.some((v) => v.toLowerCase() === 'accept-encoding')) varyList.push('Accept-Encoding')
  reply.header('Vary', varyList.join(', '))
  reply.removeHeader('content-length')
  return compressed
})
app.setErrorHandler((e: any, _req, reply) => {
  const code = e instanceof z.ZodError ? 400 : e.statusCode || 500
  if (code >= 500 && !e.public) console.error('ANT error', e.name, e.code)
  reply.code(code).send({
    message: e.public
      ? e.message
      : code === 429
        ? 'Слишком много запросов. Повторите через минуту.'
        : code === 413
          ? 'Файл слишком большой'
          : code === 400
            ? 'Проверьте заполненные поля'
            : code === 404
              ? 'Страница не найдена'
              : 'Не удалось выполнить действие. Попробуйте снова.',
  })
})
function parseDemoCookie(raw: string) {
  const parts = raw.split('.')
  if (parts.length !== 4 || parts[0] !== 'demo') return null
  const [, uid, createdStr, sig] = parts
  if (!/^[A-Za-z0-9_-]{12,48}$/.test(uid) || !/^\d+$/.test(createdStr)) return null
  if (!verifyToken(uid + '.' + createdStr, sig)) return null
  const created = Number(createdStr)
  if (!Number.isFinite(created) || Date.now() - created >= day) return null
  return { uid, created, space: 'demo:' + uid }
}
const cookieOptions = (lifeMs: number) => ({
  httpOnly: true,
  path: '/',
  sameSite: 'lax' as const,
  secure: isHttps,
  maxAge: lifeMs / 1000,
})
function session(rawCookie: string) {
  const hash = sha(rawCookie)
  const row = stmtFindSession.get(hash, Date.now()) as { space: string; uid: string } | undefined
  if (row) {
    const space = String(row.space)
    const s = load(space),
      u = s.users.find((a) => a.id === row.uid)
    check(u, 'Сеанс завершён', 401)
    if (tick(s, Date.now())) save(space, s)
    return { space, s, u }
  }
  const demo = parseDemoCookie(rawCookie)
  check(demo, 'Сеанс завершён. Войдите снова.', 401)
  const s = sample(demo.created, demo.uid)
  tick(s, Date.now())
  save(demo.space, s)
  stmtInsertSession.run(hash, demo.space, demo.uid, demo.created + day)
  return { space: demo.space, s, u: s.users[0] }
}
function extractToken(req: any) {
  const auth = String(req.headers.authorization || '')
  if (auth.startsWith('Bearer ')) return auth.slice(7).trim()
  return req.cookies?.ant || ''
}
function createSession(reply: any, previous: string, space: string, uid: string) {
  const secret = id() + id(),
    life = space === 'live' ? day * 7 : day
  stmtDeleteSession.run(previous)
  stmtInsertSession.run(sha(secret), space, uid, Date.now() + life)
  reply.setCookie('ant', secret, cookieOptions(life))
  return secret
}
const login = str(32, 3)
  .regex(/^[a-zA-Z0-9_]+$/)
  .transform((x) => x.toLowerCase())
const password = z.string().min(8).max(128)
const join = z.object({
  name: str(40),
  zone,
  accept: z.literal(true),
  preference: z.enum(['free', 'social']),
  obstacle: str(60, 0),
  source: str(50, 0).optional(),
})
const loginFailures = new Map<string, { count: number; until: number; seen: number }>()
function recordLoginFailure(name: string) {
  const now = Date.now()
  if (loginFailures.size >= 2000) {
    for (const [k, v] of loginFailures) {
      if (v.until <= now && now - v.seen > 15 * 60000) loginFailures.delete(k)
    }
    if (loginFailures.size >= 2000) {
      const oldest = loginFailures.keys().next().value
      if (oldest) loginFailures.delete(oldest)
    }
  }
  const prev = loginFailures.get(name)
  const count = prev && now - prev.seen < 15 * 60000 ? prev.count + 1 : 1
  const until = count >= 5 ? now + Math.min(15 * 60000, 30000 * 2 ** (count - 5)) : 0
  loginFailures.delete(name)
  loginFailures.set(name, { count, until, seen: now })
}
const blockedPdfKeys = new Set([
  'JS',
  'JavaScript',
  'OpenAction',
  'AA',
  'Launch',
  'SubmitForm',
  'ImportData',
  'EmbeddedFiles',
  'RichMedia',
  'XFA',
])
const blockedPdfActions = new Set(['JavaScript', 'Launch', 'SubmitForm', 'ImportData', 'RichMedia'])
function hasUnsafePdfFeatures(doc: PDFDocument) {
  const stack: unknown[] = []
  const seen = new Set<unknown>()
  for (const [, obj] of doc.context.enumerateIndirectObjects()) stack.push(obj)
  while (stack.length) {
    const cur = stack.pop()
    if (!cur || seen.has(cur)) continue
    if (cur instanceof PDFDict) {
      seen.add(cur)
      for (const [k, v] of cur.entries()) {
        if (k instanceof PDFName && blockedPdfKeys.has(k.decodeText())) return true
        if (
          k instanceof PDFName &&
          k.decodeText() === 'S' &&
          v instanceof PDFName &&
          blockedPdfActions.has(v.decodeText())
        ) {
          return true
        }
        stack.push(v)
      }
    } else if (cur instanceof PDFArray) {
      seen.add(cur)
      for (let i = 0; i < cur.size(); i++) stack.push(cur.get(i))
    } else if (
      typeof cur === 'object' &&
      'dict' in cur &&
      (cur as { dict: unknown }).dict instanceof PDFDict
    ) {
      stack.push((cur as { dict: PDFDict }).dict)
    }
  }
  return false
}
app.get('/api/health', async () => {
  stmtHealth.get()
  return { ok: true }
})
app.get('/api/install', async () => {
  if (!phoneUrl) return {}
  if (!cachedQr || cachedQr.url !== phoneUrl) {
    cachedQr = { url: phoneUrl, qr: await QRCode.toDataURL(phoneUrl, { width: 384, margin: 3 }) }
  }
  return cachedQr
})
app.post('/api/auth', { config: { rateLimit: { max: 25, timeWindow: 60000 } } }, async (req, reply) => {
  const b = req.body as any,
    curToken = extractToken(req),
    previous = sha(curToken)
  check(b && typeof b === 'object', 'Некорректный запрос')
  if (b.action === 'logout') {
    stmtDeleteSession.run(previous)
    reply.clearCookie('ant', { path: '/' })
    return { ok: true }
  }
  if (b.action === 'linkTelegram') {
    const existing = stmtFindLiveSession.get(previous, Date.now()) as { uid: string } | undefined
    check(existing, 'Войдите в личный профиль, чтобы привязать Telegram', 401)
    const tgLink = telegram(str(8192).parse(b.init))
    return transaction(() => {
      const s = load('live')
      const u = s.users.find((a) => a.id === existing.uid)
      check(u, 'Сеанс завершён', 401)
      if (u.tg === tgLink.tg) {
        return { ok: true, linked: true }
      }
      const conflict = s.users.find((a) => (a.tg === tgLink.tg || s.telegramChats?.[a.id]===tgLink.tg) && a.id !== u.id)
      check(!s.telegramChats?.[u.id]||s.telegramChats[u.id]===tgLink.tg,'Этот аккаунт Telegram уже привязан к другому профилю',409)
      check(!conflict, 'Этот аккаунт Telegram уже привязан к другому профилю', 409)
      const inserted = db
        .prepare('INSERT OR IGNORE INTO dedup VALUES(?,?)')
        .run(tgLink.key, Date.now() + hour)
      check(inserted.changes, 'Запрос уже обработан. Откройте приложение заново.', 409)
      u.tg = tgLink.tg
      audit(s, u.id, 'telegram_linked', u.id)
      save('live', s)
      return { ok: true, linked: true }
    })
  }
  const tg = b.init ? telegram(str(8192).parse(b.init)) : null
  if (tg) {
    const existing = stmtFindLiveSession.get(previous, Date.now()) as { uid: string } | undefined
    if (existing || !b.accept) {
      const liveUsers = load('live').users
      if (existing && liveUsers.some((a) => a.id === existing.uid && a.tg === tg.tg))
        return curToken ? { ok: true, token: curToken } : { ok: true }
      if (!b.accept && !liveUsers.some((a) => a.login === 'tg_' + tg.tg)) return { setup: tg.name }
    }
  }
  const name = tg ? 'tg_' + tg.tg : login.parse(b.login)
  check(tg || !name.startsWith('tg_'), 'Логин зарезервирован')
  if (!tg && b.action !== 'register') {
    const failure = loginFailures.get(name)
    check(
      !failure || failure.until <= Date.now(),
      'Слишком много неудачных попыток входа. Повторите позже.',
      429,
    )
  }
  const account = tg ? undefined : load('live').users.find((a) => a.login === name)
  const salt = account?.hash?.split('.')[0] || randomBytes(16).toString('hex')
  const hash = tg
    ? ''
    : salt + '.' + ((await derive(password.parse(b.password), salt, 64)) as Buffer).toString('hex')
  return transaction(() => {
    const s = load('live')
    let u = s.users.find((a) => a.login === name)
    if (tg) {
      const inserted = db
        .prepare('INSERT OR IGNORE INTO dedup VALUES(?,?)')
        .run(tg.key, Date.now() + hour)
      check(inserted.changes, 'Вход уже выполнен. Откройте приложение заново.', 409)
    }
    // A delivery-only code must never create a login or grant access to the paired web account.
    if (tg && !u) {
      check(
        !Object.values(s.telegramChats ?? {}).includes(tg.tg) && !s.users.some(x=>x.tg===tg.tg),
        'Этот аккаунт Telegram уже привязан к другому профилю', 409,
      )
    }
    const registered = b.action === 'register' || Boolean(tg && !u)
    if (registered) {
      check(!u, 'Этот логин уже занят', 409)
      const p = join.parse(b)
      u = {
        id: id(),
        login: name,
        name: p.name,
        hash: tg ? undefined : hash,
        tg: tg?.tg,
        bot: false,
        created: Date.now(),
        alerts: [],
        zone: p.zone,
        reporting: p.zone,
        quiet: '22:00',
        endQuiet: '09:00',
        reminders: true,
        accepted: Date.now(),
        preference: p.preference,
        obstacle: p.obstacle,
        source: p.source === 'invite' ? 'invite' : tg ? 'telegram' : 'web',
      }
      s.users.push(u)
      logEvent(s, u.id, 'onboarding_started')
      logEvent(s, u.id, 'onboarding_completed')
    } else {
      const hashBuf = Buffer.from(hash)
      const storedBuf = u?.hash ? Buffer.from(u.hash) : null
      const validLogin = Boolean(
        u &&
        (tg
          ? u.tg === tg.tg
          : storedBuf && hashBuf.length === storedBuf.length && timingSafeEqual(hashBuf, storedBuf)),
      )
      if (!validLogin && !tg) recordLoginFailure(name)
      check(u && validLogin, 'Неверный логин или пароль', 401)
      if (!tg) loginFailures.delete(name)
    }
    logEvent(s, u.id, 'visit')
    save('live', s)
    const token = createSession(reply, previous, 'live', u.id)
    return tg ? { ok: true, token, registered } : { ok: true, registered }
  })
})
let lastLiveTickAt = 0
app.get('/api/state', async (req, reply) => {
  const rawCookie = extractToken(req)
  const hash = sha(rawCookie)
  const code = (req.query as any).join
  const join = typeof code === 'string' ? code : ''
  const nowMs = Date.now()
  const row = stmtFindSession.get(hash, nowMs) as { space: string; uid: string } | undefined
  let payload: Record<string, any>
  if (row) {
    const space = String(row.space)
    let s: ReturnType<typeof load>
    let u: ReturnType<typeof load>['users'][number] | undefined
    if (space === 'live' && nowMs - lastLiveTickAt < 2000) {
      s = loadReadonly(space)
      u = s.users.find((a) => a.id === row.uid)
      check(u, 'Сеанс завершён', 401)
    } else {
      s = load(space)
      u = s.users.find((a) => a.id === row.uid)
      check(u, 'Сеанс завершён', 401)
      if (space === 'live') lastLiveTickAt = nowMs
      if (tick(s, nowMs)) {
        const refreshed = transaction(() => session(rawCookie))
        s = refreshed.s
        u = refreshed.u
      }
    }
    payload = { ...view(s, u, join), installUrl: phoneUrl }
  } else {
    const existingDemo = parseDemoCookie(rawCookie)
    const demo = existingDemo || { uid: id(), created: nowMs }
    if (!existingDemo) {
      const token =
        'demo.' + demo.uid + '.' + demo.created + '.' + signToken(demo.uid + '.' + demo.created)
      reply.setCookie('ant', token, cookieOptions(day))
    }
    const s = sample(demo.created, demo.uid)
    tick(s, existingDemo ? nowMs : demo.created)
    payload = { ...view(s, s.users[0], join), installUrl: phoneUrl }
  }
  const etag = 'W/"' + sha(JSON.stringify({ ...payload, now: 0 })).slice(0, 24) + '"'
  const resNow = typeof payload.now === 'number' ? payload.now : nowMs
  reply.header('ETag', etag).header('X-Ant-Now', String(resNow))
  const inm = req.headers['if-none-match']
  if (inm && inm.split(',').some((tag) => tag.trim() === etag)) {
    return reply.code(304).send()
  }
  return payload
})
app.post('/api/do', async (req, reply) => {
  const body = req.body
  check(
    body && typeof body === 'object' && !Array.isArray(body) && !Buffer.isBuffer(body),
    'Некорректный запрос',
  )
  const rawCookie = extractToken(req)
  const key = tokenize(req.headers['idempotency-key'])
  return transaction(() => {
    const { space, s, u } = session(rawCookie)
    const scope = sha(u.id + key)
    const fingerprint = sha(JSON.stringify(body))
    const receipt = stmtFindReceipt.get(scope, Date.now()) as
      { fingerprint: string; result: string } | undefined
    if (receipt) {
      check(
        receipt.fingerprint === fingerprint,
        'Ключ повтора уже использован для другого действия',
        409,
      )
      return JSON.parse(String(receipt.result))
    }
    const created = perform(s, u, space, body)
    if ((body as any).action === 'delete') {
      reply.clearCookie('ant', { path: '/' })
    } else {
      stmtInsertReceipt.run(
        scope,
        u.id,
        fingerprint,
        JSON.stringify({ ok: true, created }),
        Date.now() + 2 * day,
      )
    }
    save(space, s)
    return { ok: true, created }
  })
})
function tokenize(v: unknown) {
  return str(100, 12).parse(v)
}
app.get('/api/admin', async (req) =>
  transaction(() => {
    const { s, u } = session(extractToken(req))
    return adminView(s, u)
  }),
)
app.get('/api/case/:id', async (req) =>
  transaction(() => {
    const { s, u, space } = session(extractToken(req))
    check(u.admin, 'Нет доступа', 403)
    const g = s.goals.find((g) => g.id === (req.params as any).id)
    check(g, 'Не найдено', 404)
    audit(s, u.id, 'Просмотр дела', g.id)
    save(space, s)
    const author = s.users.find((a) => a.id === g.owner)
    const reviewer = g.friend ? s.users.find((a) => a.id === g.friend) : undefined
    return {
      ...g,
      pledge: projectPledgeForViewer(s,getPledgeRowByGoal(g.id),u),
      invite: undefined,
      author: { name: author?.name || 'Участник удалён', id: g.owner, avatar: author?.avatar },
      reviewer: g.friend
        ? { id: g.friend, name: reviewer?.name || 'Участник удалён', avatar: reviewer?.avatar }
        : undefined,
    }
  }),
)
await app.register(async (uploadApp) => {
  uploadApp.addContentTypeParser(
    'application/octet-stream',
    { parseAs: 'buffer', bodyLimit: 10 * 1024 * 1024 },
    (_req, b, done) => done(null, b),
  )
  uploadApp.post(
    '/api/upload',
    { bodyLimit: 10 * 1024 * 1024, config: { rateLimit: { max: 25, timeWindow: 60000 } } },
    async (req) => {
      const rawCookie = extractToken(req),
        hash = sha(rawCookie),
        { u } = transaction(() => session(rawCookie))
      check(!u.blocked, 'Создание и приглашения приостановлены', 403)
      const data = req.body as Buffer
      check(
        Buffer.isBuffer(data) && data.length > 0 && data.length <= 10 * 1024 * 1024,
        'Нужен файл до 10 МБ',
      )
      const preSize = stmtUserFileSize.get(u.id)?.total
      check(Number(preSize || 0) + data.length <= 200 * 1024 * 1024, 'Исчерпан лимит хранилища 200 МБ')
      let rawName = 'file'
      try {
        rawName = decodeURIComponent(String(req.headers['x-filename'] || 'file'))
      } catch {
        check(false, 'Некорректное имя файла')
      }
      rawName = rawName
        .replace(/[/\\\u0000-\u001f]/g, '')
        .replace(/\.{2,}/g, '')
        .slice(0, 120)
      const fid = id()
      let type = '',
        bytes = data
      try {
        if (data.subarray(0, 5).toString() === '%PDF-') {
          const doc = await PDFDocument.load(data, { throwOnInvalidObject: true })
          const pages = doc.getPageCount()
          if (pages > 0 && pages <= 200 && !hasUnsafePdfFeatures(doc)) type = 'application/pdf'
        } else {
          const pic = sharp(data, { limitInputPixels: 32000000, failOn: 'warning' })
          const info = await pic.metadata()
          if (['jpeg', 'png', 'webp'].includes(info.format)) {
            bytes = await pic.rotate().webp({ quality: 90 }).toBuffer()
            type = 'image/webp'
          }
        }
      } catch {
        type = ''
      }
      check(
        type && bytes.length <= 10 * 1024 * 1024,
        'Поддерживаются корректные фото JPEG, PNG, WebP и файлы PDF до 10 МБ',
      )
      return transaction(() => {
        const row = stmtFindSession.get(hash, Date.now()) as { space: string; uid: string } | undefined
        check(row && row.uid === u.id, 'Сеанс завершён. Войдите снова.', 401)
        const space = String(row.space)
        const size = stmtUserFileSize.get(u.id)?.total
        check(Number(size || 0) + bytes.length <= 200 * 1024 * 1024, 'Исчерпан лимит хранилища 200 МБ')
        const meta = { id: fid, name: rawName || 'Файл', type, size: bytes.length }
        stmtInsertFile.run(
          fid,
          space,
          u.id,
          Date.now(),
          seal(Buffer.from(JSON.stringify(meta)), fid).toString('base64'),
          sha(bytes),
          seal(bytes, fid),
        )
        return meta
      })
    },
  )
})
app.get('/api/file/:id', async (req, reply) => {
  const rawToken = extractToken(req)
  const hash = sha(rawToken)
  const fid = String((req.params as any).id || '')
  const sessRow = stmtFindSession.get(hash, Date.now()) as { space: string; uid: string } | undefined
  let space: string, s: ReturnType<typeof load>, u: ReturnType<typeof load>['users'][number] | undefined
  if (sessRow) {
    space = String(sessRow.space)
    s = load(space)
    u = s.users.find((a) => a.id === sessRow.uid)
    check(u, 'Сеанс завершён', 401)
  } else {
    const res = transaction(() => session(rawToken))
    space = res.space
    s = res.s
    u = res.u
  }
  const pledge = space === 'live' ? findPledgeByReceiptFile(fid) : undefined
  const g = pledge ? s.goals.find(g=>g.id===pledge.goal_id && g.owner===pledge.owner_id) : s.goals.find((g) =>
    [...g.submissions, g.appeal].some((r) => r?.files.some((f) => f.id === fid)),
  )
  check(g && (pledge ? canAccessReceipt(pledge,u) : canViewProof(g, buildAccessContext(s, u, g.owner, { goal: g }))), 'Файл недоступен', 404)
  const row = stmtGetFile.get(fid, space) as { body: Uint8Array; meta: string } | undefined
  check(row, 'Файл удалён', 404)
  if (u.admin) {
    transaction(() => {
      const latest = load(space)
      audit(latest, u.id, 'Просмотр файла', g.id)
      save(space, latest)
    })
  }
  const meta = JSON.parse(open(Buffer.from(String(row.meta), 'base64'), fid).toString())
  const payload = open(Buffer.from(row.body as Uint8Array), fid)
  reply.header('Cache-Control', 'private, no-store').header('Content-Security-Policy', "default-src 'none'; sandbox").type(meta.type)
  if (meta.type === 'application/pdf')
    reply.header('Content-Disposition', 'attachment; filename=report.pdf')
  return reply.send(payload)
})
app.post('/api/webhook', async (req) => {
  await webhook(req.headers['x-telegram-bot-api-secret-token'], req.body)
  return { ok: true }
})
const assetsDir = resolve('dist', 'assets') + sep
app.get('/about', async (_req, reply) => {
  return reply.sendFile('about.html')
})
await app.register(staticPlugin, {
  root: resolve('dist'),
  maxAge: 0,
  preCompressed: true,
  setHeaders(reply, filePath) {
    if (filePath.startsWith(assetsDir)) {
      reply.header('Cache-Control', 'public, max-age=31536000, immutable')
    }
  },
})
function maintain() {
  const t = Date.now()
  transaction(() => {
    stmtMaintainSessions.run(t)
    stmtMaintainDedup.run(t)
    stmtMaintainReceipts.run(t)
    stmtMaintainSpaces.run(t - day)
    stmtMaintainFiles.run(t - day)
    if (isFeatureEnabled('ff_scheduler_v2')) purgeOldJobs(t)
    const s = load('live')
    lastLiveTickAt = t
    if (tick(s, t)) save('live', s)
  })
}
registerJobHandler('weekly_report_dispatch', async (payload) => {
  const uid = String(payload.userId || '')
  const weekKey = String(payload.weekKey || '')
  if (!uid || !weekKey) return
  const snapshot = load('live')
  const user = snapshot.users.find((x) => x.id === uid && !x.demo && !x.blocked)
  if (!user) return
  const party = snapshot.parties.find((p) => p.members.includes(uid))
  if (!isFeatureEnabled('ff_weekly_report', uid, party?.id ?? null)) return
  await generateWeeklyReportForUser(snapshot, user, weekKey, Date.now(), {
    deps: {
      notify(_s, targetUid, body, g, rem, at, actor, groupKey, category, priority) {
        transaction(() => {
          const cur = load('live')
          notify(cur, targetUid, body, g, rem, at, actor, groupKey, category, priority)
          save('live', cur)
        })
      },
    },
  })
})
maintain()
const maintainTimer = setInterval(() => {
  try {
    maintain()
  } catch (e) {
    console.error('ANT maintain error', e)
  }
}, 30000).unref()
const deliverTimer = setInterval(
  () => deliver().catch(() => console.error('Ошибка очереди уведомлений')),
  2000,
).unref()
const jobsTimer = setInterval(() => {
  if (!isFeatureEnabled('ff_scheduler_v2')) return
  runDueJobs().catch(() => console.error('Ошибка планировщика задач'))
}, 5000).unref()
const posthogTimer = setInterval(() => {
  flushPostHogPilot().catch(() => console.warn('ANT PostHog pilot flush deferred'))
}, 60000).unref()
const remoteBackup = () => { if (process.env.ANT_REMOTE_BACKUP_MODE === 'daily') runRemoteBackup().catch(() => console.warn('ANT remote backup not verified; check settings/size')) }
const backupTimer = setInterval(remoteBackup, 600_000).unref()
const url = await app.listen({
  host: process.env.HOST || '127.0.0.1',
  port: Number(process.env.PORT || 4173),
})
console.log('ANT', url)
bootstrapTelegram()
remoteBackup()
if (phoneUrl) console.log('На телефоне', phoneUrl)
let shuttingDown = false
async function shutdown() {
  if (shuttingDown) return
  shuttingDown = true
  clearInterval(maintainTimer)
  clearInterval(deliverTimer)
  clearInterval(jobsTimer)
  clearInterval(posthogTimer)
  clearInterval(backupTimer)
  const forceExit = setTimeout(() => process.exit(1), 10000)
  forceExit.unref()
  try {
    app.server.closeIdleConnections?.()
    await app.close()
  } catch (e) {
    console.error('ANT shutdown error', e)
    process.exitCode = 1
  } finally {
    try {
      db.close()
    } catch {}
  }
  process.exit(process.exitCode ?? 0)
}
process.on('SIGTERM', () => void shutdown())
process.on('SIGINT', () => void shutdown())
