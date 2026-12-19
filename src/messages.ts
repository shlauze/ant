import { en } from './messages-en.ts'
import { kz } from './messages-kz.ts'

export const messages: Record<string, [string, string]> = Object.fromEntries(
  Object.keys(en).map((key) => [key, [en[key], kz[key] ?? en[key]]]),
)
