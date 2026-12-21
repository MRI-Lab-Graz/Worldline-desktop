import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { appFunctionSource, loadAppFunctions } from './helpers-app-fns.js'

const read = (p) => readFileSync(new URL(`../src/gui/renderer/${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// Body of the first rule whose selector list contains exactly `sel`.
function ruleBody (css, sel) {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].split(',').map((s) => s.trim()).includes(sel)) return m[2]
  }
  return null
}

test('BIDS/PRISM badge: two-class ok/bad rules exist with the green/red colours', () => {
  const css = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const ok = ruleBody(css, '.badge-bids.badge-ok')
  const bad = ruleBody(css, '.badge-bids.badge-bad')
  // two classes = higher specificity than the single-class .badge-bids that comes later
  assert.ok(ok, 'rule .badge-bids.badge-ok exists')
  assert.ok(bad, 'rule .badge-bids.badge-bad exists')
  assert.match(ok, /background:\s*#e3f3e6/i)
  assert.match(ok, /color:\s*#1f6b34/i)
  assert.match(bad, /background:\s*#fbe3e3/i)
  assert.match(bad, /color:\s*#9b1c1c/i)
})

test('the last-action message has a heading right before the pill', () => {
  const html = read('index.html')
  assert.match(
    html,
    /<div class="strip-state-group">\s*<p class="strip-label">Last action<\/p>\s*<span id="last-action-state"/
  )
})

test('the last-action heading and pill sit side by side, like the project badges', () => {
  const css = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const html = read('index.html')
  assert.doesNotMatch(ruleBody(css, '.strip-state-group'), /flex-direction:\s*column/)
  assert.doesNotMatch(css, /\.strip-state-column\s*\{[^}]*flex-direction:\s*column/)
  const groups = [...html.matchAll(/<div class="(strip-state-group[^"]*)">([\s\S]*?)<\/div>/g)]
  const last = groups.find((g) => g[2].includes('id="last-action-state"'))
  assert.ok(last)
})

test('the wait notice reads "your project is still opening" in all three places', () => {
  const app = read('app.js')
  assert.ok(!app.includes('the other folder is still opening'))
  assert.equal(app.split('Wait: your project is still opening.').length - 1, 3)
})

// The page's own functions, run on stubs: the notice is cleared when opening ends, but not while a click's
// "Opening ..." is still showing.
function opening({ pendingView = null, notice = 'Wait: your project is still opening.' } = {}) {
  const state = { pendingView, switching: true }
  const elements = { lastActionState: { textContent: notice } }
  const calls = []
  const fns = loadAppFunctions(['setSwitching', 'clearWaitNotice', 'showingOpening'], {
    state, elements, document: { body: { toggleAttribute() {} } },
    drawView() {}, updateSaveButtonState() {}, blurWhileSlow: () => () => {},
    setLastActionState: (text) => { elements.lastActionState.textContent = text; calls.push(text) }
  })
  return { state, elements, calls, ...fns }
}

test('the wait notice goes when switching ends, unless a click is still opening something', () => {
  const done = opening()
  done.setSwitching(false)
  assert.equal(done.elements.lastActionState.textContent, '')
  const pending = opening({ pendingView: { mode: 'raw' } })
  pending.setSwitching(false)
  assert.match(pending.elements.lastActionState.textContent, /^Wait:/)
  const other = opening({ notice: 'Saved.' })
  other.setSwitching(false)
  assert.equal(other.elements.lastActionState.textContent, 'Saved.')
})

test('the wait notice is cleared when a stubbed opening ends, and the earlier view comes back', async () => {
  const page = opening()
  let during
  await page.showingOpening('analysis', 'the analysis', 'a1', async () => { during = page.state.pendingView })
  assert.equal(during.banner, 'Opening the analysis…')
  assert.equal(page.state.pendingView, null)
  assert.equal(page.elements.lastActionState.textContent, '')
  await assert.rejects(page.showingOpening('raw', 'x', null, async () => { throw new Error('boom') }), /boom/)
  assert.equal(page.state.pendingView, null)
})

test('the last-saved pill uses the neutral chip colour, not the pink reminder', () => {
  const css = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const idle = ruleBody(css, '.hero-meta-idle')
  const reminder = ruleBody(css, '.hero-meta-reminder')
  assert.match(idle, /color:\s*oklch\(from #716145/) // the idle chip colour itself
  assert.equal(reminder, idle)
  assert.doesNotMatch(reminder, /#5f1423|239,\s*213,\s*218|121,\s*27,\s*46/) // the old pink
})

// A refused send can come with a note to copy for the server admin: a button beside the last-action chip.
const chipPage = () => {
  const elements = {
    lastActionState: { classList: { remove() {}, add() {} }, textContent: '' },
    lastActionCopy: { hidden: true, textContent: 'Copy note for the server admin', dataset: {} }
  }
  return elements
}

test('setLastActionState shows the copy button only when there is a note to copy, and resets its label', () => {
  const elements = chipPage()
  const { setLastActionState } = loadAppFunctions(['setLastActionState'], { elements })
  setLastActionState('Not sent', 'warning', 'the note')
  assert.equal(elements.lastActionCopy.hidden, false)
  assert.equal(elements.lastActionCopy.dataset.copyText, 'the note')
  elements.lastActionCopy.textContent = 'Copied'
  setLastActionState('Saved and sent.', 'success')
  assert.equal(elements.lastActionCopy.hidden, true)
  assert.equal(elements.lastActionCopy.dataset.copyText, '')
  assert.equal(elements.lastActionCopy.textContent, 'Copy note for the server admin')
})

test('copyLastActionNote copies the note through a temporary textarea and says so', () => {
  const elements = chipPage()
  elements.lastActionCopy.dataset.copyText = 'the note'
  const added = []
  const area = { value: '', select() {}, remove() { added.length = 0 } }
  const document = { createElement: () => area, body: { append: (node) => added.push(node) }, execCommand: (c) => c === 'copy' && area.value === 'the note' }
  const { copyLastActionNote } = loadAppFunctions(['copyLastActionNote'], { elements, document })
  copyLastActionNote()
  assert.equal(elements.lastActionCopy.textContent, 'Copied')
  assert.equal(added.length, 0, 'the textarea is removed again')
  document.execCommand = () => false
  copyLastActionNote()
  assert.equal(elements.lastActionCopy.textContent, 'Could not copy')
})

test('a failed command says the reason beside Last action whenever there is a note to copy', () => {
  assert.match(appFunctionSource('runWorkflowCommand'), /const says = Boolean\(result\.userError\?\.copyText\) \|\|/)
})
