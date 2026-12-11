import test from 'node:test'
import assert from 'node:assert/strict'
import { summarizeFsck, integrityHeadline } from '../src/gui/renderer/integrity.js'

const ok = (file) => JSON.stringify({ command: 'fsck', 'error-messages': [], file, success: true })
const bad = (file) => JSON.stringify({ command: 'fsck', 'error-messages': [], file, success: false })

test('summarizeFsck counts checked files and lists damaged ones', () => {
  const stdout = [ok('a.nii'), bad('sub-01/b.nii'), ok('c.tsv'), ''].join('\n')
  assert.deepEqual(summarizeFsck(stdout), { checked: 3, damaged: ['sub-01/b.nii'] })
})

test('summarizeFsck ignores non-JSON noise and empty output', () => {
  assert.deepEqual(summarizeFsck('warning: something\n' + ok('a') + '\nnot json {'), { checked: 1, damaged: [] })
  assert.deepEqual(summarizeFsck(''), { checked: 0, damaged: [] })
})

test('integrityHeadline never calls nothing-to-check intact', () => {
  const none = integrityHeadline(0)
  assert.doesNotMatch(none, /intact/)
  assert.match(none, /No large files to check/)
  assert.equal(integrityHeadline(1), 'The 1 large file on this computer is intact.')
  assert.equal(integrityHeadline(12), 'All 12 large files on this computer are intact.')
})
