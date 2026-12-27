import { useEffect, useState } from 'react'
import { Award, Check, Copy, Download, Sparkles, TrendingUp } from 'lucide-react'
import { AntStreak as Flame, AntParty as Users } from './ant-icons'
import type { WeeklyFailureReason, WeeklyReportView } from '../shared'
import { type Props } from './ui'
import { tr } from './language'

const failureLabels: Record<WeeklyFailureReason, string> = {
  missed_deadline: 'Не хватило времени к сроку',
  rejected: 'Отчёт потребовал доработки',
  violation: 'Нарушение правил проверки',
  other: 'Прочие причины',
}

function shareSummaryText(r: WeeklyReportView): string {
  const rate = r.stats.completionRate === null ? '—' : r.stats.completionRate + '%'
  return [
    `${tr('ANT · Итоги недели')} (${r.weekKey})`,
    `${tr('Выполнено')}: ${r.stats.completed}/${r.stats.completed + r.stats.failed} (${rate})`,
    `${tr('Серия')}: ${r.stats.streak.current} (${tr('Лучшая')}: ${r.stats.streak.best})`,
    r.recommendations[0] ? tr(r.recommendations[0]) : '',
  ]
    .filter(Boolean)
    .join('\n')
}

function downloadSharePng(r: WeeklyReportView) {
  const canvas = document.createElement('canvas')
  canvas.width = 720
  canvas.height = 900
  const ctx = canvas.getContext('2d')
  if (!ctx) return

  ctx.fillStyle = '#0a0a0a'
  ctx.fillRect(0, 0, canvas.width, canvas.height)

  ctx.strokeStyle = '#b9ff00'
  ctx.lineWidth = 4
  ctx.strokeRect(24, 24, canvas.width - 48, canvas.height - 48)

  ctx.fillStyle = '#b9ff00'
  ctx.font = '700 42px Manrope, Inter, sans-serif'
  ctx.fillText('ANT.', 60, 100)

  ctx.fillStyle = '#ffffff'
  ctx.font = '600 28px Inter, sans-serif'
  ctx.fillText(tr('Итоги недели') + ' · ' + r.weekKey, 60, 155)

  const rateText = r.stats.completionRate === null ? '—' : r.stats.completionRate + '%'
  ctx.fillStyle = '#b9ff00'
  ctx.font = '700 108px Manrope, Inter, sans-serif'
  ctx.fillText(rateText, 60, 295)

  ctx.fillStyle = '#d4d4d4'
  ctx.font = '500 26px Inter, sans-serif'
  ctx.fillText(
    `${tr('Создано')}: ${r.stats.created}   ·   ${tr('Выполнено')}: ${r.stats.completed}   ·   ${tr('Провалено')}: ${r.stats.failed}`,
    60,
    365,
  )

  const deltaStr =
    r.stats.deltaPct === null ? '—' : (r.stats.deltaPct > 0 ? '+' : '') + r.stats.deltaPct + '%'
  ctx.fillText(`${tr('К прошлой неделе')}: ${deltaStr}`, 60, 420)
  ctx.fillText(
    `${tr('Серия дней')}: ${r.stats.streak.current} (${tr('Лучшая')}: ${r.stats.streak.best})`,
    60,
    475,
  )
  ctx.fillText(
    `${tr('Вклад в пати')}: ${r.stats.partyContribution.groupCompleted + r.stats.partyContribution.challengeCheckins}`,
    60,
    530,
  )

  if (r.stats.bestDay) {
    ctx.fillStyle = '#ffffff'
    ctx.fillText(`${tr('Лучший день')}: ${r.stats.bestDay.weekday}`, 60, 595)
  }

  ctx.fillStyle = '#9ca3af'
  ctx.font = '400 22px Inter, sans-serif'
  const rec = tr(r.recommendations[0] || '')
  const words = rec.split(' ')
  let line = ''
  let y = 675
  for (const w of words) {
    const testLine = line ? line + ' ' + w : w
    if (ctx.measureText(testLine).width > canvas.width - 120) {
      ctx.fillText(line, 60, y)
      line = w
      y += 34
      if (y > 820) break
    } else {
      line = testLine
    }
  }
  if (line && y <= 820) ctx.fillText(line, 60, y)

  canvas.toBlob((blob) => {
    if (!blob) return
    const url = URL.createObjectURL(blob)
    const a = document.createElement('a')
    a.href = url
    a.download = `ant-weekly-${r.weekKey}.png`
    a.click()
    setTimeout(() => URL.revokeObjectURL(url), 1000)
  }, 'image/png')
}

