import { Suspense, lazy, useState, type FormEvent } from 'react'
import { Award, Check, Copy, Send, Snowflake } from 'lucide-react'
import {
  AntArrowUpRight as ArrowUpRight,
  AntStreak as Flame,
  AntAdd as Plus,
  AntTrophy as Trophy,
} from './ant-icons'
import {
  categories,
  CHALLENGE_DURATIONS,
  CHALLENGE_TEMPLATES,
  type ChallengeDuration,
  type ChallengeKind,
  type ChallengeView,
} from '../shared'
import { Avatar, type Props } from './ui'
import { tr } from './language'

const ReactionBar = lazy(() => import('./reactions').then((m) => ({ default: m.ReactionBar })))

const kindLabels: Record<ChallengeKind, string> = {
  daily_checkin: 'Ежедневный чек-ин',
  cumulative: 'Накопительная цель',
  party_team: 'Командный в пати',
}

const statusLabels: Record<ChallengeView['status'], string> = {
  active: 'В работе',
  completed: 'Завершён',
  expired: 'Завершён по сроку',
}

export function ChallengesSection({ props }: { props: Props }) {
  const { d, open, run } = props
  const list = d.challenges || []
  const [values, setValues] = useState<Record<string, string>>({})
  const [inviteInfo, setInviteInfo] = useState<{ id: string; link: string }>()
  const [copied, setCopied] = useState(false)
  const [busyChallengeId, setBusyChallengeId] = useState<string | null>(null)
  const [justCheckedId, setJustCheckedId] = useState<string | null>(null)

  async function actChallenge(challengeId: string, body: Record<string, unknown>, msg: string) {
    if (busyChallengeId) return
    setBusyChallengeId(challengeId)
    try {
      const res = await run(body, msg, true)
      if (res && body.action === 'challengeCheckin') {
        setJustCheckedId(challengeId)
        setTimeout(() => setJustCheckedId((prev) => (prev === challengeId ? null : prev)), 900)
      }
      return res
    } finally {
      setBusyChallengeId(null)
    }
  }

  return (
    <section className="stack top">
      <div className="sectionTitle">
        <h2>{tr('Челленджи')}</h2>
        <button type="button" className="smallBtn" onClick={() => open('challengeNew')}>
          <Plus size={16} />
          {tr('Новый челлендж')}
        </button>
      </div>
      {!list.length && (
        <div className="subtleBlock">
          <p>{tr('Выберите готовый челлендж на 7–30 дней или создайте свой для соло или пати.')}</p>
        </div>
      )}
      {list.map((c) => {
        const cumulative = c.kind === 'cumulative' || (c.kind === 'party_team' && !!c.targetValue)
        const val = values[c.id] ?? '1'
        const canFreeze =
          c.status === 'active' && c.joined && c.myFreezesUsed < c.maxFreezes && !c.frozenToday
        return (
          <article
            key={c.id}
            className={'panel pad stack' + (justCheckedId === c.id ? ' checkBurst' : '')}
          >
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <h3>{c.title}</h3>
              <span className="pill">
                <Trophy size={14} />
                {c.durationDays} {tr('дней')} · {tr(kindLabels[c.kind])}
              </span>
            </div>
            {c.description && <p>{c.description}</p>}
            <div className="row" style={{ flexWrap: 'wrap' }}>
              <small>
                {tr(c.category)} · {c.startDayKey} — {c.endDayKey}
              </small>
              <span className={'status ' + (c.status === 'completed' ? 'confirmed' : c.status)}>
                {tr(statusLabels[c.status])}
              </span>
            </div>

            <div className="progress">
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <span>
                  {cumulative && c.targetValue
                    ? `${c.kind === 'party_team' ? (c.teamTotalValue ?? c.myTotalValue) : c.myTotalValue} / ${c.targetValue} ${tr(c.unit || '')}`
                    : `${c.myCompletedDays} / ${c.durationDays} ${tr('дней')}`}
                </span>
                <b>
                  {c.kind === 'party_team' && c.teamProgressPct != null
                    ? c.teamProgressPct
                    : c.myProgressPct}
                  %
                </b>
              </div>
              <div className="ticks">
                {Array.from({ length: Math.min(c.durationDays, 30) }, (_, i) => {
                  const pct =
                    c.kind === 'party_team' && c.teamProgressPct != null
                      ? c.teamProgressPct
                      : c.myProgressPct
                  const filled = i < Math.round((pct / 100) * Math.min(c.durationDays, 30))
                  return <span key={i} className={filled ? 'full' : ''} />
                })}
              </div>
            </div>

            <div className="row" style={{ flexWrap: 'wrap' }}>
              <span className="pill">
                <Flame size={14} />
                {tr('Серия')}: {c.myStreak}
              </span>
              <span className="pill">
                <Snowflake size={14} />
                {tr('Заморозки')}: {c.myFreezesUsed} / {c.maxFreezes}
              </span>
            </div>

            {c.status === 'active' && !c.joined && (
              <button
                type="button"
                className="primary"
                disabled={busyChallengeId === c.id}
                onClick={() =>
                  void actChallenge(
                    c.id,
                    { action: 'challengeJoin', id: c.id },
                    tr('Вы вступили в челлендж'),
                  )
                }
              >
                {tr('Присоединиться')}
              </button>
            )}

            {c.status === 'active' && c.joined && (
              <div className="row" style={{ flexWrap: 'wrap' }}>
                {cumulative && (
                  <input
                    type="number"
                    min="0.1"
                    step="any"
                    aria-label={tr('Добавить прогресс')}
                    style={{ width: 96 }}
                    value={val}
                    onChange={(e) => setValues({ ...values, [c.id]: e.target.value })}
                  />
                )}
                <button
                  type="button"
                  className="primary"
                  disabled={
                    busyChallengeId === c.id || (!cumulative && (c.checkedInToday || c.frozenToday))
                  }
                  onClick={() =>
                    void actChallenge(
                      c.id,
                      {
                        action: 'challengeCheckin',
                        id: c.id,
                        ...(cumulative ? { value: Math.max(0.1, Number(val) || 1) } : {}),
                      },
                      tr('Чек-ин отмечен'),
                    )
                  }
                >
                  <Check size={16} />
                  {!cumulative && c.checkedInToday ? tr('Отмечено сегодня') : tr('Отметить день')}
                </button>
                {canFreeze && (
                  <button
                    type="button"
                    className="secondary"
                    disabled={busyChallengeId === c.id}
                    onClick={() =>
                      void actChallenge(
                        c.id,
                        { action: 'challengeFreeze', id: c.id },
                        tr('Заморозка применена'),
                      )
                    }
                  >
                    <Snowflake size={16} />
                    {tr('Заморозить день')}
                  </button>
                )}
                {d.features?.ff_invitations_v2 && (
                  <button
                    type="button"
                    className="textBtn"
                    disabled={busyChallengeId === c.id}
                    onClick={async () => {
                      const created = await actChallenge(
                        c.id,
                        { action: 'inviteCreate', kind: 'challenge', targetId: c.id, maxUses: 8 },
                        tr('Ссылка создана'),
                      )
                      if (created && typeof created === 'object') {
                        const inv = created as { deepLink?: string; webUrl?: string }
                        setInviteInfo({
                          id: c.id,
                          link: inv.deepLink || (d.installUrl || location.origin) + (inv.webUrl || ''),
                        })
                        setCopied(false)
                      }
                    }}
                  >
                    <Send size={16} />
                    {tr('Пригласить')}
                  </button>
                )}
              </div>
            )}

            {inviteInfo?.id === c.id && (
              <div className="row" style={{ flexWrap: 'wrap' }}>
                <input readOnly aria-label={tr('Ссылка')} value={inviteInfo.link} />
                <button
                  type="button"
                  className="secondary"
                  onClick={async () => {
                    await navigator.clipboard?.writeText(inviteInfo.link).catch(() => {})
                    setCopied(true)
                  }}
                >
                  {copied ? <Check size={16} /> : <Copy size={16} />}
                  {copied ? tr('Скопировано') : tr('Копировать')}
                </button>
              </div>
            )}

            {c.leaderboard.length > 0 && (
              <details>
                <summary>
                  <Award size={15} /> {tr('Лидерборд')} ({c.leaderboard.length})
                </summary>
                <div className="stack">
                  {c.leaderboard.map((row, idx) => (
                    <div key={row.user.id} className="row lined" style={{ flexWrap: 'wrap' }}>
                      <span>#{idx + 1}</span>
                      <Avatar a={row.user} size={30} />
                      <div className="grow">
                        <b>{row.user.name}</b>
                        {row.hiddenFromOthers && <small>{tr('Скрыто от других в рейтинге')}</small>}
                      </div>
                      <b>
                        {cumulative && c.targetValue
                          ? `${row.totalValue} ${tr(c.unit || '')}`
                          : `${row.completedDays} ${tr('дней')}`}{' '}
                        · {row.progressPct}%
                      </b>
                    </div>
                  ))}
                </div>
              </details>
            )}

            {d.features?.ff_reactions && !d.me.demo && (
              <Suspense fallback={null}>
                <ReactionBar
                  targetType="challenge"
                  targetId={c.id}
                  canReport={c.creatorId !== d.me.id}
                  props={props}
                />
              </Suspense>
            )}
          </article>
        )
      })}
    </section>
  )
}

