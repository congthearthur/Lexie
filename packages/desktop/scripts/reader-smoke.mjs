// Manual smoke aid: runs the helper and prints sizes only, never screen text.
import { execFileSync } from 'node:child_process'

const out = execFileSync('dist/helper/ultron-reader', ['read', '--ignore-pid', String(process.pid)], {
  encoding: 'utf8',
})
const result = JSON.parse(out)
if (!result.ok) {
  console.log('reader failed:', result.reason)
  process.exit(1)
}
console.log('app:', result.app.name, `(pid ${result.app.pid})`)
console.log('window title length:', result.windowTitle.length)
console.log('source:', result.source, '| text length:', result.text.length, '| truncated:', result.truncated)
console.log('address present:', result.url !== null, '| visible windows:', result.visibleWindows.length)
console.log('windows with a title:', result.visibleWindows.filter((w) => w.title !== '').length)
