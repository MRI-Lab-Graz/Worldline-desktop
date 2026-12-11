import test from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { readdirSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// `npm test` does not run e2e/, so a merge that declares a helper twice there stayed unnoticed until the window tests.
test('every e2e file parses', () => {
  const dir = new URL('../e2e/', import.meta.url)
  for (const name of readdirSync(dir).filter((n) => n.endsWith('.mjs'))) {
    const result = spawnSync(process.execPath, ['--check', fileURLToPath(new URL(name, dir))], { encoding: 'utf8' })
    assert.equal(result.status, 0, result.stderr)
  }
})
