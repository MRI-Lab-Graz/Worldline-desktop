import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadAppFunctions } from './helpers-app-fns.js'
import { saveTabMarker } from '../src/gui/renderer/tab-keys.js'
import { computeAttentionRows } from '../src/gui/renderer/project-health-chips.js'
import { mergeBannerModel } from '../src/gui/renderer/merge-ui.js'
import { escapeHtml } from '../src/gui/renderer/escape-html.js'

const read = (p) => readFileSync(new URL(`../src/gui/renderer/${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const html = read('index.html')
const css = read('styles.css')
const app = read('app.js')

const el = () => ({ hidden: true, textContent: '', title: '', innerHTML: '', disabled: false })
function page() {
  const elements = { saveTabMarker: el(), saveTabMarkerText: el(), attentionRows: el(), mergeBanner: el(), mergeBannerTitle: el(), mergeSummary: el(), mergeFinishButton: el(), mergeConflictList: el() }
  const state = { saveTabNeeds: { mergeInProgress: false, unsent: false }, workingTreeSnapshot: null, currentBranch: 'main', analysis: null }
  const fns = loadAppFunctions(['updateSaveTabMarker', 'renderAttentionRows', 'renderMergeBanner'], {
    state, elements, saveTabMarker, computeAttentionRows, mergeBannerModel, escapeHtml,
    rawDataBanner: (model) => model, syncAttentionRowGating() {}
  })
  return { state, elements, ...fns }
}

test('the marker is drawn from the rule: hidden with nothing waiting, named when something is', () => {
  const p = page()
  p.updateSaveTabMarker()
  assert.equal(p.elements.saveTabMarker.hidden, true)
  p.state.saveTabNeeds.mergeInProgress = true
  p.updateSaveTabMarker()
  assert.equal(p.elements.saveTabMarker.hidden, false)
  assert.equal(p.elements.saveTabMarkerText.textContent, 'Merge in progress')
})

test('unsent saves in the Save panel row mark the tab, and sending them clears it', () => {
  const p = page()
  p.renderAttentionRows({ hasUpstream: true, ahead: 2, behind: 0 })
  assert.equal(p.elements.saveTabMarker.hidden, false)
  assert.equal(p.elements.saveTabMarkerText.textContent, 'Saves not sent yet')
  p.renderAttentionRows({ hasUpstream: true, ahead: 0, behind: 0 })
  assert.equal(p.elements.saveTabMarker.hidden, true)
  p.renderAttentionRows(null)
  assert.equal(p.elements.saveTabMarker.hidden, true)
})

test('the merge banner marks the tab while it shows, and not after', () => {
  const p = page()
  p.state.workingTreeSnapshot = { mergeInProgress: true, mergeBranch: 'feature', conflicts: [] }
  p.renderMergeBanner()
  assert.equal(p.elements.saveTabMarkerText.textContent, 'Merge in progress')
  p.state.workingTreeSnapshot = { mergeInProgress: false }
  p.renderMergeBanner()
  assert.equal(p.elements.saveTabMarker.hidden, true)
})

test('both waiting at once are named together', () => {
  const p = page()
  p.state.workingTreeSnapshot = { mergeInProgress: true, mergeBranch: 'feature', conflicts: [] }
  p.renderMergeBanner()
  p.renderAttentionRows({ hasUpstream: true, ahead: 1, behind: 0 })
  assert.equal(p.elements.saveTabMarkerText.textContent, 'Merge in progress and saves not sent yet')
})

test('the dot sits inside the Save tab button, which keeps its role and its place; it is named by text, not by colour', () => {
  const tab = /<button[^>]*id="project-nav-tile-save"[\s\S]*?<\/button>/.exec(html)[0]
  assert.match(tab, /^<button[^>]*role="tab"/)
  assert.match(tab, /id="save-tab-marker"[^>]*hidden/)
  assert.match(tab, /class="sr-only" id="save-tab-marker-text"/)
  assert.match(tab, /class="tab-marker-dot" aria-hidden="true"/)
  assert.deepEqual(
    [...html.matchAll(/data-nav-target="([^"]+)"/g)].map((m) => m[1]).slice(0, 3),
    ['project-home', 'files-panel', 'sync-data-section']
  )
  assert.match(css, /\.tab-marker\s*\{[^}]*position:\s*absolute/) // out of the layout: it cannot widen the tab
  assert.match(css, /\.tools-nav \.onboarding-tile\s*\{[^}]*position:\s*relative/)
})

test('the tab list follows the same 980 px query as the layout rule', () => {
  assert.match(css, /@media \(max-width: 980px\) \{\s*\.tools-layout/)
  assert.match(app, /keepTabOrientation\(document\.querySelector\('#project-nav-group \[role="tablist"\]'\), window\.matchMedia\('\(max-width: 980px\)'\)\)/)
})
