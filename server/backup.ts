import { backup, DatabaseSync } from 'node:sqlite'
import { db, directory } from './db.ts'
import { join } from 'node:path'
import { mkdirSync } from 'node:fs'
const dir = join(directory, 'backups')
mkdirSync(dir, { recursive: true, mode: 0o700 })
const file = join(dir, 'ant-' + Date.now() + '.sqlite')
await backup(db, file)
const copy = new DatabaseSync(file, { readOnly: true })
const result = copy.prepare('PRAGMA integrity_check').get()
copy.close()
if (result?.integrity_check !== 'ok') throw Error('Ошибка проверки копии')
console.log('Копия проверена', file)
