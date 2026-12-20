import test from 'node:test'
import assert from 'node:assert/strict'
import { randomBytes } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MAX_ARCHIVE_BYTES, encryptBackup, decryptBackup, slotForDay, remoteSettings, storageClient } from '../server/remote-backup-format.ts'

const dir = mkdtempSync(join(tmpdir(), 'ant-backup-test-'))
const dbFile = join(dir, 'sample.sqlite')
const db = new DatabaseSync(dbFile)
db.exec("CREATE TABLE synthetic (message TEXT); INSERT INTO synthetic VALUES ('fake pilot goal');")
db.close()
const database = readFileSync(dbFile)
rmSync(dir, { recursive: true, force: true })
const appKey = randomBytes(32), key = randomBytes(32), day = 20000, name = slotForDay(day)
const settings = remoteSettings({ SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic_test', SUPABASE_BACKUP_EMAIL:'backup@example.invalid', SUPABASE_BACKUP_PASSWORD:'fake password', ANT_BACKUP_KEY:key.toString('hex') })

test('encrypted SQLite backup restores byte-for-byte including application key, with no cleartext', () => {
  const archive = encryptBackup(database, appKey, key, day)
  assert.ok(!archive.includes(Buffer.from('fake pilot goal')))
  assert.ok(!archive.includes(appKey))
  assert.ok(!archive.equals(encryptBackup(database, appKey, key, day)))
  assert.deepEqual(decryptBackup(archive, key, name), { day, appKey, database })
})
test('tampering, wrong key, slot swapping, same key and oversized snapshots are rejected', () => {
  const archive = encryptBackup(database, appKey, key, day)
  const tampered = Buffer.from(archive); tampered[30] ^= 1
  assert.throws(() => decryptBackup(tampered, key, name))
  assert.throws(() => decryptBackup(archive, randomBytes(32), name))
  assert.throws(() => decryptBackup(archive, key, slotForDay(day+1)))
  assert.throws(() => encryptBackup(database, key, key, day))
  assert.throws(() => encryptBackup(Buffer.alloc(MAX_ARCHIVE_BYTES), appKey, key, day))
})
test('settings reject arbitrary host, privileged keys and invalid encryption keys', () => {
  const env = { SUPABASE_URL:'https://abcdefghijklmnopqrst.supabase.co', SUPABASE_PUBLISHABLE_KEY:'sb_publishable_synthetic_test', SUPABASE_BACKUP_EMAIL:'backup@example.invalid', SUPABASE_BACKUP_PASSWORD:'fake password', ANT_BACKUP_KEY:key.toString('hex') }
  assert.throws(()=>remoteSettings({...env,SUPABASE_URL:'https://evil.example'}))
  assert.throws(()=>remoteSettings({...env,SUPABASE_PUBLISHABLE_KEY:'sb_secret_synthetic'}))
  assert.throws(()=>remoteSettings({...env,ANT_BACKUP_KEY:'bad'}))
})
test('storage uses only scoped login, rotating path and authenticated round trip', async () => {
  const archive = encryptBackup(database, appKey, key, day)
  const calls: string[] = []
  const fake: typeof fetch = async (url, init) => {
    const p = String(url).replace(settings.origin,''); calls.push(p)
    assert.equal(init?.redirect,'error')
    if(p.startsWith('/auth/')) return Response.json({access_token:'fake_access_token'})
    assert.equal((init?.headers as Record<string,string>).Authorization,'Bearer fake_access_token')
    if (init?.method === 'POST') {
      assert.ok(Buffer.from(init.body as Uint8Array).equals(archive))
      return new Response('ok')
    }
    return new Response(new Uint8Array(archive))
  }
  const client = storageClient(settings,fake)
  await client.uploadVerified(name,archive)
  assert.deepEqual(calls, ['/auth/v1/token?grant_type=password','/storage/v1/object/ant-backups/pilot/'+name,'/storage/v1/object/authenticated/ant-backups/pilot/'+name])
  assert.deepEqual(await client.downloadVerified(name),{day,appKey,database})
  await assert.rejects(client.uploadVerified('other.txt',archive))
})
test('failed upload and altered remote payload are not accepted', async () => {
  const archive = encryptBackup(database, appKey, key, day)
  const auth = () => Response.json({access_token:'fake'})
  await assert.rejects(storageClient(settings,async (url)=>String(url).includes('/auth/')?auth():new Response('no',{status:403})).uploadVerified(name,archive))
  await assert.rejects(storageClient(settings,async (url,options)=>String(url).includes('/auth/')?auth():options?.method==='POST'?new Response('ok'):new Response('altered')).uploadVerified(name,archive))
})
