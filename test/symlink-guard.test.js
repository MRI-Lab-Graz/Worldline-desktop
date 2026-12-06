// Windows only lets a symlink be made with Developer Mode or as an administrator. A test that needs one must be skipped
// where it cannot be made, not fail for a reason that has nothing to do with the code (and not be skipped where it can).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { symlinksWork, skipUnlessSymlinks } from './helpers-symlink.js'

test('the probe says whether a symlink can be made here, and the skip message follows it', () => {
  assert.equal(typeof symlinksWork, 'boolean')
  assert.equal(skipUnlessSymlinks, symlinksWork ? false : 'symlinks need privileges')
})

// A junction needs no special right on Windows, so a test using only junctions needs no guard.
test('every test that makes a symlink says in its first line when to skip', () => {
  const here = new URL('./', import.meta.url)
  const unguarded = []
  for (const file of readdirSync(here).filter((name) => name.endsWith('.js') && name !== 'symlink-guard.test.js')) {
    const source = readFileSync(new URL(file, here), 'utf8')
    for (const block of source.split(/^(?=test\()/m).slice(1)) {
      const uses = [...block.matchAll(/\bsymlink(?:Sync)?\(([^\n]*)\)/g)].filter((use) => !/'junction'/.test(use[1]))
      if (uses.length && !/skip/.test(block.split('\n')[0])) unguarded.push(`${file}: ${block.split('\n')[0].slice(0, 80)}`)
    }
  }
  assert.deepEqual(unguarded, [])
})
