// Use the browser installed by Playwright in CI, or a locally available Chrome.
// No production environment or credentials are required by UI tests.
import { mkdirSync } from 'node:fs'

export async function launchBrowser(engine) {
  mkdirSync('qa', { recursive: true })
  if (engine.name() !== 'chromium') return engine.launch({ headless: true })
  const executablePath = process.env.ANT_CHROME_PATH
  const channel = process.env.ANT_CHROME_CHANNEL
  return engine.launch({
    headless: true,
    args: ['--no-sandbox'],
    ...(executablePath ? { executablePath } : channel ? { channel } : {}),
  })
}
