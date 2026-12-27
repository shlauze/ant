import { useState, type FormEvent } from 'react'
import { AntGoals as Flag } from './ant-icons'
import { REACTION_CATALOG, type ContentReportReason, type ReactionTargetType } from '../shared'
import { type Props } from './ui'
import { tr } from './language'

export function ReactionBar({
  targetType,
  targetId,
  canReport = false,
  props,
}: {
  targetType: ReactionTargetType
  targetId: string
  canReport?: boolean
  props: Props
}) {
  const { d, run } = props
  const summary = d.reactions?.[targetType + ':' + targetId]
  const [reporting, setReporting] = useState(false)
  const [reason, setReason] = useState<ContentReportReason>('inappropriate')
  const [comment, setComment] = useState('')
  const [pending, setPending] = useState(false)

  async function toggle(code: string) {
    if (pending) return
    setPending(true)
    try {
      await run({ action: 'react', targetType, targetId, code }, undefined, true)
    } finally {
      setPending(false)
    }
  }

  async function sendReport(e: FormEvent) {
    e.preventDefault()
    if (pending) return
    setPending(true)
    try {
      const ok = await run(
        {
          action: 'contentReport',
          targetType,
          targetId,
          reason,
          ...(comment.trim() ? { comment: comment.trim() } : {}),
        },
        tr('Жалоба отправлена'),
        true,
      )
      if (ok) {
        setReporting(false)
        setComment('')
      }
    } finally {
      setPending(false)
    }
  }

  return (
    <div className="stack">
      <div className="row" style={{ flexWrap: 'wrap', gap: 6, justifyContent: 'flex-start' }}>
        {REACTION_CATALOG.map((r) => {
          const active = summary?.mine === r.code
          const count = summary?.counts?.[r.code] || 0
          return (
            <button
              key={r.code}
              type="button"
              className={active ? 'smallBtn' : 'pill'}
              aria-pressed={active}
              aria-label={tr(r.label)}
              title={tr(r.label)}
              disabled={pending}
              onClick={() => void toggle(r.code)}
            >
              <span>{r.emoji}</span>
              {count > 0 && <span>{count}</span>}
            </button>
          )
        })}
        {canReport && (
          <button
            type="button"
            className="textBtn"
            aria-label={tr('Пожаловаться')}
            title={tr('Пожаловаться')}
            onClick={() => setReporting(!reporting)}
          >
            <Flag size={14} />
          </button>
        )}
      </div>
      {reporting && (
        <form className="panel pad stack" onSubmit={sendReport}>
          <label>
            {tr('Причина жалобы')}
            <select value={reason} onChange={(e) => setReason(e.target.value as ContentReportReason)}>
              <option value="spam">{tr('Спам или реклама')}</option>
              <option value="abuse">{tr('Оскорбления или давление')}</option>
              <option value="inappropriate">{tr('Неуместный контент')}</option>
              <option value="other">{tr('Другое')}</option>
            </select>
          </label>
          <label>
            {tr('Комментарий (необязательно)')}
            <input
              maxLength={400}
              value={comment}
              onChange={(e) => setComment(e.target.value)}
              placeholder={tr('Коротко опишите ситуацию')}
            />
          </label>
          <div className="row">
            <button type="submit" className="secondary danger" disabled={pending}>
              {tr('Отправить жалобу')}
            </button>
            <button type="button" className="textBtn" onClick={() => setReporting(false)}>
              {tr('Отмена')}
            </button>
          </div>
        </form>
      )}
    </div>
  )
}
