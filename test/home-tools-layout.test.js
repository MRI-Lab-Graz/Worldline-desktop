import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// A Windows checkout has CRLF line endings; the slicing helpers below look for "\n}\n".
const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const html = read('../src/gui/renderer/index.html')
const app = read('../src/gui/renderer/app.js')
const at = (needle) => {
  const index = html.indexOf(needle)
  assert.notEqual(index, -1, `missing in index.html: ${needle}`)
  return index
}

test('the Save tab holds the Save card; every other panel is a tab of its own, after it', () => {
  assert.ok(at('class="tools-panels"') < at('id="project-home"') && at('id="project-home"') < at('id="save-checkpoint-panel"'))
  for (const id of ['sync-data-section', 'files-panel', 'project-setup-zone', 'time-machine-zone', 'run-record-section']) {
    assert.ok(at(`id="${id}"`) > at('id="save-checkpoint-panel"'), `${id} comes after Save`)
    assert.match(html, new RegExp(`id="${id}"[^>]*role="tabpanel"[^>]*hidden`), `${id} is a tab panel, hidden at first`)
  }
})

test('the tabs use the one tab mechanism, with one panel shown at a time', () => {
  assert.doesNotMatch(html, /data-nav-target="save-checkpoint-panel"/)
  assert.match(app, /wireTileGroup\(elements\.projectNavTiles, 'navTarget', \{ required: true \}\)/)
})

const fnBody = (name) => {
  const rest = app.slice(app.indexOf(name))
  return rest.slice(0, rest.indexOf('\n}\n'))
}

// Opening a different project returns to the Save tab, and re-rendering the same one keeps the tab: e2e/tab-bar.e2e.mjs.

test('History never shows another project, and every visit refreshes it', () => {
  assert.match(fnBody('async function loadTimeMachine'), /refreshTimeMachineHistory\(projectPath\)/)
  assert.doesNotMatch(fnBody('async function loadTimeMachine'), /length > 0/)
  assert.match(app, /navTarget === 'time-machine-zone'\)\s*\?\.addEventListener\('click', loadTimeMachine\)/) // the History tab itself refreshes
  assert.doesNotMatch(fnBody('function showTab'), /refreshTimeMachineHistory|checkServer/) // showTab only serves Setup
})

test('the health status line lives in the project strip and the Health card is gone', () => {
  const strip = html.slice(at('id="project-strip"'), at('id="running-commands"'))
  assert.match(strip, /id="project-status-line"/)
  assert.doesNotMatch(html, /id="project-health-card"/)
  assert.doesNotMatch(app, /projectHealthCard/)
})

test('Save tab order: merge banner, attention rows, then Save (no recent history here: it lives under History)', () => {
  assert.ok(at('id="project-home"') < at('id="merge-banner"'))
  assert.ok(at('id="merge-banner"') < at('id="attention-rows"'))
  assert.ok(at('id="attention-rows"') < at('id="save-project"'))
  assert.doesNotMatch(html, /id="recent-commits-output"/)
})

test('attention rows come from computeAttentionRows and act through the existing buttons', () => {
  assert.match(app, /computeAttentionRows\(health\)/)
  assert.match(app, /missing: elements\.filesGetAllButton/)
  assert.match(app, /publish: elements\.publishProjectButton/)
  assert.match(app, /update: elements\.updateProjectButton/)
  assert.match(app, /button\.disabled/)
})

