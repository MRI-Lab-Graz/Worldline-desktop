import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { computeSaveGating, deletedNestedFolders } from '../src/gui/renderer/save-gating.js'

test('stays enabled without a message, but warns one will be requested', () => {
  const gating = computeSaveGating({ hasMessage: false, hasSelection: false, hasConflicts: false, hasChanges: false })
  assert.equal(gating.disabled, false)
  assert.equal(gating.guidance.text, 'Add a message, or Save will ask you for one.')
  assert.equal(gating.guidance.warning, true)
})

test('missing message no longer blocks saving selected changes', () => {
  const gating = computeSaveGating({ hasMessage: false, hasSelection: true, hasConflicts: false, hasChanges: true })
  assert.equal(gating.disabled, false)
  assert.match(gating.guidance.text, /ask you for one/)
  assert.equal(gating.guidance.warning, true)
})

test('disabled when conflicts are present, even with a message and selection', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: true, hasConflicts: true, hasChanges: true })
  assert.equal(gating.disabled, true)
  assert.match(gating.guidance.text, /Resolve conflicts/)
  assert.equal(gating.guidance.warning, true)
})

test('disabled when there are changes but nothing selected to save', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: false, hasConflicts: false, hasChanges: true })
  assert.equal(gating.disabled, true)
  assert.match(gating.guidance.text, /Select changed files/)
  assert.equal(gating.guidance.warning, true)
})

test('enabled when there are changes and a selection', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: true, hasConflicts: false, hasChanges: true })
  assert.equal(gating.disabled, false)
  assert.match(gating.guidance.text, /Ready to save/)
  assert.equal(gating.guidance.warning, false)
})

test('enabled with a message even when there are no local changes (manual/empty save)', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: false, hasConflicts: false, hasChanges: false })
  assert.equal(gating.disabled, false)
  assert.match(gating.guidance.text, /No local changes detected/)
  assert.equal(gating.guidance.warning, false)
})

test('conflicts take priority over the missing-selection guidance', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: false, hasConflicts: true, hasChanges: true })
  assert.match(gating.guidance.text, /Resolve conflicts/)
})

test('missing git identity shows a warning hint but keeps Save clickable', () => {
  const gating = computeSaveGating({
    hasMessage: true, hasSelection: true, hasConflicts: false, hasChanges: true, hasIdentity: false
  })
  assert.equal(gating.disabled, false)
  assert.equal(gating.guidance.text, 'Set your name and email in Setup before saving.')
  assert.equal(gating.guidance.warning, true)
})

test('hasIdentity defaults to true so existing callers are unchanged', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: true, hasConflicts: false, hasChanges: true })
  assert.equal(gating.guidance.text, 'Ready to save selected changes.')
})

test('PRISM project: selection is not required and the hint says everything is checked and saved together', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: false, hasConflicts: false, hasChanges: true, prismMode: 'gated' })
  assert.equal(gating.disabled, false)
  assert.match(gating.guidance.text, /checked before every save, and everything is saved together/)
  assert.equal(gating.guidance.warning, false)
})

test('the save that adds project.json explains checking starts next time', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: true, hasConflicts: false, hasChanges: true, prismMode: 'conversion' })
  assert.match(gating.guidance.text, /adds project\.json/)
})

test('PRISM mode never hides conflicts', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: true, hasConflicts: true, hasChanges: true, prismMode: 'gated' })
  assert.equal(gating.disabled, true)
  assert.match(gating.guidance.text, /Resolve conflicts/)
})

test('Save is disabled while a merge is open, whatever else is true', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: true, hasConflicts: false, hasChanges: true, mergeInProgress: true })
  assert.equal(gating.disabled, true)
  assert.equal(gating.guidance.text, 'A merge is in progress. Finish or cancel it first.')
  assert.equal(computeSaveGating({ hasMessage: true, hasSelection: true, hasConflicts: false, hasChanges: true }).disabled, false)
})

test('a BIDS project saves everything after a check, with BIDS wording and no selection needed', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: false, hasConflicts: false, hasChanges: true, prismMode: 'bids' })
  assert.equal(gating.disabled, false)
  assert.match(gating.guidance.text, /BIDS project: your data is checked before every save/)
})

test('changes without a selection ask to select changed files (there are no manual paths any more)', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: false, hasConflicts: false, hasChanges: true })
  assert.equal(gating.guidance.text, 'Select changed files before saving.')
})

test('collectChangedPaths includes the files inside nested datasets, at any depth', async () => {
  const { collectChangedPaths } = await import('../src/gui/renderer/save-gating.js')
  const files = [
    { path: 'top.txt' },
    { path: 'sub', isSubmodule: true, nestedFiles: [{ path: 'sub/a.txt' }, { path: 'sub/deeper', nestedFiles: [{ path: 'sub/deeper/b.txt' }] }] },
    { path: 'plain', nestedFiles: undefined }
  ]
  assert.deepEqual([...collectChangedPaths(files)].sort(), ['plain', 'sub', 'sub/a.txt', 'sub/deeper', 'sub/deeper/b.txt', 'top.txt'])
  assert.deepEqual([...collectChangedPaths(undefined)], [])
})