export function WeeklyReportSection({ props }: { props: Props }) {
  const { d, open } = props
  const r = d.weeklyReport
  if (!r) return null
  const rate = r.stats.completionRate === null ? '—' : r.stats.completionRate + '%'
  const delta =
    r.stats.deltaPct === null ? '—' : (r.stats.deltaPct > 0 ? '+' : '') + r.stats.deltaPct + '%'

  return (
    <section className="panel pad stack">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <h2>{tr('Итоги недели')}</h2>
        <span className="pill">
          <TrendingUp size={14} />
          {rate} · {delta}
        </span>
      </div>
      <p>
        {tr('Неделя')} {r.weekKey}: {tr('Создано')} {r.stats.created}, {tr('Выполнено')}{' '}
        {r.stats.completed}, {tr('Серия')} {r.stats.streak.current}.
      </p>
      <button type="button" className="secondary" onClick={() => open('weeklyReport')}>
        {tr('Открыть итоги недели')}
      </button>
    </section>
  )
}

export function WeeklyReportModal({ props }: { props: Props }) {
  const { d, run } = props
  const r = d.weeklyReport
  const [copied, setCopied] = useState(false)

  useEffect(() => {
    if (r && !r.isPreview && !r.openedAt) {
      void run({ action: 'weeklyReportOpen', weekKey: r.weekKey }, '', true)
    }
  }, [r?.weekKey, r?.isPreview, r?.openedAt])

  if (!r) return <p>{tr('Недельный отчёт пока формируется.')}</p>

  const rate = r.stats.completionRate === null ? '—' : r.stats.completionRate + '%'
  const delta =
    r.stats.deltaPct === null ? '—' : (r.stats.deltaPct > 0 ? '+' : '') + r.stats.deltaPct + '%'

  return (
    <div className="stack">
      <div className="row" style={{ flexWrap: 'wrap' }}>
        <span className="pill">
          <Award size={14} />
          {r.weekKey}
        </span>
        <span className="pill">
          <Flame size={14} />
          {tr('Серия')}: {r.stats.streak.current}
        </span>
      </div>

      {r.isPreview && (
        <small>
          {tr('Предварительный срез текущей недели — итоговый отчёт придёт в воскресенье вечером.')}
        </small>
      )}

      <div className="panel pad stack">
        <div className="row">
          <span>{tr('Создано')}</span>
          <b>{r.stats.created}</b>
        </div>
        <div className="row">
          <span>{tr('Выполнено')}</span>
          <b>{r.stats.completed}</b>
        </div>
        <div className="row">
          <span>{tr('Провалено')}</span>
          <b>{r.stats.failed}</b>
        </div>
        <div className="row">
          <span>{tr('Процент выполнения')}</span>
          <b>{rate}</b>
        </div>
        <div className="row">
          <span>{tr('К прошлой неделе')}</span>
          <b>{delta}</b>
        </div>
        <div className="row">
          <span>{tr('Лучший день')}</span>
          <b>{r.stats.bestDay ? `${r.stats.bestDay.weekday} (${r.stats.bestDay.count})` : '—'}</b>
        </div>
        <div className="row">
          <span>{tr('Частая причина провала')}</span>
          <b>{r.stats.topFailureReason ? tr(failureLabels[r.stats.topFailureReason]) : '—'}</b>
        </div>
        <div className="row">
          <span>
            <Users size={14} /> {tr('Вклад в пати')}
          </span>
          <b>
            {r.stats.partyContribution.groupCompleted} {tr('групп.')} ·{' '}
            {r.stats.partyContribution.challengeCheckins} {tr('чек-ин.')} ·{' '}
            {r.stats.partyContribution.reactionsGiven} {tr('реакц.')}
          </b>
        </div>
      </div>

      <div className="panel pad stack">
        <b>
          <Sparkles size={15} /> {tr('Рекомендации на неделю')}
        </b>
        {r.insufficientData && (
          <small>{tr('Данных за неделю немного, поэтому выводы осторожные без домыслов.')}</small>
        )}
        {r.recommendations.map((tip, i) => (
          <p key={i}>{tr(tip)}</p>
        ))}
      </div>

      <div className="panel pad stack" style={{ borderColor: 'var(--accent)' }}>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <b>ANT · {r.weekKey}</b>
          <span className="pill">{rate}</span>
        </div>
        <small>
          {tr('Выполнено')}: {r.stats.completed} · {tr('Серия')}: {r.stats.streak.current} ·{' '}
          {tr('Лучшая')}: {r.stats.streak.best}
        </small>
        <div className="row" style={{ flexWrap: 'wrap' }}>
          <button
            type="button"
            className="secondary"
            onClick={async () => {
              await navigator.clipboard?.writeText(shareSummaryText(r)).catch(() => {})
              setCopied(true)
            }}
          >
            {copied ? <Check size={16} /> : <Copy size={16} />}
            {copied ? tr('Скопировано') : tr('Скопировать итог')}
          </button>
          <button type="button" className="primary" onClick={() => downloadSharePng(r)}>
            <Download size={16} />
            {tr('Скачать PNG')}
          </button>
        </div>
      </div>
    </div>
  )
}