export function ChallengeCreate({ props, close, team=false }: { props: Props; close: () => void; team?:boolean }) {
  const { d, run, go } = props
  const [templateKey, setTemplateKey] = useState<string>('')
  const [title, setTitle] = useState('')
  const [description, setDescription] = useState('')
  const [category, setCategory] = useState<string>(categories[0])
  const [kind, setKind] = useState<ChallengeKind>(team?'party_team':'daily_checkin')
  const custom=kind==='party_team'&&d.access?.plan==='party'&&d.team?.owner===d.me.id
  const [durationDays, setDurationDays] = useState<ChallengeDuration>(7)
  const [targetValue, setTargetValue] = useState(50)
  const [unit, setUnit] = useState('км')
  const [maxFreezes, setMaxFreezes] = useState(1)
  const [submitting, setSubmitting] = useState(false)
  const [formError, setFormError] = useState('')

  const applyTemplate = (key: string) => {
    setTemplateKey(key)
    const tpl = CHALLENGE_TEMPLATES.find((x) => x.key === key)
    if (!tpl) return
    setTitle(tr(tpl.title))
    setDescription(tr(tpl.description))
    setCategory(tpl.category)
    setKind(tpl.kind === 'party_team' && !d.team ? 'cumulative' : tpl.kind)
    setDurationDays(tpl.durationDays)
    if (tpl.targetValue) setTargetValue(tpl.targetValue)
    if (tpl.unit) setUnit(tpl.unit)
    setMaxFreezes(tpl.maxFreezes)
  }

  async function submit(e: FormEvent) {
    e.preventDefault()
    if (submitting) return
    if (!title.trim()) {
      setFormError(tr('Введите название челленджа'))
      return
    }
    if (
      (kind === 'cumulative' || kind === 'party_team') &&
      (!Number.isFinite(targetValue) || targetValue < 1)
    ) {
      setFormError(tr('Укажите положительную цель'))
      return
    }
    setFormError('')
    setSubmitting(true)
    try {
      const ok = await run(
        {
          action: 'challengeCreate',
          ...(templateKey ? { templateKey } : {}),
          title: title.trim(),
          description: description.trim(),
          category,
          kind,
          durationDays,
          ...(kind === 'cumulative' || (kind === 'party_team' && targetValue > 0)
            ? { targetValue, unit: unit.trim() || undefined }
            : {}),
          maxFreezes,
          zone: d.me.zone,
        },
        tr('Челлендж создан'),
      )
      if (ok) {
        close()
        go('goals')
      }
    } finally {
      setSubmitting(false)
    }
  }

  return (
    <form className="stack" onSubmit={submit}>
      <label>
        {tr('Готовый шаблон')}
        <select value={templateKey} onChange={(e) => applyTemplate(e.target.value)}>
          <option value="">{tr('Свой вариант')}</option>
          {CHALLENGE_TEMPLATES.map((t) => (
            <option key={t.key} value={t.key}>
              {tr(t.title)} ({t.durationDays} {tr('дней')})
            </option>
          ))}
        </select>
      </label>
      <label>
        {tr('Название')}
        <input required maxLength={100} value={title} onChange={(e) => setTitle(e.target.value)} />
      </label>
      <label>
        {tr('Описание')}
        <textarea
          maxLength={400}
          rows={2}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
        />
      </label>
      <div className="choice">
        <label>
          {tr('Длительность')}
          {custom?<input type="number" min={2} max={90} step={1} required value={durationDays||''} onChange={e=>setDurationDays(Number(e.target.value))}/> : <select
            value={durationDays}
            onChange={(e) => setDurationDays(Number(e.target.value) as ChallengeDuration)}
          >
            {CHALLENGE_DURATIONS.map((n) => (
              <option key={n} value={n}>
                {n} {tr('дней')}
              </option>
            ))}
          </select>}
        </label>
        <label>
          {tr('Тип челленджа')}
          <select value={kind} onChange={(e) => {setKind(e.target.value as ChallengeKind);if(!(CHALLENGE_DURATIONS as readonly number[]).includes(durationDays))setDurationDays(7)}}>
            <option value="daily_checkin">{tr('Ежедневный чек-ин')}</option>
            <option value="cumulative">{tr('Накопительная цель')}</option>
            {d.team && <option value="party_team">{tr('Командный в пати')}</option>}
          </select>
        </label>
      </div>
      {(kind === 'cumulative' || kind === 'party_team') && (
        <div className="choice">
          <label>
            {tr('Целевое значение')}
            <input
              type="number"
              min={1}
              max={100000}
              value={targetValue}
              onChange={(e) => setTargetValue(Number(e.target.value))}
            />
          </label>
          <label>
            {tr('Единица')}
            <input maxLength={20} value={unit} onChange={(e) => setUnit(e.target.value)} />
          </label>
        </div>
      )}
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
          {tr('Заморозки в челлендже')}
          <input
            type="number"
            min={0}
            max={3}
            value={maxFreezes}
            onChange={(e) => setMaxFreezes(Number(e.target.value))}
          />
        </label>
      </div>
      {formError && (
        <p className="error" role="alert">
          {formError}
        </p>
      )}
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <button type="submit" className="primary grow" disabled={submitting}>
          {tr('Начать челлендж')}
          <ArrowUpRight />
        </button>
        <button type="button" className="secondary" disabled={submitting} onClick={close}>
          {tr('Отмена')}
        </button>
      </div>
    </form>
  )
}
