import type { Store, Account } from '../server/db.ts'
import type { perform as action } from '../server/domain.ts'

export function finishWithFriend(
  perform: typeof action,
  s: Store,
  owner: Account,
  id: string,
  t: number,
) {
  const peer = s.users.find((u) => u.id !== owner.id && !u.blocked && !u.admin && !u.demo)!
  const g = s.goals.find((x) => x.id === id)!
  perform(s, peer, 'test', { action: 'enter', code: g.invite }, t)
  perform(s, owner, 'test', { action: 'assign', id, version: g.version }, t)
  perform(
    s,
    owner,
    'test',
    {
      action: 'submit',
      id,
      version: g.version,
      report: { text: 'Готовый результат', files: [], links: [] },
    },
    t,
  )
  perform(s, peer, 'test', { action: 'review', id, version: g.version, decision: 'yes' }, t)
}
