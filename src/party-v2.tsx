import { lazy, Suspense, useState, type FormEvent } from 'react'
import { Check, Copy, Send } from 'lucide-react'
import {
  AntArrowUpRight as ArrowUpRight,
  AntBell as BellRing,
  AntAdd as Plus,
  AntParty as Users,
} from './ant-icons'
import {
  categories,
  day,
  hour,
  proofs,
  type GroupCommitmentView,
  type GroupParticipantView,
  type GroupSuccessMode,
  type Proof,
} from '../shared'
import { Avatar, fmt, type Props } from './ui'
import { tr } from './language'

const ReactionBar = lazy(() => import('./reactions').then((m) => ({ default: m.ReactionBar })))

const groupStatusLabels: Record<GroupCommitmentView['status'], string> = {
  draft: 'Ожидает запуска',
  active: 'В работе',
  succeeded: 'Команда справилась',
  failed: 'Не достигнуто',
  cancelled: 'Отменено',
}

const participantStatusLabels: Record<GroupParticipantView['status'], string> = {
  active: 'В работе',
  submitted: 'На проверке',
  completed: 'Выполнено',
  failed: 'Не выполнено',
  left: 'Вышел из пати',
  unmarked: 'Не отмечено',
}

const modeLabels: Record<GroupSuccessMode, string> = {
  individual: 'Индивидуально',
  min_n: 'Минимум N',
  all_or_nothing: 'Все или никто',
}

