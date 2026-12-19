import { applyPilotFlagPreset } from './flags.ts'

const result = applyPilotFlagPreset()
console.log(JSON.stringify(result, null, 2))
