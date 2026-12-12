// main.js imports Electron, so its wiring is pinned by reading it: Send (push, pushTags) is checked by gateSend
// before the other refusals and before anything runs, except inside an analysis folder.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const main = readFileSync(new URL('../src/gui/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const at = main.indexOf('if (PUSHES.has(payload.commandName)) {\n    // BIDS/PRISM data')
const block = main.slice(at, main.indexOf('const result = await runWithHandle', at))
assert.ok(block.includes('pushRefusal('), 'block must reach pushRefusal')

test('the PUSHES block exists and covers push and pushTags', () => {
  assert.ok(at !== -1)
  assert.match(main, /const PUSHES = new Set\(\['push', 'pushTags'\]\)/)
})

test('gateSend runs first in the block, after the trust look, and not in an analysis folder', () => {
  assert.match(main, /import \{[^}]*gateSend[^}]*\} from '\.\.\/datalad\/prism-gate\.js'/)
  assert.match(main, /import \{[^}]*inAnalysisFolder[^}]*\} from '\.\.\/datalad\/analysis\.js'/)
  assert.ok(block.indexOf('inAnalysisFolder(') !== -1 && block.indexOf('inAnalysisFolder(') < block.indexOf('gateSend('))
  assert.ok(block.indexOf('gateSend(') < block.indexOf('pushRefusal('))
  assert.ok(block.indexOf('recheckTrust()') < block.indexOf('gateSend('))
  assert.match(block, /if \(!gate\.allow\) return gate\.result/)
  assert.match(block, /cache: checkCache\(\)/)
})
