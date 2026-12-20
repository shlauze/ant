// Test-only clock: keep the pilot scenario in a midweek preview (before the
// Sunday 18:00 finalization). Mock Date only; real timers and network run normally.
import { mock } from 'node:test'
export const pilotNow = Date.parse('2026-01-07T07:00:00Z')
mock.timers.enable({ apis: ['Date'], now: pilotNow })
