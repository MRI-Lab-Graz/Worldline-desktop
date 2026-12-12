import test from 'node:test'
import assert from 'node:assert/strict'
import { vagueMessageNudge } from '../src/gui/renderer/message-suggestion.js'
import { changeSignature, describeSaveValidity } from '../src/gui/renderer/project-card.js'
import { computeSaveGating } from '../src/gui/renderer/save-gating.js'

// --- message nudge: never forbids, only encourages ---

test('a vague message gets a nudge that names what it should say; empty and good messages get none', () => {
  for (const vague of ['update', 'Update', 'updates.', 'changes', 'fix', 'wip', 'test', 'stuff', 'asdf', 'ok', 'x', ' update ']) {
    assert.match(vagueMessageNudge(vague), /what you did/i, vague)
  }
  for (const fine of ['', '   ', 'Fixed sidecar names in sub-01', 'Added resting-state run for sub-03', 'update sub-03']) {
    assert.equal(vagueMessageNudge(fine), '', JSON.stringify(fine))
  }
  assert.doesNotMatch(vagueMessageNudge('update'), /<|>/)
})

// --- change signature: what the files looked like when the check ran ---

test('changeSignature is the same for the same changes in any order, and differs when they differ', () => {
  const a = [{ path: 'a.tsv', status: 'modified' }, { path: 'b.tsv', status: 'untracked' }]
  assert.equal(changeSignature(a), changeSignature([...a].reverse()))
  assert.notEqual(changeSignature(a), changeSignature([a[0]]))
  assert.notEqual(changeSignature(a), changeSignature([{ ...a[0], status: 'deleted' }, a[1]]))
  assert.equal(changeSignature(undefined), '')
  assert.equal(changeSignature([]), '')
})

// --- Save-area validity box ---

const prism = (c) => ({ kind: 'prism', ...c })
const bids = (c) => ({ kind: 'bids', ...c })

test('no check or a plain project: no validity box', () => {
  for (const check of [null, undefined, { kind: null, verdict: 'none' }, {}, 'x']) assert.equal(describeSaveValidity({ check, stale: false }), null)
})

test('fresh results say what they mean in plain words, and "not valid" never holds Save back', () => {
  assert.deepEqual(describeSaveValidity({ check: prism({ verdict: 'valid' }), stale: false }), { text: '✓ PRISM and BIDS: no problems found.', tone: 'ok' })
  assert.equal(describeSaveValidity({ check: bids({ verdict: 'valid' }), stale: false }).text, '✓ BIDS: no problems found.')
  const bad = describeSaveValidity({ check: prism({ verdict: 'invalid', errorCount: 2 }), stale: false })
  assert.deepEqual(bad, { text: '✗ Not valid yet (2 problems). You can still save; Send waits until it is fixed.', tone: 'bad' })
  assert.equal(describeSaveValidity({ check: prism({ verdict: 'invalid', errorCount: 1 }), stale: false }).text, '✗ Not valid yet (1 problem). You can still save; Send waits until it is fixed.')
  assert.equal(describeSaveValidity({ check: prism({ verdict: 'invalid', errorCount: 0 }), stale: false }).text, '✗ Not valid yet. You can still save; Send waits until it is fixed.')
  assert.equal('blocksSave' in describeSaveValidity({ check: prism({ verdict: 'checking' }), stale: false }), false)
})

test('after the files changed, the old result is marked old and never holds Save back', () => {
  const valid = describeSaveValidity({ check: prism({ verdict: 'valid' }), stale: true })
  assert.match(valid.text, /files changed since/i)
  assert.match(valid.text, /Check again/)
  assert.equal('blocksSave' in valid, false)
  assert.notEqual(valid.tone, 'ok')
  const bad = describeSaveValidity({ check: prism({ verdict: 'invalid', errorCount: 3 }), stale: true })
  assert.match(bad.text, /3 problems/)
  assert.match(bad.text, /files changed since/i)
  assert.equal('blocksSave' in bad, false)
})

test('a check that could not run says why and never reads as valid', () => {
  const missing = describeSaveValidity({ check: prism({ verdict: 'unchecked', reason: 'validator-missing' }), stale: false })
  assert.match(missing.text, /Setup/)
  assert.equal('blocksSave' in missing, false)
  assert.doesNotMatch(missing.text, /✓/)
  assert.match(describeSaveValidity({ check: prism({ verdict: 'unchecked', reason: 'failed' }), stale: false }).text, /Check again/)
  assert.equal(describeSaveValidity({ check: prism({ verdict: 'VALID' }), stale: false }), null)
  assert.match(describeSaveValidity({ check: prism({ verdict: 'invalid', errorCount: '<b>9</b>' }), stale: false }).text, /^✗ Not valid/)
})

// --- gating: "not valid" never holds Save back ---

test('computeSaveGating: Save has no validity switch at all; invalid data is saved and only Send waits', () => {
  const base = { hasMessage: true, hasSelection: true, hasConflicts: false, hasChanges: true, prismMode: 'gated' }
  assert.equal(computeSaveGating({ ...base, validityBlocked: true }).disabled, false) // an old caller cannot turn Save off
  assert.doesNotMatch(computeSaveGating({ ...base, validityBlocked: true }).guidance.text, /Fix the problems/)
  assert.match(computeSaveGating({ ...base, hasConflicts: true }).guidance.text, /Conflicts/)
})