export function GroupCommitmentList({ props }: { props: Props }) {
  const { d, now, open, run } = props
  const items = d.groupCommitments || []
  const team = d.team
  const [inviteUrl, setInviteUrl] = useState<{ id: string; url: string; deep?: string }>()
  const [copiedId, setCopiedId] = useState('')

  return (
    <div className="stack top">
      <div className="sectionTitle">
        <h2>{tr('Групповые обязательства')}</h2>
        {team && (
          <button type="button" className="smallBtn" onClick={() => open('groupNew')}>
            <Plus size={16} />
            {tr('Создать')}
          </button>
        )}
      </div>
      {!items.length && (
        <div className="subtleBlock">
          <p>{tr('Создайте общее обязательство с одним сроком и понятным критерием для всей пати.')}</p>
        </div>
      )}
      {items.map((gc) => {
        const myPart = gc.participants.find((p) => p.user.id === d.me.id)
        const minReq = team?.minMembers ?? 2
        const modeText =
          gc.successMode === 'min_n' && gc.minRequired
            ? tr('Минимум') + ' ' + gc.minRequired
            : tr(modeLabels[gc.successMode])
        return (
          <article key={gc.id} className="panel pad stack">
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <h3>{gc.title}</h3>
              <span className="pill">
                <Users size={14} />
                {modeText}
              </span>
            </div>
            <p>{gc.criteria}</p>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <small>
                {tr(gc.category)} · {tr(proofs[gc.proofType])} · {fmt(gc.dueAt, gc.zone, now)}
              </small>
              <span className={'status ' + (gc.status === 'succeeded' ? 'confirmed' : gc.status)}>
                {tr(groupStatusLabels[gc.status])}
              </span>
            </div>
            <div className="progress">
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <span>
                  {gc.completedCount} {tr('из')} {gc.remainingCount} {tr('выполнено')}
                </span>
                <b>{gc.remainingRate == null ? '—' : gc.remainingRate + '%'}</b>
              </div>
              {gc.leftCount > 0 && (
                <small>
                  {tr('Исходная группа')}: {gc.completedCount} / {gc.initialCount} (
                  {gc.originalRate == null ? '—' : gc.originalRate + '%'}) · {tr('Вышли')}:{' '}
                  {gc.dropoutRate}%
                </small>
              )}
              <div className="ticks">
                {Array.from({ length: Math.min(gc.remainingCount || 2, 20) }, (_, i) => (
                  <span
                    key={i}
                    className={
                      i <
                      Math.round(
                        (gc.completedCount / (gc.remainingCount || 1)) *
                          Math.min(gc.remainingCount || 2, 20),
                      )
                        ? 'full'
                        : ''
                    }
                  />
                ))}
              </div>
            </div>
            <div className="stack">
              {gc.participants.map((p) => {
                const isSelf = p.user.id === d.me.id
                const canNudge =
                  gc.status === 'active' && !isSelf && p.status === 'active' && !p.nudgedToday
                return (
                  <div key={p.user.id} className="row lined" style={{ flexWrap: 'wrap' }}>
                    <Avatar a={p.user} size={34} />
                    <div className="grow">
                      <b>{p.user.name}</b>
                      <small>{tr(participantStatusLabels[p.status])}</small>
                    </div>
                    {isSelf && p.commitmentId && (
                      <button
                        type="button"
                        className="smallBtn"
                        onClick={() => open('detail', p.commitmentId)}
                      >
                        {tr('Моё обязательство')} <ArrowUpRight size={16} />
                      </button>
                    )}
                    {canNudge && (
                      <button
                        type="button"
                        className="textBtn"
                        onClick={() =>
                          run(
                            { action: 'groupNudge', id: gc.id, user: p.user.id },
                            tr('Напоминание отправлено'),
                            true,
                          )
                        }
                      >
                        <BellRing size={16} />
                        {tr('Напомнить')}
                      </button>
                    )}
                    {gc.status === 'active' && !isSelf && p.status === 'active' && p.nudgedToday && (
                      <small className="muted">{tr('Напоминание отправлено')}</small>
                    )}
                  </div>
                )
              })}
            </div>
            <div className="row" style={{ flexWrap: 'wrap' }}>
              {gc.status === 'draft' && (team?.members.length ?? 0) >= minReq && (
                <button
                  type="button"
                  className="primary"
                  onClick={() =>
                    run(
                      { action: 'groupCommitmentActivate', id: gc.id },
                      tr('Групповое обязательство запущено'),
                      true,
                    )
                  }
                >
                  {tr('Запустить для пати')}
                </button>
              )}
              {gc.status === 'draft' && (team?.members.length ?? 0) < minReq && (
                <small>{tr('Для запуска нужно минимум 2 участника в пати.')}</small>
              )}
              {myPart?.commitmentId && gc.status === 'active' && (
                <button
                  type="button"
                  className="secondary"
                  onClick={() => open('detail', myPart.commitmentId)}
                >
                  {tr('Открыть моё обязательство')}
                </button>
              )}
              {d.features?.ff_invitations_v2 && ['draft', 'active'].includes(gc.status) && (
                <button
                  type="button"
                  className="textBtn"
                  onClick={async () => {
                    const created = await run(
                      { action: 'inviteCreate', kind: 'group_commitment', targetId: gc.id, maxUses: 8 },
                      tr('Ссылка создана'),
                      true,
                    )
                    if (created && typeof created === 'object') {
                      const inv = created as unknown as { webUrl?: string; deepLink?: string }
                      setInviteUrl({
                        id: gc.id,
                        url: (d.installUrl || location.origin) + (inv.webUrl || ''),
                        deep: inv.deepLink,
                      })
                    }
                  }}
                >
                  <Send size={16} />
                  {tr('Пригласить по ссылке')}
                </button>
              )}
            </div>
            {inviteUrl?.id === gc.id && (
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <input readOnly aria-label={tr('Ссылка')} value={inviteUrl.deep || inviteUrl.url} />
                <button
                  type="button"
                  className="secondary"
                  onClick={async () => {
                    await navigator.clipboard?.writeText(inviteUrl.deep || inviteUrl.url).catch(() => {})
                    setCopiedId(gc.id)
                  }}
                >
                  {copiedId === gc.id ? <Check size={16} /> : <Copy size={16} />}
                  {copiedId === gc.id ? tr('Скопировано') : tr('Копировать')}
                </button>
              </div>
            )}
            {d.features?.ff_reactions && !d.me.demo && (
              <Suspense fallback={null}>
                <ReactionBar
                  targetType="group_commitment"
                  targetId={gc.id}
                  canReport={gc.creatorId !== d.me.id}
                  props={props}
                />
              </Suspense>
            )}
          </article>
        )
      })}
    </div>
  )
}

