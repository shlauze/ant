import { backup, DatabaseSync } from 'node:sqlite'
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve } from 'node:path'
import { randomUUID } from 'node:crypto'
import { db, directory } from './db.ts'
import { MAX_DATABASE_BYTES, dayIndex, slotForDay, remoteSettings, encryptBackup, storageClient } from './remote-backup-format.ts'

let inFlight = false
// Manual mode requires the same explicit consent as daily mode. Default off.
export async function runRemoteBackup(manual = false) {
  const mode = process.env.ANT_REMOTE_BACKUP_MODE
  if (!(mode === 'daily' || (manual && mode === 'manual')) || inFlight) return false
  const day = dayIndex(), slot = slotForDay(day)
  const marker = join(directory, 'remote-backup-last-day')
  if (!manual && existsSync(marker) && readFileSync(marker, 'utf8').trim() === String(day)) return false
  inFlight = true
  let temp: string | undefined
  try {
    const settings = remoteSettings()
    const pageCount = Number(db.prepare('PRAGMA page_count').get()?.page_count)
    const pageSize = Number(db.prepare('PRAGMA page_size').get()?.page_size)
    if (!Number.isFinite(pageCount * pageSize) || pageCount * pageSize > MAX_DATABASE_BYTES) throw Error('Database exceeds pilot backup size limit')
    temp = mkdtempSync(join(tmpdir(), 'ant-backup-'))
    const snapshot = join(temp, 'ant.sqlite')
    await backup(db, snapshot)
    chmodSync(snapshot, 0o600)
    if (statSync(snapshot).size > MAX_DATABASE_BYTES) throw Error('Snapshot exceeds pilot backup size limit')
    const copy = new DatabaseSync(snapshot, { readOnly: true })
    try {
      if (copy.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw Error('Snapshot integrity check failed')
    } finally { copy.close() }
    const keyPath = process.env.ANT_KEY_FILE?.trim() ? resolve(process.env.ANT_KEY_FILE.trim()) : join(directory, 'secret.key')
    const archive = encryptBackup(readFileSync(snapshot), readFileSync(keyPath), settings.key, day)
    await storageClient(settings).uploadVerified(slot, archive)
    mkdirSync(directory, { recursive: true, mode: 0o700 })
    const draft = marker + '.' + randomUUID()
    try { writeFileSync(draft, String(day), { mode: 0o600, flag: 'wx' }); renameSync(draft, marker) }
    finally { rmSync(draft, { force: true }) }
    console.info('ANT remote backup verified:', slot)
    return true
  } finally {
    if (temp) rmSync(temp, { recursive: true, force: true })
    inFlight = false
  }
}