test('the last action result is collapsed but opens itself when something is written', () => {
  at('id="last-action-details"')
  assert.match(app, /new MutationObserver\(/)
  assert.match(app, /\.observe\(elements\.commandOutput/)
})

test('the project tabs are a vertical tablist with arrow-key movement', () => {
  assert.match(html, /class="[^"]*tools-nav"[^>]*aria-orientation="vertical"/)
  const wire = fnBody('function wireTileGroup')
  assert.match(wire, /addEventListener\('keydown'/)
  assert.match(wire, /nextTabIndex\(/)
  // With nothing selected (onboarding picker closed) every tile must stay reachable by Tab.
  assert.match(wire, /tabIndex = isSelected \|\| !anySelected \? 0 : -1/)
})

test('focus follows the tab that is chosen for the user', () => {
  assert.match(fnBody('function showTab'), /\.focus\(\)/)
  assert.match(fnBody('function showHome'), /if \(focus\)/)
})

test('the project tabs carry no emoji badge and History is called History', () => {
  assert.doesNotMatch(html.slice(at('id="project-nav-group"'), at('id="command-log"')), /card-icon-badge/)
  assert.match(html, /<h2 id="time-machine-title">History — Browse &amp; Restore Past Saves<\/h2>/)
})

test('attention rows follow busy state of the buttons they mirror', () => {
  // Synced in place, not re-rendered: re-rendering would drop focus from the row button just clicked.
  assert.match(fnBody('function setButtonBusy'), /syncAttentionRowGating\(\)/)
  assert.doesNotMatch(fnBody('function setButtonBusy'), /renderAttentionRows/)
})

test('file-watch refreshes keep the folder the file browser shows (not the root)', () => {
  assert.doesNotMatch(app, /refreshFileBrowser\(state\.rootProjectPath\)/)
})

test('no dead Sync hint, and attention rows use one delegated click listener', () => {
  assert.doesNotMatch(html, /sync-data-summary-hint/)
  assert.doesNotMatch(app, /syncDataSummaryHint/)
  assert.match(app, /elements\.attentionRows\.addEventListener\('click'/)
  assert.doesNotMatch(fnBody('function renderAttentionRows'), /addEventListener/)
})

// Whatever the indentation: from the start of the tab list to the start of the panels.
const tabs = () => {
  const start = html.search(/<div class="[^"]*tools-nav"/)
  const nav = html.slice(start, html.indexOf('class="tools-panels"', start))
  return [...nav.matchAll(/<button[^>]*data-nav-target="([^"]+)"[^>]*>[\s\S]*?<span class="onboarding-tile-label">([^<]+)<\/span>/g)]
    .map((match) => ({ tag: match[0], target: match[1], label: match[2] }))
}

test('the project view has no open-tools toggle; Save is the first tab and selected on open', () => {
  for (const gone of ['id="open-tools"', 'id="close-tools"', 'id="project-tools"', 'work-bar', 'Work on this project', 'Hide tools', 'Back to project']) {
    assert.ok(!html.includes(gone), `still there: ${gone}`)
  }
  const [save] = tabs()
  assert.equal(save?.label, 'Save')
  assert.equal(save.target, 'project-home')
  assert.match(save.tag, /role="tab"[^>]*aria-selected="true"/)
  assert.match(html, /<div id="project-home" role="tabpanel"/)
  assert.match(app, /const DEFAULT_TOOL = 'project-home'/)
  assert.match(fnBody('function showHome'), /selectProjectTile\(DEFAULT_TOOL\)/)
})

test('Files, Sync, History, Analyses and Advanced tabs follow Save in that order', () => {
  assert.deepEqual(tabs().map((tab) => tab.label), ['Save', 'Files', 'Sync', 'History', 'Analyses', 'Advanced'])
})

test('Advanced is the last tab and holds Run & record, which keeps its panel and tab ids', () => {
  const last = tabs().at(-1)
  assert.equal(last.target, 'run-record-section')
  assert.match(last.tag, /id="project-nav-tile-run"[^>]*\bhidden\b/) // still hidden until the app allows running
  const panel = html.slice(at('id="run-record-section"'), html.indexOf('</section>', at('id="run-record-section"')))
  assert.match(panel, /<h2 id="run-title">Advanced<\/h2>/)
  assert.match(panel, /For people who run their own commands\. Most projects never need this\./)
  assert.match(panel, /<h3[^>]*>Run &amp; record<\/h3>/)
  assert.ok(panel.indexOf('Most projects never need this') < panel.indexOf('<h3'))
  assert.ok(panel.indexOf('<h3') < panel.indexOf('id="run-form"'))
})

test('a branch error opens the folded "work in parallel" box, so it is seen', () => {
  assert.match(fnBody('function setBranchStatus'), /if \(tone === 'error'\) elements\.parallelWork\.open = true/)
})

test('below 980 px the tab column becomes a row, so it never widens the window', () => {
  const css = read('../src/gui/renderer/styles.css')
  assert.match(css, /@media \(max-width: 980px\) \{\s*\.tools-layout \{\s*grid-template-columns: minmax\(0, 1fr\);/)
})

// The start-up order (tabs wired before the first header render selects Save) is checked by loading the page: e2e/tab-bar.e2e.mjs.

test('there is no Health tab: the integrity check sits in Setup > This project, above Delete', () => {
  assert.doesNotMatch(html, /id="(project-health-panel|project-health-output|working-tree-summary)"/)
  assert.ok(at('id="setup-project"') < at('id="verify-data"'))
  assert.ok(at('id="verify-data"') < at('id="verify-output"'))
  assert.ok(at('id="verify-output"') < at('class="danger-zone"'))
  assert.match(html, /Look for damaged files\. This can take a while with large data\./)
})

test('README and tutorial 06 send people to Advanced → Run & record', () => {
  assert.match(read('../README.md'), /the \*\*Advanced\*\* tab/)
  assert.match(read('../docs/tutorials/06-publication-freeze-release.md'), /\*\*Advanced\*\* tab/)
})
