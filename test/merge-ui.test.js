import test from 'node:test'
import assert from 'node:assert/strict'
import { friendlyIpcError, mergeBannerModel, mergeBlockReason, mergeCandidates, mergeSelection } from '../src/gui/renderer/merge-ui.js'

const clean = { stagedCount: 0, unstagedCount: 0, untrackedCount: 2, mergeInProgress: false, files: [] }

test('the picker offers every local branch except the current one', () => {
  assert.deepEqual(mergeCandidates(['feature', 'main', 'x'], 'main'), ['feature', 'x'])
  assert.deepEqual(mergeCandidates([], null), [])
})

test('on an adjusted branch (Windows), the branch underneath is that same work and is not offered either', () => {
  assert.deepEqual(mergeCandidates(['adjusted/main(unlocked)', 'feature', 'main'], 'adjusted/main(unlocked)'), ['feature'])
})

test('git-annex adjusted branches are internal and never offered', () => {
  assert.deepEqual(mergeCandidates(['adjusted/main(unlocked)', 'feature', 'main'], 'main'), ['feature'])
  assert.deepEqual(mergeCandidates(['adjusted/main(unlocked)', 'feature'], 'adjusted/main(unlocked)'), ['feature'])
  assert.deepEqual(mergeCandidates(['adjusted/notes', 'x'], 'main'), ['adjusted/notes', 'x']) // a researcher's own branch name
})

test('a refreshed picker keeps the branch the user chose, when it is still offered', () => {
  assert.equal(mergeSelection(['a', 'b'], 'b'), 'b')
  assert.equal(mergeSelection(['a', 'b'], 'gone'), 'a')
  assert.equal(mergeSelection(['a', 'b'], ''), 'a')
  assert.equal(mergeSelection([], 'b'), '')
})

test('merging is blocked with a plain reason, first matching rule wins', () => {
  const ok = { branchName: 'feature', currentBranch: 'main', detachedHead: false, snapshot: clean }
  assert.equal(mergeBlockReason(ok), null)
  assert.equal(mergeBlockReason({ ...ok, detachedHead: true }), 'Switch to a branch before merging.')
  assert.equal(mergeBlockReason({ ...ok, currentBranch: null }), 'Switch to a branch before merging.')
  assert.equal(mergeBlockReason({ ...ok, branchName: '' }), 'Pick the branch to merge in first.')
  assert.equal(mergeBlockReason({ ...ok, snapshot: { ...clean, mergeInProgress: true } }), 'Finish or cancel the current merge first.')
  assert.equal(mergeBlockReason({ ...ok, snapshot: { ...clean, stagedCount: 1 } }), 'Save your changes first, then merge.')
  assert.equal(mergeBlockReason({ ...ok, snapshot: { ...clean, unstagedCount: 1 } }), 'Save your changes first, then merge.')
})

test('untracked files alone do not block a merge', () => {
  assert.equal(mergeBlockReason({ branchName: 'f', currentBranch: 'main', detachedHead: false, snapshot: clean }), null)
})

test('there is no banner unless a merge is open', () => {
  assert.deepEqual(mergeBannerModel(clean, 'main'), { visible: false })
  assert.deepEqual(mergeBannerModel(null, 'main'), { visible: false })
})

test('the banner names both branches, counts the files to decide and labels each choice', () => {
  const snapshot = {
    mergeInProgress: true,
    mergeBranch: 'feature',
    files: [{ path: '"a b.txt"', conflicted: true }],
    conflicts: [
      { path: 'a.txt', sides: { ours: true, theirs: true } },
      { path: 'gone.txt', sides: { ours: true, theirs: false } }
    ]
  }
  const model = mergeBannerModel(snapshot, 'main')
  assert.equal(model.visible, true)
  assert.equal(model.title, 'Merging feature into main')
  assert.equal(model.summary, '2 files to decide')
  assert.equal(model.canFinish, false)
  assert.deepEqual(model.conflicts[0], { path: 'a.txt', oursLabel: 'Keep the version on main', theirsLabel: 'Keep the version from feature' })
  assert.equal(model.conflicts[1].theirsLabel, 'Keep it deleted')
  assert.equal(model.conflicts.length, 2)
})

test('with nothing left to decide the merge can be finished', () => {
  const model = mergeBannerModel({ mergeInProgress: true, mergeBranch: null, files: [], conflicts: [] }, 'main')
  assert.equal(model.canFinish, true)
  assert.equal(model.summary, 'Everything is decided. Finish the merge to save it.')
  assert.equal(model.title, 'Merging the other branch into main')
})

test('one file reads as singular', () => {
  const model = mergeBannerModel({ mergeInProgress: true, mergeBranch: 'x', conflicts: [{ path: 'a', sides: { ours: true, theirs: true } }] }, 'main')
  assert.equal(model.summary, '1 file to decide')
})

test('a conflict without sides defaults to the keep-version wording', () => {
  const model = mergeBannerModel({ mergeInProgress: true, mergeBranch: 'x', conflicts: [{ path: 'a' }] }, 'main')
  assert.equal(model.conflicts[0].oursLabel, 'Keep the version on main')
  assert.equal(model.conflicts[0].theirsLabel, 'Keep the version from x')
})

test('friendlyIpcError strips the Electron prefix and accepts non-Errors', () => {
  const prefix = "Error invoking remote method 'adapter:resolveConflict': Error: "
  assert.equal(friendlyIpcError(new Error(`${prefix}a.txt still has markers.`)), 'a.txt still has markers.')
  assert.equal(friendlyIpcError(new Error('plain')), 'plain')
  assert.equal(friendlyIpcError('oops'), 'oops')
  assert.equal(friendlyIpcError(null), 'Could not resolve that file.')
})

test('the keep buttons name the branch, not the adjusted wrapper', () => {
  const model = mergeBannerModel({ mergeInProgress: true, mergeBranch: 'adjusted/feature(unlocked)', conflicts: [{ path: 'a', sides: { ours: true, theirs: true } }] }, 'adjusted/main(unlocked)')
  assert.equal(model.conflicts[0].oursLabel, 'Keep the version on main')
  assert.equal(model.conflicts[0].theirsLabel, 'Keep the version from feature')
})

const mergeOf = (branch, current) =>
  mergeBannerModel({ mergeInProgress: true, mergeBranch: branch, conflicts: [{ path: 'a', sides: { ours: true, theirs: true } }] }, current)

test('the banner title and buttons name plain branches as they are', () => {
  const model = mergeOf('feature', 'main')
  assert.equal(model.title, 'Merging feature into main')
  assert.equal(model.conflicts[0].oursLabel, 'Keep the version on main')
  assert.equal(model.conflicts[0].theirsLabel, 'Keep the version from feature')
})

test('a branch that only looks like an adjusted one stays as it is', () => {
  const model = mergeOf('feature/adjusted-view', 'main')
  assert.equal(model.title, 'Merging feature/adjusted-view into main')
  assert.equal(model.conflicts[0].theirsLabel, 'Keep the version from feature/adjusted-view')
})

test('an adjusted branch (Windows) is named by the branch underneath, in the title and the buttons', () => {
  const model = mergeOf('feature', 'adjusted/main(unlocked)')
  assert.equal(model.title, 'Merging feature into main')
  assert.equal(model.conflicts[0].oursLabel, 'Keep the version on main')
  assert.equal(mergeOf('adjusted/feature(unlocked)', 'adjusted/main(unlocked)').title, 'Merging feature into main')
})