export function GroupCommitmentCreate({ props, close }: { props: Props; close: () => void }) {
  const { d, now, run, go } = props
  const [title, setTitle] = useState('')
  const [criteria, setCriteria] = useState('')
  const [category, setCategory] = useState<string>(categories[0])
  const [proofType, setProofType] = useState<Proof>('text')
  const [daysOffset, setDaysOffset] = useState(3)
  const [successMode, setSuccessMode] = useState<GroupSuccessMode>('individual')
  const [minRequired, setMinRequired] = useState(2)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')
  const memberCount = d.team?.members.length ?? 1
  const minMembers = d.team?.minMembers ?? 2

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    if (!title.trim()) {
      setFormError(tr('Введите название группового обязательства'))
      return
    }
    if (criteria.trim().length < 3) {
      setFormError(tr('Опишите критерий выполнения не короче 3 символов'))
      return
    }
    setFormError('')
    setSubmitting(true)
    try {
      const dueAt = Math.max(now + 2 * hour, now + daysOffset * day)
      const ok = await run(
        {
          action: 'groupCommitmentCreate',
          title: title.trim(),
          criteria: criteria.trim(),
          category,
          proofType,
          dueAt,
          zone: d.me.zone,
          successPolicy: successMode === 'all_or_nothing' ? 'all_or_nothing' : 'flexible',
          successMode,
          ...(successMode === 'min_n' ? { minRequired } : {}),
          activateNow: memberCount >= minMembers,
        },
        memberCount >= minMembers ? tr('Групповое обязательство запущено') : tr('Черновик сохранён'),
      )
      if (ok) {
        close()
        go('party')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label>
        {tr('Название')}
        <input
          required
          maxLength={100}
          value={title}
          onChange={(e) => setTitle(e.target.value)}
          placeholder={tr('Пробежать 5 км')}
        />
      </label>
      <label>
        {tr('Критерий выполнения')}
        <textarea
          required
          minLength={3}
          maxLength={600}
          rows={3}
          value={criteria}
          onChange={(e) => setCriteria(e.target.value)}
          placeholder={tr('Что считается выполненным результатом для каждого участника')}
        />
      </label>
      <div className="choice">
        <label>
          {tr('Категория')}
          <select value={category} onChange={(e) => setCategory(e.target.value)}>
            {categories.map((c) => (
              <option key={c} value={c}>
                {tr(c)}
              </option>
            ))}
          </select>
        </label>
        <label>
          {tr('Формат отчёта')}
          <select value={proofType} onChange={(e) => setProofType(e.target.value as Proof)}>
            {(Object.keys(proofs) as Proof[]).map((p) => (
              <option key={p} value={p}>
                {tr(proofs[p])}
              </option>
            ))}
          </select>
        </label>
      </div>
      <label>
        {tr('Срок')}
        <select value={daysOffset} onChange={(e) => setDaysOffset(Number(e.target.value))}>
          <option value={1}>24 {tr('часа')}</option>
          <option value={3}>3 {tr('дня')}</option>
          <option value={7}>7 {tr('дней')}</option>
          <option value={14}>14 {tr('дней')}</option>
        </select>
      </label>
      <label>
        {tr('Правило результата команды')}
        <select value={successMode} onChange={(e) => setSuccessMode(e.target.value as GroupSuccessMode)}>
          <option value="individual">{tr('Индивидуально (вышедшие не штрафуют команду)')}</option>
          <option value="min_n">{tr('Минимум N участников')}</option>
          <option value="all_or_nothing">{tr('Все или никто (строгий режим)')}</option>
        </select>
      </label>
      {successMode === 'min_n' && (
        <label>
          {tr('Минимум участников')}
          <input
            type="number"
            min={2}
            max={Math.max(2, memberCount)}
            value={minRequired}
            onChange={(e) => setMinRequired(Number(e.target.value))}
          />
        </label>
      )}
      <p className="notice">
        {successMode === 'all_or_nothing'
          ? tr(
              'В строгом режиме выход или невыполнение одного участника до завершения проваливает групповое обязательство.',
            )
          : tr(
              'У каждого участника создаётся личное обязательство. Выполненные результаты сохраняются даже при изменениях в составе пати.',
            )}
      </p>
      {formError && (
        <p className="error" role="alert">
          {formError}
        </p>
      )}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button type="submit" className="primary grow" disabled={submitting}>
          {memberCount >= minMembers
            ? tr('Запустить групповое обязательство')
            : tr('Сохранить черновик')}
          <ArrowUpRight />
        </button>
        <button type="button" className="secondary" disabled={submitting} onClick={close}>
          {tr('Отмена')}
        </button>
      </div>
    </form>
  )
}
