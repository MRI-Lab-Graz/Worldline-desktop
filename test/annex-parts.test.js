// The real git-annex tests are dealt out test by test to parallel CI jobs: one file alone holds nearly an hour of
// them, so dealing out whole files is not enough.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { dealt } from './helpers-annex-part.js'

const names = Array.from({ length: 23 }, (_, i) => `case ${i}`)
function registered(part, file = 'a.test.js') {
  const seen = []
  const base = (name) => seen.push(name)
  const run = dealt(base, part, file)
  for (const name of names) run(name, () => {})
  return seen
}

test('without a part every test is registered, as on a developer machine', () => {
  assert.deepEqual(registered(undefined), names)
  assert.deepEqual(registered(''), names)
})

test('together the parts register every test exactly once, evenly', () => {
  for (const file of ['a.test.js', 'b.test.js']) {
    const parts = [1, 2, 3, 4].map((i) => registered(`${i}/4`, file))
    assert.deepEqual(parts.flat().sort(), [...names].sort())
    assert.ok(Math.max(...parts.map((p) => p.length)) - Math.min(...parts.map((p) => p.length)) <= 1)
  }
})

test('files with a single test do not all land in the same part', () => {
  const homes = new Set(['a', 'b', 'c', 'd'].map((file) => {
    return [1, 2, 3, 4].find((i) => {
      let ran = false
      dealt(() => { ran = true }, `${i}/4`, `${file}.test.js`)('only', () => {})
      return ran
    })
  }))
  assert.equal(homes.size, 4)
})

// A typo must stop the run, never quietly run nothing.
test('a part that makes no sense is refused', () => {
  for (const part of ['0/4', '5/4', '1/0', '4', 'annex-1/4', '1/4 ', '-1/4']) {
    assert.throws(() => dealt(() => {}, part, 'a.test.js'), /ANNEX_PART/, part)
  }
})

test('every real git-annex test file takes part', () => {
  const here = new URL('./', import.meta.url)
  const files = readdirSync(here).filter((name) => name.endsWith('-real-annex.test.js'))
  assert.ok(files.length >= 12)
  for (const name of files) {
    const source = readFileSync(new URL(name, here), 'utf8')
    assert.match(source, /^import test from '\.\/helpers-annex-part\.js'\r?$/m, name)
    assert.doesNotMatch(source, /from 'node:test'/, name)
  }
})
