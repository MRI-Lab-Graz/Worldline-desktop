// npm run test:fast            every test except the real git-annex ones (minutes, also on Windows)
// npm run test:annex [i/n]     only the real git-annex ones (hours on Windows); "2/8" runs the second of eight slices
// Plain `npm test` still runs everything, as CI does. Written in Node, not shell: npm scripts run in cmd.exe on Windows.
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { pathToFileURL } from 'node:url'

export function pick(names, mode) {
  if (mode !== 'fast' && mode !== 'annex') throw new Error('Say which tests: fast or annex')
  return names.filter((name) => name.endsWith('.test.js') && name.includes('real-annex') === (mode === 'annex'))
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [mode, part] = process.argv.slice(2)
  const files = pick(readdirSync('test'), mode).map((name) => `test/${name}`)
  // ANNEX_PART is checked by test/helpers-annex-part.js, which refuses a part that makes no sense.
  const env = part ? { ...process.env, ANNEX_PART: part } : process.env
  process.exit(spawnSync(process.execPath, ['--test', ...files], { stdio: 'inherit', env }).status ?? 1)
}
