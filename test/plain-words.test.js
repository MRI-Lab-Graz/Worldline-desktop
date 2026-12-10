import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadAppFunctions } from './helpers-app-fns.js'
import { escapeHtml } from '../src/gui/renderer/escape-html.js'
import { changeLabel, historyText, mergeChoiceLabels } from '../src/gui/renderer/plain-words.js'

const html = readFileSync(new URL('../src/gui/renderer/index.html', import.meta.url), 'utf8')
const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8')

test('a conflict row shows one label, not CONFLICT twice', () => {
  assert.equal(changeLabel({ status: 'conflict', conflicted: true }), 'Both changed: you decide')
  assert.equal(changeLabel({ status: 'modified', conflicted: true }), 'Both changed: you decide')
})

test('staged is not shown to the user', () => {
  assert.equal(changeLabel({ status: 'modified', staged: true }), 'Changed')
})

const page = (state) => loadAppFunctions(['renderChangedFileItem', 'renderGitStatusBadge'], {
  state: { selectedChangedPaths: new Set(), openDiffs: new Map(), ...state }, escapeHtml, changeLabel
})

test('a staged file is drawn as a changed file, with no "staged" anywhere in its row', () => {
  const html = page({}).renderChangedFileItem({ path: 'notes.md', status: 'modified', staged: true })
  assert.match(html, />Changed</)
  assert.doesNotMatch(html, /staged/i)
})

test('a clean project shows "Clean" only, no zero counters', () => {
  const elements = { workingTreeSummary: {} }
  const render = loadAppFunctions(['renderWorkingTreeSummary'], { state: { workingTreeSnapshot: { clean: true } }, elements })
  render.renderWorkingTreeSummary()
  assert.match(elements.workingTreeSummary.innerHTML, />Clean</)
  assert.doesNotMatch(elements.workingTreeSummary.innerHTML, /New 0|Both changed 0/)
})

test('untracked reads "New"', () => {
  assert.equal(changeLabel({ status: 'untracked' }), 'New')
  assert.equal(changeLabel({ status: 'added' }), 'New')
  assert.equal(changeLabel({ status: 'deleted' }), 'Deleted')
  assert.equal(changeLabel({ status: 'renamed' }), 'Renamed')
  assert.equal(changeLabel({}), 'Changed')
})

test('"[DATALAD] new dataset" shows as "New dataset"', () => {
  assert.equal(historyText('[DATALAD] new dataset'), 'New dataset')
  assert.equal(historyText('Added sub-01'), 'Added sub-01')
  assert.equal(historyText(''), '')
})

test('merge buttons read "Keep the version on main" / "Keep the version from feature/figures"', () => {
  assert.deepEqual(mergeChoiceLabels({ ours: 'main', theirs: 'feature/figures' }), {
    keepOurs: 'Keep the version on main',
    keepTheirs: 'Keep the version from feature/figures'
  })
  assert.equal(mergeChoiceLabels({ ours: null, theirs: null }).keepOurs, 'Keep the version on this branch')
})

test('the history list shows the commit ID only as a tooltip', () => {
  assert.doesNotMatch(app, /<span class="history-hash">\$\{escapeHtml\(hash\)\}/)
})

test('branch switch, create and merge sit inside a closed details "Advanced: work in parallel"', () => {
  const m = /<details(?![^>]*\bopen\b)[^>]*>\s*<summary[^>]*>Advanced: work in parallel<\/summary>([\s\S]*?)<\/details>\s*<section class="status-box" aria-labelledby="ignore-rules-title"/.exec(html)
  assert.ok(m, 'closed details with that title')
  for (const id of ['branch-select', 'new-branch-name', 'merge-branch-select', 'analysis-list']) {
    assert.ok(m[1].includes(`id="${id}"`), id)
  }
  assert.ok(html.indexOf('id="start-analysis"') < html.indexOf('Advanced: work in parallel'), 'Analysis comes first')
})

test('plain text table for ignore rules and remote form', () => {
  assert.match(html, /Ignore these files/)
  assert.doesNotMatch(html, /Add To \.gitignore/)
  assert.match(html, /<span>This project only<\/span>/)
  assert.match(html, /\s+Every part\s+<\/button>/)
  assert.match(html, /Choose parts/)
  assert.match(app, /'Choose parts'/)
  assert.match(html, /Web address of a repository/)
  assert.doesNotMatch(html, /Repository URL|Root dataset only|All datasets|nested datasets<\/summary>/)
})
