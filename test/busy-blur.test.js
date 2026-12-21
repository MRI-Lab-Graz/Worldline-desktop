// The blurred window for steps the person waits for, driven as the page drives it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { appFunctionSource, loadAppFunctions } from './helpers-app-fns.js'
import { afterDelay } from '../src/gui/renderer/busy-delay.js'

const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const listener = (start) => app.slice(app.indexOf(start), app.indexOf('\n})', app.indexOf(start)))

function page(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const body = {}
  const opener = { focused: 0, focus() { this.focused++ } }
  const document = { body, activeElement: opener }
  const state = { activeRuns: new Map(), blurRunId: null }
  const elements = {
    globalBusyOverlay: { hidden: true },
    globalBusyText: { textContent: '' },
    globalBusyBarFill: { style: {} },
    globalBusyStop: { hidden: false },
    appShell: { inert: false }
  }
  const cancelled = []
  const fns = loadAppFunctions(
    ['blurWhileSlow', 'showGlobalBusyOverlay', 'hideGlobalBusyOverlay', 'syncBusyStop', 'setBlurRun', 'clearBlurRun', 'stopBusyStep'],
    { state, elements, document, afterDelay, BLUR_GIVE_UP_MS: 30_000, api: { cancelCommand: (id) => cancelled.push(id) }, renderRunningCommands() {} }
  )
  return { state, elements, document, opener, cancelled, tick: (ms) => t.mock.timers.tick(ms), ...fns }
}

test('a slow step blurs after half a second with its words, and done takes it away', (t) => {
  const p = page(t)
  const done = p.blurWhileSlow('Sending…')
  p.tick(499)
  assert.equal(p.elements.globalBusyOverlay.hidden, true)
  p.tick(1)
  assert.equal(p.elements.globalBusyOverlay.hidden, false)
  assert.equal(p.elements.globalBusyText.textContent, 'Sending…')
  done()
  assert.equal(p.elements.globalBusyOverlay.hidden, true)
})

test('nothing behind the blur can be used, and the keyboard goes back where it was', (t) => {
  const p = page(t)
  const done = p.blurWhileSlow('Saving…')
  p.tick(500)
  assert.equal(p.elements.appShell.inert, true)
  p.document.activeElement = p.document.body // inert takes the focus away
  done()
  assert.equal(p.elements.appShell.inert, false)
  assert.equal(p.opener.focused, 1)
})

test('a blur that a longer sequence took over stays when the step ends', (t) => {
  const p = page(t)
  const done = p.blurWhileSlow('Opening your project…')
  p.tick(500)
  p.showGlobalBusyOverlay('Nesting…')
  done()
  assert.equal(p.elements.globalBusyOverlay.hidden, false)
  assert.equal(p.elements.globalBusyText.textContent, 'Nesting…')
})

test('a slow step inside a blurred one leaves it alone', (t) => {
  const p = page(t)
  p.showGlobalBusyOverlay('Checking your data…')
  const done = p.blurWhileSlow('Saving…')
  p.tick(500)
  done()
  assert.equal(p.elements.globalBusyOverlay.hidden, false)
  assert.equal(p.elements.globalBusyText.textContent, 'Checking your data…')
})

test('Stop is offered only when there is something to stop', (t) => {
  const p = page(t)
  p.blurWhileSlow('Opening your project…')
  p.tick(500)
  assert.equal(p.elements.globalBusyStop.hidden, true)
  p.setBlurRun('open-1')
  assert.equal(p.elements.globalBusyStop.hidden, false)
  p.clearBlurRun('another')
  assert.equal(p.elements.globalBusyStop.hidden, false)
  p.clearBlurRun('open-1')
  assert.equal(p.elements.globalBusyStop.hidden, true)
  p.hideGlobalBusyOverlay()
  p.showGlobalBusyOverlay('Nesting…')
  assert.equal(p.elements.globalBusyStop.hidden, false)
})

