import { useState } from 'react'
import { Check, Copy, Link2, UserMinus, X } from 'lucide-react'
import { AntShield as ShieldCheck, AntVerifyFriend as UserCheck } from './ant-icons'
import { Avatar, GoalLine, type Props } from './ui'
import { tr } from './language'

export function PartnerCard({ props }: { props: Props }) {
  const { d, open, run } = props
  const partner = d.partner
  const [confirmEnd, setConfirmEnd] = useState(false)
  const [inviteLink, setInviteLink] = useState('')
  const [copied, setCopied] = useState(false)

  if (!partner) return null

  const active = partner.active
  const friends = d.friends?.accepted || []

  return (
    <section className="panel pad stack top">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <h2>{tr('Партнёр ответственности')}</h2>
        <span className="pill">
          <ShieldCheck size={14} />
          {active ? tr('Активен') : tr('Не выбран')}
        </span>
      </div>

      {active ? (
        <>
          <div className="row lined" style={{ flexWrap: 'wrap' }}>
            <Avatar a={active.partner} size={46} />
            <div className="grow">
              <b>{active.partner.name}</b>
              <small>{tr('Видит выбранные обязательства и получает запросы на проверку')}</small>
            </div>
            {!confirmEnd ? (
              <button type="button" className="textBtn danger" onClick={() => setConfirmEnd(true)}>
                <UserMinus size={16} />
                {tr('Завершить')}
              </button>
            ) : (
              <div className="row">
                <button
                  type="button"
                  className="secondary danger"
                  onClick={async () => {
                    await run({ action: 'partnerEnd' }, tr('Партнёрство завершено'), true)
                    setConfirmEnd(false)
                  }}
                >
                  {tr('Подтвердить выход')}
                </button>
                <button type="button" className="textBtn" onClick={() => setConfirmEnd(false)}>
                  {tr('Отмена')}
                </button>
              </div>
            )}
          </div>
          {confirmEnd && (
            <p className="notice">
              {tr(
                'Партнёр получит нейтральное уведомление, для бесплатных целей можно будет выбрать другого друга.',
              )}
            </p>
          )}
          <div className="stack">
            <b>{tr('Обязательства партнёра')}</b>
            {active.sharedCommitments.length ? (
              <div className="flatList list">
                {active.sharedCommitments.map((g) => (
                  <GoalLine key={g.id} g={g} peer open={open} />
                ))}
              </div>
            ) : (
              <p>{tr('Пока нет доступных обязательств партнёра.')}</p>
            )}
          </div>
        </>
      ) : (
        <>
          <p>
            {tr(
              'Выберите одного партнёра ответственности из друзей или отправьте одноразовое приглашение по ссылке.',
            )}
          </p>

          {partner.pending.map((req) => (
            <div key={req.id} className="row lined" style={{ flexWrap: 'wrap' }}>
              <Avatar a={req.user} />
              <div className="grow">
                <b>{req.user.name}</b>
                <small>
                  {req.direction === 'incoming' ? tr('Входящее приглашение') : tr('Запрос отправлен')}
                </small>
              </div>
              {req.direction === 'incoming' && (
                <>
                  <button
                    type="button"
                    className="smallBtn"
                    onClick={() =>
                      run(
                        { action: 'partnerRespond', id: req.id, decision: 'accept' },
                        tr('Партнёр назначен'),
                        true,
                      )
                    }
                  >
                    <Check size={16} />
                    {tr('Принять')}
                  </button>
                  <button
                    type="button"
                    className="textBtn"
                    onClick={() =>
                      run({ action: 'partnerRespond', id: req.id, decision: 'decline' }, undefined, true)
                    }
                  >
                    <X size={16} />
                    {tr('Отклонить')}
                  </button>
                </>
              )}
            </div>
          ))}

          {friends.length > 0 && (
            <div className="stack">
              <b>{tr('Выбрать из друзей')}</b>
              {friends.map((f) => {
                const alreadyPending = partner.pending.some((p) => p.user.id === f.id)
                return (
                  <div key={f.id} className="row lined" style={{ flexWrap: 'wrap' }}>
                    <Avatar a={f} />
                    <span className="grow">{f.name}</span>
                    <button
                      type="button"
                      className="secondary"
                      disabled={alreadyPending}
                      onClick={() =>
                        run({ action: 'partnerRequest', user: f.id }, tr('Приглашение отправлено'), true)
                      }
                    >
                      <UserCheck size={16} />
                      {alreadyPending ? tr('Ожидает ответа') : tr('Предложить партнёрство')}
                    </button>
                  </div>
                )
              })}
            </div>
          )}

          {d.features?.ff_invitations_v2 && (
            <button
              type="button"
              className="secondary"
              onClick={async () => {
                const created = await run(
                  { action: 'inviteCreate', kind: 'partner', maxUses: 1 },
                  tr('Ссылка создана'),
                  true,
                )
                if (created && typeof created === 'object') {
                  const inv = created as unknown as { deepLink?: string; webUrl?: string }
                  setInviteLink(inv.deepLink || (d.installUrl || location.origin) + (inv.webUrl || ''))
                }
              }}
            >
              <Link2 size={16} />
              {tr('Пригласить партнёра по ссылке')}
            </button>
          )}

          {inviteLink && (
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <input readOnly aria-label={tr('Ссылка')} value={inviteLink} />
              <button
                type="button"
                className="secondary"
                onClick={async () => {
                  await navigator.clipboard?.writeText(inviteLink).catch(() => {})
                  setCopied(true)
                }}
              >
                {copied ? <Check size={16} /> : <Copy size={16} />}
                {copied ? tr('Скопировано') : tr('Копировать')}
              </button>
            </div>
          )}
        </>
      )}
    </section>
  )
}
