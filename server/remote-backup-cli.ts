import { DatabaseSync } from 'node:sqlite'
import { mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join, resolve } from 'node:path'
import { validObject, remoteSettings, storageClient } from './remote-backup-format.ts'

async function main() {
  const [action, slot, destination] = process.argv.slice(2)
  if (action === 'backup') {
    if (!['daily', 'manual'].includes(process.env.ANT_REMOTE_BACKUP_MODE || '')) throw Error('Backup is disabled')
    const { runRemoteBackup } = await import('./remote-backup.ts')
    if (!await runRemoteBackup(true)) throw Error('Backup did not execute')
    return
  }
  if (action !== 'restore' || !slot || !validObject(slot) || !destination) throw Error('Usage: backup | restore slot-N.antbak NEW_DIRECTORY')
  const recovered = await storageClient(remoteSettings()).downloadVerified(slot)
  // Restore only to a new, dedicated directory. Never overwrite a running data volume.
  const dir = resolve(destination)
  mkdirSync(dir, { mode: 0o700, recursive: false })
  try {
    const file = join(dir, 'ant.sqlite')
    writeFileSync(file, recovered.database, { mode: 0o600, flag: 'wx' })
    writeFileSync(join(dir, 'secret.key'), recovered.appKey, { mode: 0o600, flag: 'wx' })
    const check = new DatabaseSync(file, { readOnly: true })
    try { if (check.prepare('PRAGMA integrity_check').get()?.integrity_check !== 'ok') throw Error('Recovered SQLite integrity check failed') }
    finally { check.close() }
  } catch (error) {
    rmSync(dir, { recursive: true, force: true })
    throw error
  }
  console.info('ANT isolated restore verified; UTC day:', recovered.day)
}
main().catch(() => { console.error('ANT remote backup/restore failed; inspect configuration and size limit without logging secrets.'); process.exitCode = 1 })
