import { transaction, load, save, audit } from './db.ts'
const login = process.argv[2]?.toLowerCase()
transaction(() => {
  const s = load('live')
  const u = login && s.users.find((a) => a.login === login)
  if (!u) throw new Error('Укажите логин зарегистрированного пользователя. npm run admin -- LOGIN')
  u.admin = process.argv[3] !== 'remove'
  audit(s, 'operator', u.admin ? 'Назначен администратор' : 'Сняты права администратора', u.id)
  save('live', s)
  console.log(u.admin ? 'Права выданы' : 'Права сняты')
})