test('unsavedLeftovers lists the selected files that still show as changed after a save', async () => {
  const { unsavedLeftovers } = await import('../src/gui/renderer/save-gating.js')
  assert.deepEqual(unsavedLeftovers(['a.txt', 'my file.csv'], [{ path: 'my file.csv' }, { path: 'other.txt' }]), ['my file.csv'])
  assert.deepEqual(unsavedLeftovers(['a.txt'], [{ path: 'other.txt' }]), [])
  assert.deepEqual(unsavedLeftovers(['a.txt'], undefined), [])
  assert.deepEqual(unsavedLeftovers([], [{ path: 'a.txt' }]), [])
})

test('unsavedLeftovers ignores a nested dataset entry: on Windows git reports it as modified even right after a clean DataLad save', async () => {
  const { unsavedLeftovers } = await import('../src/gui/renderer/save-gating.js')
  const after = [{ path: 'sub', isSubmodule: true }, { path: 'my file.csv' }]
  assert.deepEqual(unsavedLeftovers(['sub', 'my file.csv'], after), ['my file.csv'])
  assert.deepEqual(unsavedLeftovers(['sub'], after), [])
})

test('reconcileSelection auto-selects every change until the user has chosen, and keeps their choice after', async () => {
  const { reconcileSelection } = await import('../src/gui/renderer/save-gating.js')
  const run = (files, selected, explicit, preserve = true) => {
    const out = reconcileSelection({ files: files.map((path) => ({ path })), selected: new Set(selected), explicit, preserve })
    return { selected: [...out.selected].sort(), explicit: out.explicit }
  }
  // A leftover entry was auto-selected, then a real change arrives and the leftover is gone: the new file must be selected.
  assert.deepEqual(run(['README.md'], ['figures/plot.ipynb'], false), { selected: ['README.md'], explicit: false })
  // New files join an untouched selection.
  assert.deepEqual(run(['a', 'b'], ['a'], false), { selected: ['a', 'b'], explicit: false })
  // Once the user ticked or unticked something, their choice stays and vanished paths drop out.
  assert.deepEqual(run(['a', 'b'], ['a', 'gone'], true), { selected: ['a'], explicit: true })
  assert.deepEqual(run(['a', 'b'], [], true), { selected: [], explicit: true }) // "None" is a choice too
  // A fresh load resets everything.
  assert.deepEqual(run(['a'], ['x'], true, false), { selected: ['a'], explicit: false })
  // A ticked file inside a nested dataset survives a refresh.
  const nested = reconcileSelection({ files: [{ path: 'sub', nestedFiles: [{ path: 'sub/a.txt' }] }], selected: new Set(['sub/a.txt']), explicit: true, preserve: true })
  assert.deepEqual([...nested.selected], ['sub/a.txt'])
})

// --- Save is grayed out only when the status is known and really empty ---

const NOTHING = /Nothing to save/

test('disabled with a reason when the status is known and there are no changes', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: false, hasConflicts: false, hasChanges: false, statusKnown: true })
  assert.equal(gating.disabled, true)
  assert.match(gating.guidance.text, NOTHING)
  assert.equal(gating.guidance.warning, false)
})

test('the reason does not depend on a message being typed', () => {
  const gating = computeSaveGating({ hasMessage: false, hasSelection: false, hasConflicts: false, hasChanges: false, statusKnown: true })
  assert.equal(gating.disabled, true)
  assert.match(gating.guidance.text, NOTHING)
})

test('stays enabled when the status is unknown (failed, not loaded): never lock the user out on a guess', () => {
  for (const statusKnown of [false, undefined]) {
    const gating = computeSaveGating({ hasMessage: true, hasSelection: false, hasConflicts: false, hasChanges: false, statusKnown })
    assert.equal(gating.disabled, false)
    assert.doesNotMatch(gating.guidance.text, NOTHING)
  }
})

test('changes make Save usable again, and conflicts and merges keep their own messages', () => {
  assert.equal(computeSaveGating({ hasMessage: true, hasSelection: true, hasConflicts: false, hasChanges: true, statusKnown: true }).disabled, false)
  assert.match(computeSaveGating({ hasMessage: true, hasSelection: false, hasConflicts: true, hasChanges: false, statusKnown: true }).guidance.text, /Resolve conflicts/)
  assert.match(computeSaveGating({ hasMessage: true, hasSelection: false, hasConflicts: false, hasChanges: false, statusKnown: true, mergeInProgress: true }).guidance.text, /merge/i)
})

test('the save that adds project.json saves everything, so it needs no ticked file', () => {
  const gating = computeSaveGating({ hasMessage: true, hasSelection: false, hasConflicts: false, hasChanges: true, prismMode: 'conversion' })
  assert.equal(gating.disabled, false)
})

test('a participant folder that was deleted is named before saving: its history went with it', () => {
  const files = [
    { path: 'sub-01', status: 'deleted', isSubmodule: true },
    { path: 'sub-02', status: 'modified', isSubmodule: true },
    { path: 'notes.txt', status: 'deleted' }
  ]
  assert.deepEqual(deletedNestedFolders(files), ['sub-01'])
  assert.deepEqual(deletedNestedFolders(undefined), [])
})

test('Save asks before it records a deleted participant folder', () => {
  const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8')
  assert.match(app, /deletedNestedFolders\([\s\S]{0,700}?window\.confirm\([\s\S]{0,700}?cannot be brought back/)
})
