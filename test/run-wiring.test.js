import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// LF endings, so slicing on "\n}\n" also works on a Windows (CRLF) checkout.
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const main = read('src/gui/main.js')
const preload = read('src/gui/preload.js')
const app = read('src/gui/renderer/app.js')
const html = read('src/gui/renderer/index.html')
const fnBody = (name) => {
  const rest = app.slice(app.indexOf(name))
  return rest.slice(0, rest.indexOf('\n}\n'))
}

test('a run is refused when disabled, and confirmed natively before anything starts', () => {
  const start = main.indexOf("handle('adapter:runCommand'")
  const body = main.slice(start, main.indexOf('\n})\n', start))
  assert.match(body, /payload\.commandName === 'run'/)
  const run = body.slice(body.indexOf("payload.commandName === 'run'"))
  assert.match(run, /policy\.runDisabled/)
  assert.match(run, /confirmNative\(event, \{[\s\S]*?payload\.request\.command/)
  assert.match(run, /runDeclinedResult\(\)/)
  assert.ok(body.indexOf("payload.commandName === 'run'") < body.indexOf('runWithHandle'), 'confirmed before a run handle exists')
})

test('capabilities tell the page whether Run & record is available', () => {
  assert.match(main, /handle\('app:capabilities', \(\) => \(\{ run: !policy\.runDisabled \}\)\)/)
  assert.match(preload, /getCapabilities: \(\) => ipcRenderer\.invoke\('app:capabilities'\)/)
})

test('Run & record has its own tool tile after History, hidden until the app says running is allowed', () => {
  const nav = html.slice(html.indexOf('aria-label="Project"'), html.indexOf('class="tools-panels"'))
  const order = [...nav.matchAll(/data-nav-target="([^"]+)"/g)].map((match) => match[1])
  assert.deepEqual(order, ['project-home', 'files-panel', 'sync-data-section', 'time-machine-zone', 'run-record-section', 'project-health-panel', 'project-setup-zone'])
  assert.match(nav, /id="project-nav-tile-run"[^>]*aria-controls="run-record-section"[^>]*\bhidden\b/)
  assert.match(app, /api\.getCapabilities\(\)\.then\(\(capabilities\) => \{\s*elements\.projectNavTileRun\.hidden = !capabilities\.run/)
})

test('the form sits in its own panel: no popup, and nothing about running left in History', () => {
  const panel = html.slice(html.indexOf('id="run-record-section"'))
  const form = panel.slice(0, panel.indexOf('</section>'))
  assert.match(html, /id="run-record-section"[^>]*role="tabpanel"[^>]*hidden/)
  for (const id of ['run-form', 'run-command', 'run-inputs', 'run-outputs', 'run-message', 'run-hint', 'run-submit']) {
    assert.match(form, new RegExp(`id="${id}"`), id)
  }
  assert.doesNotMatch(html, /id="(open-run|run-overlay|run-cancel)"/)
  assert.doesNotMatch(app, /runOverlay|openRunButton|runFocus/)
})

const submit = () => fnBody("elements.runForm.addEventListener('submit'")

test('submitting runs through the shared workflow with the parsed fields, then empties the form and refreshes History', () => {
  const body = submit()
  assert.match(body, /runWorkflowCommand\(\s*'run',/)
  assert.match(body, /inputs: linesOf\(elements\.runInputs\.value\)/)
  assert.match(body, /outputs: linesOf\(elements\.runOutputs\.value\)/)
  assert.match(body, /if \(result\?\.ok\) \{\s*resetRunForm\(\)\s*await refreshTimeMachineHistory\(projectPath\)/)
  assert.equal(body.split('resetRunForm()').length, 2, 'a failed, declined or blocked run keeps what was typed')
})

test('the running strip and its Cancel button are brought into view as the run starts', () => {
  const body = submit()
  assert.ok(body.indexOf('runWorkflowCommand(') < body.indexOf('elements.runningCommands.scrollIntoView('), 'after the strip is drawn')
  assert.ok(body.indexOf('elements.runningCommands.scrollIntoView(') < body.indexOf('await running'), 'before the run is awaited')
})

test('Run follows the live project status and stays off for unsaved changes, a running run or a changing folder', () => {
  const gating = fnBody('function updateRunGating')
  assert.match(gating, /clean: state\.workingTreeSnapshot\?\.clean/)
  assert.match(gating, /busy: state\.pendingCommands\.has\('run'\) \|\| state\.switching \|\| Boolean\(state\.pendingView\)/)
  assert.match(fnBody('function updateSaveButtonState'), /syncRunForm\(\)\s*updateRunGating\(\)/)
})

test('what was typed for one project is never shown or run for another', () => {
  assert.match(fnBody('function syncRunForm'), /elements\.commandProjectPath\.value[\s\S]*resetRunForm\(\)/)
  assert.ok(fnBody("elements.runForm.addEventListener('input'").includes('state.runFormProject = '), 'the form remembers its project')
  const body = submit()
  assert.ok(body.indexOf('syncRunForm()') < body.indexOf('readProjectPath()'), 'checked before anything is read from the form')
})

test('a run is labelled Run', () => {
  assert.match(fnBody('function actionLabel'), /commandName === 'run'\) \{\s*return 'Run'/)
})

test('History shows a recorded command with its braces as typed', () => {
  assert.match(app, /displayCommand\(run\.cmd\)/)
})

test('the request is validated before the person is asked, and the dialog shows everything that will run', () => {
  const start = main.indexOf("handle('adapter:runCommand'")
  const body = main.slice(start, main.indexOf('\n})\n', start))
  const run = body.slice(body.indexOf("payload.commandName === 'run'"))
  assert.ok(run.indexOf("assertCommandRequest('run', payload.request)") < run.indexOf('confirmNative('), 'validated, then asked')
  assert.match(main, /import \{[^}]*assertCommandRequest[^}]*\} from '\.\.\/datalad\/schema\.js'/)
  assert.match(run, /payload\.request\.inputs/)
  assert.match(run, /payload\.request\.outputs/)
  assert.match(run, /command\.length\} characters/)
})

test('the project the form was typed for is known before the page first updates its buttons', () => {
  // updateSaveButtonState runs while app.js is still loading: a later `let` would throw there and stop the page.
  const declared = app.indexOf("runFormProject: ''")
  assert.ok(declared > -1 && declared < app.indexOf('\nupdateSaveButtonState()\n'))
  assert.match(fnBody('function syncRunForm'), /state\.runFormProject/)
})
