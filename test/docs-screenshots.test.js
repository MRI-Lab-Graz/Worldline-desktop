import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The script reads no settings of this computer, so git would call the first branch "master" while it switches to "main".
test('the screenshot script names the first branch "main" in its own git settings', () => {
  const script = readFileSync(new URL('../scripts/docs-screenshots.mjs', import.meta.url), 'utf8')
  assert.match(script, /writeFile\(gitconfig, '[^']*\[init\]\\n\\tdefaultBranch = main\\n/)
})
