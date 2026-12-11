import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadAppFunctions } from './helpers-app-fns.js'

const read = (name) => readFileSync(new URL(`../src/gui/renderer/${name}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const html = read('index.html')
const app = read('app.js')
const between = (from, to) => html.slice(html.indexOf(`id="${from}"`), html.indexOf(`id="${to}"`))

test('Mark as version is in History, and the checklist says so', () => {
  const history = html.slice(html.indexOf('id="time-machine-zone"'), html.indexOf('id="command-log"'))
  assert.match(history, /id="tm-version-name"[\s\S]*id="tm-mark-version"[\s\S]*id="tm-history-title"/)
  assert.doesNotMatch(html, /Mark as version on the Sync tab/)
  assert.match(read('publish-check.js'), /Mark one in History/)
})

test('the Files column and button are named plainly', () => {
  assert.match(app, /<span class="finder-header-action">Actions<\/span>/)
  assert.match(html, />Download all missing files<\/button>/)
})

test('ignore rules are folded under Setup, This project', () => {
  const setup = between('setup-project', 'setup-prefs')
  assert.match(setup, /<details id="ignore-rules" class="branch-details">\s*<summary>Files to ignore<\/summary>[\s\S]*id="ignore-rules-apply"/)
  assert.doesNotMatch(between('project-setup-zone', 'run-record-section'), /ignore-rules/)
  assert.doesNotMatch(html + app, /Files To(\s)+Save/)
})

test('the last tab is "Analyses"', () => {
  assert.match(html, /<span class="onboarding-tile-label">Analyses<\/span>/)
  assert.match(html, /<h2 id="setup-zone-title">Analyses<\/h2>/)
})

test('publishing help on Sync is folded under "Publish your data…"', () => {
  const sync = between('sync-data-section', 'files-panel')
  assert.match(sync, /<details id="publish-data" class="branch-details">\s*<summary>Publish your data…<\/summary>[\s\S]*id="publish-checklist"[\s\S]*class="publish-guide"[\s\S]*?<\/details>/)
})

function runTile({ canRun = true, dataset = false, mode = null, path = '/p/study', selected = false } = {}) {
  const tile = { hidden: null, getAttribute: () => String(selected) }
  const went = []
  loadAppFunctions(['updateRunTile'], {
    state: { canRun, view: { mode }, rootProjectPath: path },
    elements: { projectNavTileRun: tile },
    isDatasetProject: () => dataset,
    selectProjectTile: (target) => went.push(target),
    DEFAULT_TOOL: 'project-home'
  }).updateRunTile()
  return { hidden: tile.hidden, went }
}

test('Run & record is not offered on BIDS or PRISM raw data', () => {
  assert.equal(runTile({ dataset: true, mode: 'raw' }).hidden, true)
  assert.equal(runTile({ dataset: true, mode: null }).hidden, true)
  assert.equal(runTile({ dataset: true, mode: 'unknown' }).hidden, true)
})

test('Run & record is offered in an analysis, in a derivatives folder and in every other project', () => {
  assert.equal(runTile({ dataset: true, mode: 'analysis' }).hidden, false)
  assert.equal(runTile({ dataset: true, path: '/p/study/derivatives/fmriprep' }).hidden, false)
  assert.equal(runTile({ dataset: true, path: 'C:\\p\\study\\Derivatives' }).hidden, false)
  assert.equal(runTile({ mode: 'raw' }).hidden, false)
  assert.equal(runTile({}).hidden, false)
})

test('the administrator switch still wins, and a hidden tab that was open leads back to Save', () => {
  assert.equal(runTile({ canRun: false }).hidden, true)
  assert.deepEqual(runTile({ dataset: true, selected: true }).went, ['project-home'])
  assert.deepEqual(runTile({ selected: true }).went, [])
})

test('the Files list does not tell people to hover: the buttons are always there', () => {
  assert.doesNotMatch(app, /Move the mouse over a row/)
})
