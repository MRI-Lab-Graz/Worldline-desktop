// The Sync card tells people which branch is sent. Pinned by reading the sources, like trust-wiring.test.js.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (f) => readFileSync(new URL(`../src/gui/renderer/${f}`, import.meta.url), 'utf8')

test('index.html has the note under the remote line, and app.js fills it with describeSyncScope', () => {
  assert.match(read('index.html'), /id="sync-remote-line"[^>]*><\/p>\s*<p id="sync-scope-note" class="hint"/)
  const app = read('app.js')
  assert.match(app, /syncScopeNote\.textContent = describeSyncScope\(/)
  assert.match(app, /describeSyncScope\(\{[^}]*localBranches: state\.localBranches/)
})

test('the note is refreshed when the branch list changes', () => {
  assert.match(read('app.js'), /state\.localBranches = branchNames\n(?:.*\n)*?\s*renderSyncScopeNote\(\)/)
})
