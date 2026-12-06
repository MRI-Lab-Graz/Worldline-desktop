// `npm run test:fast` and `npm run test:annex`: the real git-annex tests take hours on Windows (every commit on an
// adjusted branch is slow), so a developer can run everything else, or one slice of the slow ones.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { pick } from '../scripts/run-tests.mjs'

const names = ['a.test.js', 'b-real-annex.test.js', 'helpers-annex-part.js', 'c.test.js', 'notes.md']

test('fast is every test file except the real git-annex ones', () => {
  assert.deepEqual(pick(names, 'fast'), ['a.test.js', 'c.test.js'])
})

test('annex is only the real git-annex test files', () => {
  assert.deepEqual(pick(names, 'annex'), ['b-real-annex.test.js'])
})

test('a mode that makes no sense is refused, never run as nothing', () => {
  assert.throws(() => pick(names, 'slow'), /fast or annex/)
  assert.throws(() => pick(names), /fast or annex/)
})

test('npm run test:fast and test:annex exist', () => {
  const { scripts } = JSON.parse(readFileSync(new URL('../package.json', import.meta.url), 'utf8'))
  assert.equal(scripts['test:fast'], 'node scripts/run-tests.mjs fast')
  assert.equal(scripts['test:annex'], 'node scripts/run-tests.mjs annex')
})