test('Stop ends the step you wait for and leaves a download running', (t) => {
  const p = page(t)
  p.state.activeRuns.set('get-1', { runId: 'get-1' }).set('push-1', { runId: 'push-1' })
  p.setBlurRun('push-1')
  p.stopBusyStep()
  assert.deepEqual(p.cancelled, ['push-1'])
  assert.equal(p.state.sequenceStopRequested, true)
  assert.equal(p.elements.globalBusyText.textContent, 'Stopping…')
})

test('Stop on a sequence without one step of its own cancels what runs, as before', (t) => {
  const p = page(t)
  p.state.activeRuns.set('a', { runId: 'a' }).set('b', { runId: 'b' })
  p.stopBusyStep()
  assert.deepEqual(p.cancelled, ['a', 'b'])
})

test('a command blurs only after the name-and-email question, and always ends it', () => {
  const run = appFunctionSource('runWorkflowCommand')
  const asked = run.indexOf('state.pendingCommands.add(')
  assert.ok(asked !== -1 && run.indexOf('blurWhileSlow(BLUR_TEXT[commandName])') > asked)
  assert.match(run, /finally \{\s*doneBlur\(\)/)
})

test('which commands blur the window: the ones you wait for', () => {
  const table = app.slice(app.indexOf('const BLUR_TEXT = {'), app.indexOf('}', app.indexOf('const BLUR_TEXT = {')))
  assert.deepEqual([...table.matchAll(/(\w+): '/g)].map((match) => match[1]).sort(),
    ['abortMerge', 'finishMerge', 'merge', 'nestSubdatasets', 'push', 'save', 'switchBranch', 'update'])
})

test('Save, Send, opening and switching blur while they wait', () => {
  for (const source of [
    appFunctionSource('saveProject'),
    listener("elements.publishProjectButton.addEventListener('click'"),
    appFunctionSource('detectProjectType'),
    appFunctionSource('showingOpening'),
    listener("elements.startAnalysisButton.addEventListener('click'")
  ]) {
    assert.match(source, /blurWhileSlow\(/)
    assert.match(source, /doneBlur\(\)/)
  }
})

test('a blur without a Stop gives the window back after half a minute', (t) => {
  assert.match(app, /const BLUR_GIVE_UP_MS = 30_000\n/)
  const p = page(t)
  p.blurWhileSlow('Opening your project…')
  p.tick(500)
  p.tick(29_999)
  assert.equal(p.elements.globalBusyOverlay.hidden, false)
  p.tick(1)
  assert.equal(p.elements.globalBusyOverlay.hidden, true)
  assert.equal(p.elements.appShell.inert, false)
})

test('a blur that can be stopped stays as long as the step runs', (t) => {
  const p = page(t)
  p.setBlurRun('push-1')
  p.blurWhileSlow('Sending…')
  p.tick(500)
  p.tick(3_600_000)
  assert.equal(p.elements.globalBusyOverlay.hidden, false)
})

test('switching and merging offer no Stop: stopped halfway they leave the folder half changed', () => {
  const list = app.match(/const NO_BLUR_STOP = new Set\(\[([^\]]*)\]\)/)?.[1] ?? ''
  assert.deepEqual([...list.matchAll(/'(\w+)'/g)].map((match) => match[1]).sort(), ['abortMerge', 'finishMerge', 'merge', 'switchBranch'])
  assert.match(appFunctionSource('runWorkflowCommand'), /if \(!NO_BLUR_STOP\.has\(commandName\)\) setBlurRun\(runId\)/)
})

test('switching the view ends its blur once the folder can be saved, not when the file list has loaded', async () => {
  const state = { pendingView: null }
  const seen = []
  const { showingOpening } = loadAppFunctions(['showingOpening'], {
    state, drawView() {}, updateSaveButtonState() {}, clearWaitNotice() {},
    blurWhileSlow: () => () => seen.push('blur ended')
  })
  await showingOpening('raw', 'the raw data', null, async () => {
    state.endViewBlur()
    seen.push('file list loading')
  })
  assert.deepEqual(seen.slice(0, 2), ['blur ended', 'file list loading'])
  assert.match(appFunctionSource('detectProjectType'), /setSwitching\(false\)[^\n]*\n\s*doneBlur\(\)\n\s*state\.endViewBlur\?\.\(\)/)
})
