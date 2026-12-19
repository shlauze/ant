let bearerToken = ''
export function setBearerToken(token: string) {
  bearerToken = token
}
export const uid = () =>
  Array.from(crypto.getRandomValues(new Uint8Array(14)), (n) => n.toString(16).padStart(2, '0')).join('')
export async function api<T = any>(path: string, b?: unknown, key = uid()): Promise<T> {
  const file = b instanceof File
  let r: Response
  try {
    r = await fetch('/api/' + path, {
      method: b ? 'POST' : 'GET',
      cache: 'no-store',
      headers: {
        'x-ant': '1',
        'idempotency-key': key,
        ...(bearerToken ? { authorization: 'Bearer ' + bearerToken } : {}),
        ...(file
          ? { 'content-type': 'application/octet-stream', 'x-filename': encodeURIComponent(b.name) }
          : b
            ? { 'content-type': 'application/json' }
            : {}),
      },
      body: file ? b : b ? JSON.stringify(b) : undefined,
    })
  } catch {
    throw new Error('Нет связи с сервером. Проверьте подключение и повторите.')
  }
  const data = await r.json().catch(() => null)
  if (!r.ok || !data) throw new Error(data?.message || 'Ошибка соединения. Попробуйте снова.')
  return data
}
export type StateResponse<T = any> =
  { changed: true; data: T; now: number; etag: string } | { changed: false; now: number; etag: string }
export async function apiState<T = any>(join: string, etag = ''): Promise<StateResponse<T>> {
  const w = window as any
  const early = !etag && w.__antEarly?.join === join ? w.__antEarly : null
  if (early) delete w.__antEarly
  let r: Response
  try {
    r = await (early
      ? early.promise
      : fetch('/api/state?join=' + encodeURIComponent(join), {
          method: 'GET',
          cache: 'no-store',
          headers: {
            'x-ant': '1',
            ...(bearerToken ? { authorization: 'Bearer ' + bearerToken } : {}),
            ...(etag ? { 'if-none-match': etag } : {}),
          },
        }))
  } catch {
    throw new Error('Нет связи с сервером. Проверьте подключение и повторите.')
  }
  const nextEtag = r.headers.get('etag') || etag
  const headerNow = Number(r.headers.get('x-ant-now'))
  if (r.status === 304) {
    return {
      changed: false,
      now: Number.isFinite(headerNow) && headerNow > 0 ? headerNow : Date.now(),
      etag: nextEtag,
    }
  }
  const data = await r.json().catch(() => null)
  if (!r.ok || !data) throw new Error(data?.message || 'Ошибка соединения. Попробуйте снова.')
  return {
    changed: true,
    data,
    now:
      typeof data.now === 'number'
        ? data.now
        : Number.isFinite(headerNow) && headerNow > 0
          ? headerNow
          : Date.now(),
    etag: nextEtag,
  }
}
const validZone = (x: string) => {
  try {
    new Intl.DateTimeFormat('ru', { timeZone: x })
    return true
  } catch {
    return false
  }
}
const detectedZone = Intl.DateTimeFormat().resolvedOptions().timeZone
export const localZone = detectedZone && validZone(detectedZone) ? detectedZone : 'Asia/Almaty'
let cachedZones: string[] | null = null
export function getZones() {
  if (!cachedZones) {
    cachedZones = Array.from(
      new Set([
        localZone,
        'Asia/Almaty',
        'Asia/Astana',
        'Asia/Bishkek',
        'Asia/Tashkent',
        'Europe/Moscow',
        'UTC',
        ...(Intl.supportedValuesOf?.('timeZone') || []),
      ]),
    ).filter(validZone)
  }
  return cachedZones
}
export const tg = () => (window as any).Telegram?.WebApp
export const launchParams = new URLSearchParams(location.hash.slice(1))
export const isTelegram = launchParams.has('tgWebAppData')
let startParam = launchParams.get('tgWebAppStartParam') || ''
export const joinCode = () =>
  new URLSearchParams(location.search).get('join') ||
  startParam.replace(/^(party_|verify_|inv_|group_|partner_|challenge_)/, '') ||
  ''
export function clearJoinCode() {
  startParam = ''
}
export const installable = () =>
  !matchMedia('(display-mode: standalone)').matches && !(navigator as any).standalone
export const ios =
  /iPhone|iPod|iPad/.test(navigator.userAgent) ||
  (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1)
export const android = /Android/i.test(navigator.userAgent)
