import test from 'node:test'
import assert from 'node:assert/strict'
import { describeLastSave } from '../src/gui/renderer/last-save.js'

const NOW = 1_800_000_000_000
const commit = { hasCommit: true, timestamp: NOW / 1000 - 120, commitHash: 'abc1234', message: 'Add subject 3\n\nbody' }

test('says "Last saved 2 minutes ago." with no commit ID in the text', () => {
  const r = describeLastSave(commit, NOW)
  assert.equal(r.text, 'Last saved 2 minutes ago.')
  assert.equal(r.tone, 'reminder')
})

test('puts the short ID and message in the tooltip only', () => {
  const r = describeLastSave(commit, NOW)
  assert.match(r.tooltip, /abc1234/)
  assert.match(r.tooltip, /Add subject 3/)
  assert.ok(!r.text.includes('abc1234'))
})

test('no commits gives "No saves yet in this project."', () => {
  const r = describeLastSave({ hasCommit: false, reason: 'no-commits' }, NOW)
  assert.equal(r.text, 'No saves yet in this project.')
  assert.equal(r.tone, 'alert')
})

import { createLastSaveRefresher } from '../src/gui/renderer/last-save.js'

test('switching projects clears the old pill text and tooltip while the new save is looked up', async () => {
  const shown = []
  let finishB
  const calls = { A: Promise.resolve(commit), B: new Promise((r) => { finishB = r }) }
  const refresh = createLastSaveRefresher({
    getLastCommit: (p) => calls[p],
    show: (text, tone, tooltip = '') => shown.push({ text, tone, tooltip }),
    now: () => NOW
  })
  await refresh('A')
  assert.equal(shown.at(-1).text, 'Last saved 2 minutes ago.')
  const pending = refresh('B')
  assert.equal(shown.at(-1).text, 'Checking the last save…')
  assert.equal(shown.at(-1).tooltip, '')
  finishB({ hasCommit: false, reason: 'no-commits' })
  await pending
  assert.equal(shown.at(-1).text, 'No saves yet in this project.')
})

test('a slow older lookup never overwrites a newer one', async () => {
  const shown = []
  let finishA
  const calls = { A: new Promise((r) => { finishA = r }), B: Promise.resolve({ hasCommit: false, reason: 'no-commits' }) }
  const refresh = createLastSaveRefresher({ getLastCommit: (p) => calls[p], show: (t) => shown.push(t), now: () => NOW })
  const a = refresh('A')
  await refresh('B')
  finishA(commit)
  await a
  assert.equal(shown.at(-1), 'No saves yet in this project.')
})

test('a folder that is not a repository is "not a project yet", without Git words', () => {
  const { text } = describeLastSave({ hasCommit: false, reason: 'not-git' }, 0)
  assert.equal(text, 'This folder is not a project yet.')
})
