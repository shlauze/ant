import { useState } from 'react'
import {
  AntCompleted as CheckCircle2,
  AntDocument as FileText,
  AntShield as ShieldCheck,
  AntWallet as Wallet,
} from './ant-icons'
import {
  pledgeFunds,
  PLEDGE_MAX_KZT,
  PLEDGE_MIN_KZT,
  type Data,
  type FileInfo,
  type PledgeInput,
  type PledgeView,
  type PledgeStatus,
} from '../shared'
import { api } from './api'
import { tr } from './language'
import type { Run, Open } from './ui'

export const formatKzt = (amount: number) =>
  new Intl.NumberFormat('ru-KZ', { maximumFractionDigits: 0 }).format(amount) + ' ₸'
const statuses: Record<PledgeStatus, string> = {
  committed: 'Обещание зафиксировано',
  awaiting_appeal: 'Расчёт приостановлен',
  due: 'Ожидается чек перевода',
  receipt_submitted: 'Чек на проверке',
  settled: 'Чек подтверждён',
  released: 'Перевод не требуется',
  cancelled: 'Обещание отменено',
}
export function validPledge(value: PledgeInput | undefined, d: Data) {
  if (!value) return true
  if (!d.friends?.accepted.some((f) => f.id === value.reviewerId)) return false
  if (!d.features?.ff_pledge_p2p || d.pledgeSummary?.pending.length) return false
  if (
    !Number.isInteger(value.amountKzt) ||
    value.amountKzt < PLEDGE_MIN_KZT ||
    value.amountKzt > PLEDGE_MAX_KZT
  )
    return false
  if (value.beneficiaryKind === 'charity') return pledgeFunds.some((f) => f.key === value.charityKey)
  return (
    (value.beneficiaryKind === 'friend' ? d.friends?.accepted : d.team?.members)?.some(
      (p) => p.id !== d.me.id && p.id === value.recipientUserId,
    ) ?? false
  )
}
export function PledgeComposerSection({
  d,
  value,
  onChange,
  attempted,
  reviewerId,
  onInvite,
}: {
  reviewerId?: string
  onInvite: () => void
  d: Data
  value?: PledgeInput
  onChange: (v?: PledgeInput) => void
  attempted: boolean
}) {
  const blocked = Boolean(d.pledgeSummary?.pending.length)
  const friends = d.friends?.accepted || []
  const party = d.team?.members.filter((p) => p.id !== d.me.id) || []
  const people = value?.beneficiaryKind === 'friend' ? friends : party
  const invalidAmount = Boolean(
    attempted &&
    value &&
    (!Number.isInteger(value.amountKzt) ||
      value.amountKzt < PLEDGE_MIN_KZT ||
      value.amountKzt > PLEDGE_MAX_KZT),
  )
  return (
    <section className="pledgeBox pledgeEditor" data-testid="pledge-composer">
      <label className="pledgeSwitch settingRow">
        <Wallet size={18} aria-hidden />
        <span>{tr('Цена слова')}</span>
        <strong>{value ? formatKzt(value.amountKzt) : tr('Без ставки')}</strong>
        <input
          aria-label={tr('Цена слова')}
          type="checkbox"
          checked={!!value}
          disabled={(blocked || !friends.length) && !value}
          onChange={(e) =>
            onChange(
              e.target.checked
                ? {
                    amountKzt: 1000,
                    reviewerId: reviewerId || friends[0]?.id,
                    recipientUserId: reviewerId || friends[0]?.id,
                    beneficiaryKind: 'friend',
                    accepted: false,
                  }
                : undefined,
            )
          }
        />
      </label>
      {!friends.length && !blocked && (
        <div className="pledgeHelp">
          <small>{tr('Для ставки нужен друг, который проверит результат.')}</small>
          {d.features?.ff_invitations_v2 && (
            <button type="button" onClick={onInvite}>
              {tr('Добавить друга')}
            </button>
          )}
        </div>
      )}
      {blocked && <p className="notice">{tr('Сначала завершите предыдущий расчёт по цене слова')}</p>}
      {value && (
        <div className="pledgeFields">
          <p className="muted">
            {tr('Добровольное денежное обещание. ANT не принимает и не списывает деньги.')}
          </p>
          <label>
            {tr('Кто проверит цель')}
            <select
              required
              aria-invalid={attempted && !friends.some((f) => f.id === value.reviewerId)}
              value={value.reviewerId || ''}
              onChange={(e) =>
                onChange({
                  ...value,
                  reviewerId: e.target.value,
                  ...(value.beneficiaryKind === 'friend' && value.recipientUserId === value.reviewerId
                    ? { recipientUserId: e.target.value }
                    : {}),
                })
              }
            >
              <option value="">{tr('Выберите друга для проверки')}</option>
              {friends.map((f) => (
                <option key={f.id} value={f.id}>
                  {f.name} · {f.id.slice(-6)}
                </option>
              ))}
            </select>
          </label>
          {!friends.length && <p>{tr('Сначала добавьте друга')}</p>}
          <div className="pledgeActions" style={{ flexWrap: 'wrap' }}>
            {[1000, 3000, 5000].map((n) => (
              <button
                type="button"
                key={n}
                aria-pressed={value.amountKzt === n}
                className={value.amountKzt === n ? 'primary' : 'secondary'}
                onClick={() => onChange({ ...value, amountKzt: n })}
              >
                {formatKzt(n)}
              </button>
            ))}
          </div>
          <div className="pledgeAmount">
            <label>
              {tr('Сумма в тенге')}
              <input
                type="number"
                min={PLEDGE_MIN_KZT}
                max={PLEDGE_MAX_KZT}
                step={1}
                inputMode="numeric"
                aria-invalid={invalidAmount}
                aria-describedby="pledgeRange"
                value={value.amountKzt || ''}
                onChange={(e) => onChange({ ...value, amountKzt: Number(e.target.value) })}
                required
              />
            </label>
            <small id="pledgeRange" className={invalidAmount ? 'taskError' : undefined}>
              {invalidAmount && tr('Укажите целую сумму') + ' · '}
              {formatKzt(PLEDGE_MIN_KZT)} — {formatKzt(PLEDGE_MAX_KZT)}
            </small>
          </div>
          <label>
            {tr('Получатель при невыполнении')}
            <select
              value={value.beneficiaryKind}
              onChange={(e) =>
                onChange({
                  amountKzt: value.amountKzt,
                  reviewerId: value.reviewerId,
                  ...(e.target.value === 'charity'
                    ? { charityKey: 'dara' }
                    : {
                        recipientUserId: e.target.value === 'friend' ? value.reviewerId : party[0]?.id,
                      }),
                  beneficiaryKind: e.target.value as PledgeInput['beneficiaryKind'],
                  accepted: false,
                })
              }
            >
              <option value="charity">{tr('Благотворительность')}</option>
              <option value="friend" disabled={!friends.length}>
                {tr('Друг')}
              </option>
              <option value="party" disabled={!party.length}>
                {tr('Участник пати')}
              </option>
            </select>
          </label>
          {value.beneficiaryKind === 'charity' ? (
            <label>
              {tr('Название благотворительной организации')}
              <select
                value={value.charityKey || ''}
                onChange={(e) => onChange({ ...value, charityKey: e.target.value })}
                required
              >
                {pledgeFunds.map((f) => (
                  <option value={f.key} key={f.key}>
                    {f.name}
                  </option>
                ))}
              </select>
            </label>
          ) : (
            <label>
              {tr('Выберите получателя')}
              <select
                aria-invalid={attempted && !people.some((person) => person.id === value.recipientUserId)}
                value={value.recipientUserId || ''}
                onChange={(e) => onChange({ ...value, recipientUserId: e.target.value })}
                required
              >
                <option value="">{tr('Выберите получателя')}</option>
                {people.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.name} · {p.id.slice(-6)}
                  </option>
                ))}
              </select>
            </label>
          )}
          <small>
            {tr(
              'При выполнении ничего переводить не нужно. При невыполнении — дождитесь окончания срока апелляции, затем переведите самостоятельно и приложите чек.',
            )}
          </small>
          <small>
            {tr(
              'Друг может получить перевод. Если он отклонит отчёт, потребуется ваше согласие. Отмена доступна 15 минут.',
            )}
          </small>
          {attempted && !validPledge(value, d) && (
            <p className="taskError" tabIndex={-1} role="alert">
              {tr('Проверьте сумму и получателя цены слова')}
            </p>
          )}
        </div>
      )}
    </section>
  )
}
export function PledgeReviewSummary({ value, d }: { value: PledgeInput; d: Data }) {
  const name =
    pledgeFunds.find((f) => f.key === value.charityKey)?.name ||
    (value.beneficiaryKind === 'friend' ? d.friends?.accepted : d.team?.members)?.find(
      (p) => p.id === value.recipientUserId,
    )?.name
  return (
    <div className="pledgeBox stack">
      <b>
        {tr('Цена слова')} · {formatKzt(value.amountKzt)}
      </b>
      <p>
        {tr('Кто проверит цель')} · {d.friends?.accepted.find((f) => f.id === value.reviewerId)?.name}
        <br />
        {tr('Получатель при невыполнении')}: {name}
      </p>
      <small>{tr('Перевод совершается вне ANT. Залог не резервируется на банковском счёте.')}</small>
      <small>
        {tr(
          'Друг может получить перевод. Если он отклонит отчёт, потребуется ваше согласие. Отмена доступна 15 минут.',
        )}
      </small>
    </div>
  )
}
export function PledgeDetailCard({
  pledge: p,
  run,
  compact = false,
}: {
  pledge: PledgeView
  run: Run
  compact?: boolean
}) {
  const [file, setFile] = useState<File | null>(null)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [accepted, setAccepted] = useState(false)
  async function send() {
    if (!file || busy) return
    setBusy(true)
    setError('')
    try {
      const f = await api<FileInfo>('upload', file)
      const ok = await run(
        { action: 'pledgeSubmitReceipt', id: p.goalId, pledgeVersion: p.version, fileId: f.id },
        tr('Чек отправлен'),
        true,
      )
      if (ok) setFile(null)
    } catch (e) {
      setError(e instanceof Error ? e.message : tr('Не удалось загрузить чек'))
    } finally {
      setBusy(false)
    }
  }
  async function decide(decision: 'confirm' | 'reject') {
    if (busy || (decision === 'confirm' && !accepted)) return
    setBusy(true)
    try {
      await run(
        { action: 'pledgeConfirmReceipt', id: p.goalId, pledgeVersion: p.version, decision },
        tr('Изменения сохранены'),
        compact,
      )
      setAccepted(false)
    } finally {
      setBusy(false)
    }
  }
  return (
    <section className="pledgeBox stack" data-testid="pledge-detail">
      <div className="pledgeHead">
        <span>
          <Wallet size={19} aria-hidden="true" />
          <b>{tr('Цена слова')}</b>
        </span>
        <strong>{formatKzt(p.amountKzt)}</strong>
      </div>
      <span className="pledgeStatus" role="status">
        {tr(statuses[p.status])}
      </span>
      {compact && (
        <small>
          {tr('Автор')}: {p.ownerName}
        </small>
      )}
      <small>
        {tr('Получатель при невыполнении')}: {p.recipientName}
      </small>
      {p.status === 'committed' && (
        <small>{tr('Отмена доступна в течение 15 минут после создания.')}</small>
      )}
      {p.status === 'awaiting_appeal' && (
        <small>{tr('Не переводите деньги до окончательного решения по цели.')}</small>
      )}
      {p.receiptFileId && (
        <a
          className="secondary pledgeFile"
          href={'/api/file/' + encodeURIComponent(p.receiptFileId)}
          target="_blank"
          rel="noopener noreferrer"
        >
          <FileText size={17} />
          {tr('Открыть чек')}
        </a>
      )}
      {p.canSubmitReceipt && (
        <>
          <b>
            {tr('Закрыть обещание')} · {formatKzt(p.amountKzt)} → {p.recipientName}
          </b>
          {p.donationUrl ? (
            <a href={p.donationUrl} target="_blank" rel="noopener noreferrer">
              {tr('Перейти на сайт фонда')}
            </a>
          ) : (
            p.beneficiaryKind !== 'charity' && (
              <p>{tr('Уточните реквизиты у получателя и сделайте перевод в Kaspi самостоятельно.')}</p>
            )
          )}
          <p>{tr('Если вы уже сделали перевод, загрузите чек. Скройте лишние банковские данные.')}</p>
          <label>
            {tr('Чек перевода')}{' '}
            <input
              type="file"
              accept="image/*,application/pdf"
              onChange={(e) => {
                setFile(e.target.files?.[0] || null)
                setError('')
              }}
              disabled={busy}
            />
          </label>
          {error && (
            <p className="error" role="alert">
              {tr(error)}
            </p>
          )}
          <button
            type="button"
            className="primary wide"
            disabled={!file || busy}
            onClick={() => void send()}
          >
            {tr('Отправить чек')}
          </button>
        </>
      )}
      {p.canConfirmReceipt && (
        <>
          <label className="check">
            <input type="checkbox" checked={accepted} onChange={(e) => setAccepted(e.target.checked)} />
            {p.beneficiaryKind === 'charity'
              ? tr('Я проверил сумму и фонд в чеке')
              : tr('Подтверждаю, что проверил получение перевода')}
          </label>
          <div className="pledgeActions">
            <button
              type="button"
              className="secondary"
              disabled={busy}
              onClick={() => void decide('reject')}
            >
              {tr('Отклонить чек')}
            </button>
            <button
              type="button"
              className="primary"
              disabled={busy || !accepted}
              onClick={() => void decide('confirm')}
            >
              <CheckCircle2 size={16} />
              {p.beneficiaryKind === 'charity' ? tr('Подтвердить чек') : tr('Получение подтверждено')}
            </button>
          </div>
        </>
      )}
      <small className="pledgeDisclosure">
        <ShieldCheck size={14} />
        {tr('ANT фиксирует обещание и ручное подтверждение чека, не банковскую транзакцию.')}
      </small>
    </section>
  )
}
export function PledgeHomeBanner({ d, run, open }: { d: Data; run: Run; open: Open }) {
  const pending = d.pledgeSummary?.pending ?? []
  const reviews = d.pledgeReviews ?? []
  const summary = d.pledgeSummary
  if (!pending.length && !reviews.length && !summary?.activeKzt && !summary?.settledKzt) {
    if (!d.me.demo && !d.features?.ff_pledge_p2p) return null
    return (
      <section className="panel pad pledgeHome pledgeIntro" data-testid="pledge-intro">
        <div className="grow">
          <h2><Wallet size={19} aria-hidden="true" /> {tr('Цена слова')}</h2>
          <p>{tr('Результат проверит друг. Можно начать бесплатно или пообещать перевод в ₸ на случай срыва.')}</p>
        </div>
        <button type="button" className="secondary" onClick={() => open('new')}>{tr('Дать слово')}</button>
      </section>
    )
  }
  return (
    <section className="panel stack pledgeHome" data-testid="pledge-home">
      <div className="sectionTitle">
        <h2>{tr('Цена слова')}</h2>
        {!!d.pledgeSummary?.outstandingKzt && <b>{formatKzt(d.pledgeSummary.outstandingKzt)}</b>}
      </div>
      {summary && (
        <div className="pledgeTotals">
          <div>
            <small>{tr('Активные обещания')}</small>
            <b>{formatKzt(summary.activeKzt)}</b>
          </div>
          <div>
            <small>{tr('Ожидают расчёта')}</small>
            <b>{formatKzt(summary.outstandingKzt)}</b>
          </div>
          <div>
            <small>{tr('Подтверждено по чекам')}</small>
            <b>{formatKzt(summary.settledKzt)}</b>
          </div>
        </div>
      )}
      {pending.map((p) => (
        <button
          type="button"
          key={p.goalId}
          className="row lined"
          onClick={() => open('detail', p.goalId)}
        >
          <span className="grow">{tr(statuses[p.status])}</span>
          <b>{formatKzt(p.amountKzt)}</b>
        </button>
      ))}
      {reviews.map((p) => (
        <PledgeDetailCard key={p.goalId + ':' + p.version} pledge={p} run={run} compact />
      ))}
    </section>
  )
}
