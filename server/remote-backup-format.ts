import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto'

// Limits the seven rotating objects to < 35 MiB total. No compression, no unbounded reads.
export const MAX_ARCHIVE_BYTES = 5 * 1024 * 1024
const MAGIC = Buffer.from('ANTBAK01')
const HEADER_SIZE = MAGIC.length + 12
const OVERHEAD = HEADER_SIZE + 16 + 8 + 32
export const MAX_DATABASE_BYTES = MAX_ARCHIVE_BYTES - OVERHEAD
export const dayIndex = (now = Date.now()) => Math.floor(now / 86_400_000)
export const slotForDay = (day: number) => `slot-${day % 7}.antbak`
export function validObject(name: string) {
  return /^slot-[0-6]\.antbak$/.test(name)
}
export function readBackupKey(raw?: string) {
  if (!raw || !/^[a-f0-9]{64}$/i.test(raw)) throw Error('Invalid ANT_BACKUP_KEY')
  return Buffer.from(raw, 'hex')
}
function aad(name: string) {
  if (!validObject(name)) throw Error('Invalid backup object')
  return Buffer.from('ANTBAK01/ant-backups/pilot/' + name)
}
export function encryptBackup(database: Buffer, appKey: Buffer, backupKey: Buffer, day: number) {
  if (database.length < 100 || database.length > MAX_DATABASE_BYTES ||
      !database.subarray(0, 16).equals(Buffer.from('SQLite format 3\0'))) throw Error('Invalid or oversized database')
  if (appKey.length !== 32 || backupKey.length !== 32 || appKey.equals(backupKey)) throw Error('Independent 32-byte keys required')
  if (!Number.isSafeInteger(day) || day < 0) throw Error('Invalid day')
  const name = slotForDay(day), iv = randomBytes(12)
  const date = Buffer.alloc(8); date.writeBigUInt64BE(BigInt(day))
  const cipher = createCipheriv('aes-256-gcm', backupKey, iv)
  cipher.setAAD(aad(name))
  return Buffer.concat([MAGIC, iv, cipher.update(Buffer.concat([date, appKey, database])), cipher.final(), cipher.getAuthTag()])
}
export function decryptBackup(archive: Buffer, backupKey: Buffer, name: string) {
  if (archive.length <= OVERHEAD || archive.length > MAX_ARCHIVE_BYTES || !archive.subarray(0, MAGIC.length).equals(MAGIC)) throw Error('Invalid archive')
  const cipher = createDecipheriv('aes-256-gcm', backupKey, archive.subarray(MAGIC.length, HEADER_SIZE))
  cipher.setAAD(aad(name))
  cipher.setAuthTag(archive.subarray(-16))
  const plain = Buffer.concat([cipher.update(archive.subarray(HEADER_SIZE, -16)), cipher.final()])
  const day = Number(plain.readBigUInt64BE())
  if (!Number.isSafeInteger(day) || day < 0 || slotForDay(day) !== name) throw Error('Invalid archive day')
  const appKey = Buffer.from(plain.subarray(8, 40)), database = Buffer.from(plain.subarray(40))
  if (database.length < 100 || !database.subarray(0, 16).equals(Buffer.from('SQLite format 3\0'))) throw Error('Invalid SQLite payload')
  return { day, appKey, database }
}
type Settings = { origin: string; publishable: string; email: string; password: string; key: Buffer }
export function remoteSettings(env: NodeJS.ProcessEnv = process.env): Settings {
  const origin = env.SUPABASE_URL || '', publishable = env.SUPABASE_PUBLISHABLE_KEY || ''
  if (!/^https:\/\/[a-z0-9]{20}\.supabase\.co$/.test(origin) ||
      !/^sb_publishable_[a-zA-Z0-9_-]+$/.test(publishable) ||
      !env.SUPABASE_BACKUP_EMAIL || !env.SUPABASE_BACKUP_PASSWORD) throw Error('Invalid Supabase backup settings')
  return { origin, publishable, email: env.SUPABASE_BACKUP_EMAIL, password: env.SUPABASE_BACKUP_PASSWORD, key: readBackupKey(env.ANT_BACKUP_KEY) }
}
export function storageClient(s: Settings, fetcher: typeof fetch = fetch) {
  const req = (path: string, init: RequestInit = {}) => fetcher(s.origin + path, {
    ...init, redirect: 'error', signal: AbortSignal.timeout(30_000),
  })
  const authenticate = async () => {
    const r = await req('/auth/v1/token?grant_type=password', { method: 'POST',
      headers: { apikey: s.publishable, 'content-type': 'application/json' },
      body: JSON.stringify({ email: s.email, password: s.password }) })
    if (!r.ok) throw Error('Supabase backup authentication failed: ' + r.status)
    const auth = await r.json() as { access_token?: unknown }
    if (typeof auth.access_token !== 'string' || !auth.access_token) throw Error('Missing backup access token')
    return { apikey: s.publishable, Authorization: 'Bearer ' + auth.access_token }
  }
  const path = (name: string) => {
    if (!validObject(name)) throw Error('Invalid backup object')
    return '/ant-backups/pilot/' + name
  }
  async function download(name: string, headers: Record<string,string>) {
    const r = await req('/storage/v1/object/authenticated' + path(name), { headers })
    if (!r.ok || !r.body) throw Error('Download failed: ' + r.status)
    const reader = r.body.getReader(), chunks: Uint8Array[] = []
    let size = 0
    try {
      for (;;) {
        const { done, value } = await reader.read()
        if (done) break
        size += value.byteLength
        if (size > MAX_ARCHIVE_BYTES) throw Error('Remote archive too large')
        chunks.push(value)
      }
    } finally { await reader.cancel().catch(() => {}) }
    return Buffer.concat(chunks)
  }
  return {
    async uploadVerified(name: string, archive: Buffer) {
      path(name)
      if (archive.length > MAX_ARCHIVE_BYTES) throw Error('Archive too large')
      // Validate the encrypted envelope before upload; never upload cleartext.
      decryptBackup(archive, s.key, name)
      const headers = await authenticate()
      const r = await req('/storage/v1/object' + path(name), { method: 'POST',
        headers: { ...headers, 'content-type': 'application/octet-stream', 'x-upsert': 'true' },
        body: new Uint8Array(archive) })
      if (!r.ok) throw Error('Upload failed: ' + r.status)
      const returned = await download(name, headers)
      if (!returned.equals(archive)) throw Error('Remote checksum mismatch')
      decryptBackup(returned, s.key, name)
    },
    async downloadVerified(name: string) {
      path(name)
      return decryptBackup(await download(name, await authenticate()), s.key, name)
    },
  }
}
