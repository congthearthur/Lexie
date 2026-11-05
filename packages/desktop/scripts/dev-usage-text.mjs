// Dev only. Run once by hand:  node packages/desktop/scripts/dev-usage-text.mjs
// macOS reads a permission prompt's wording from the app that launches the helper. In a dev launch that app is
// Electron's own, which has no Reminders or Calendar text, so macOS refuses the request in silence (no prompt).
// This adds the wording to the dev Electron's Info.plist (idempotent) and re-signs it ad hoc. A packaged app
// carries the same wording in its own Info.plist, so none of this ships. Re-run it after `npm install`.
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

if (process.platform !== 'darwin') process.exit(0)

const WORDING = 'Ultron reads and adds your reminders, calendar events and mail only when you ask.'
const KEYS = [
  'NSRemindersFullAccessUsageDescription',
  'NSRemindersUsageDescription',
  'NSCalendarsFullAccessUsageDescription',
  'NSCalendarsUsageDescription',
  'NSAppleEventsUsageDescription',
]

const electronBinary = createRequire(import.meta.url)('electron')
const app = path.resolve(path.dirname(electronBinary), '..', '..')
const plist = path.join(app, 'Contents', 'Info.plist')
if (!existsSync(plist)) {
  console.error(`[dev] no Electron.app found at ${app}`)
  process.exit(1)
}

const buddy = (command) => execFileSync('/usr/libexec/PlistBuddy', ['-c', command, plist], { stdio: ['ignore', 'pipe', 'ignore'] }).toString()
const missing = KEYS.filter((key) => {
  try {
    buddy(`Print :${key}`)
    return false
  } catch {
    return true
  }
})
if (missing.length === 0) {
  console.log('[dev] the dev Electron already has the permission wording')
  process.exit(0)
}

for (const key of missing) buddy(`Add :${key} string ${WORDING}`)
execFileSync('codesign', ['--force', '--deep', '--sign', '-', app], { stdio: 'ignore' })
console.log(`[dev] added ${missing.length} key(s) to ${app} and re-signed it`)
