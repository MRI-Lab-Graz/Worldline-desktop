// The Sync card tells people which branch is sent. Pinned by reading the sources, like trust-wiring.test.js.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL(`../src/gui/renderer/${f}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('index.html has the note under the remote line, and app.js fills it with describeSyncScope', () => {
  assert.match(read('index.html'), /id="sync-remote-line"[^>]*><\/p>\s*<p id="sync-scope-note" class="hint"/)
  const app = read('app.js')
  assert.match(app, /syncScopeNote\.textContent = describeSyncScope\(/)
  assert.match(app, /describeSyncScope\(\{[^}]*localBranches: state\.localBranches/)
})

test('the note is refreshed when the branch list changes', () => {
  assert.match(read('app.js'), /state\.localBranches = branchNames\n(?:.*\n)*?\s*renderSyncScopeNote\(\)/)
})

test('a failed branch list clears the note, so another project text never stays', () => {
  const app = read('app.js')
  const at = app.indexOf("const fallbackOption")
  const before = app.slice(app.lastIndexOf('} catch (error) {', at), at)
  assert.match(before, /state\.currentBranch = null[\s\S]*state\.localBranches = \[\][\s\S]*renderSyncScopeNote\(\)/)
})

test('the note is refreshed when the study kind changes', () => {
  const app = read('app.js')
  const fn = app.slice(app.indexOf('function renderKindBadges()'))
  assert.match(fn.slice(0, fn.indexOf('\n}\n')), /renderSyncScopeNote\(\)/)
})
