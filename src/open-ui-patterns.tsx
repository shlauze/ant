import { Check } from 'lucide-react'
import { AntArt } from './ant-art'
import './open-ui-patterns.css'

export const pledgePresets = [1000, 2000, 3000, 5000, 10000] as const

/** Open UI 1551272824: immediate selection; preserve button focus and row position. */
export function PresetPicker({
  values,
  value,
  format,
  label,
  onChange,
}: {
  values: readonly number[]
  value: number
  format: (value: number) => string
  label: string
  onChange: (value: number) => void
}) {
  return (
    <div className="antPresetPicker" role="group" aria-label={label}>
      {values.map((amount) => (
        <button
          key={amount}
          type="button"
          className={'secondary pledgePreset' + (amount === value ? ' selected' : '')}
          aria-pressed={amount === value}
          onClick={() => onChange(amount)}
        >
          {format(amount)}
          <Check size={14} aria-hidden="true" className="antPresetCheck" />
        </button>
      ))}
    </div>
  )
}

/** Open UI 1961521810: stable metric anchor, known progress, no simulated loading. */
export function StreakProgress({
  current,
  target,
  label,
}: {
  current: number
  target: number
  label: string
}) {
  const max = Math.max(1, target)
  const value = Math.min(max, Math.max(0, current))
  return (
    <div className="antStreakProgress">
      <div className="antProgressLabel">
        <span>{label}</span>
        <strong>
          {value} / {max}
        </strong>
      </div>
      <ProgressTrack current={value} target={max} label={label} />
    </div>
  )
}

export function ProgressTrack({ current, target, label }: {
  current: number
  target: number
  label: string
}) {
  const max = Math.max(1, target)
  const value = Math.min(max, Math.max(0, current))
  return (
    <div
      className="antProgressTrack"
      role={target > 0 ? 'progressbar' : undefined}
      aria-hidden={target <= 0 ? true : undefined}
      aria-label={target > 0 ? label : undefined}
      aria-valuemin={target > 0 ? 0 : undefined}
      aria-valuemax={target > 0 ? max : undefined}
      aria-valuenow={target > 0 ? value : undefined}
    >
      <span style={{ width: (value / max) * 100 + '%' }} />
    </div>
  )
}

/** Open UI 1867704791: one achievement anchor, restrained entrance, no borrowed art. */
export function MilestoneVisual({ milestone, daysLabel }: { milestone: number; daysLabel: string }) {
  return (
    <div className="antMilestoneVisual">
      <div className="antMilestoneMedal" aria-hidden="true">
        <img className="antMilestoneMascot" src="/ant-cta.webp" width={120} height={72} alt="" />
        <AntArt name="victory" />
      </div>
      <h3 className="antMilestoneNumber">
        <span>{milestone}</span> {daysLabel}!
      </h3>
    </div>
  )
}
