import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// datalad push without --to has to guess the target and could not on Windows ("No push target given"),
// so the push never succeeded and the versions were never sent. The app knows the remote: it says so.
test('Publish pushes to the project\'s named remote instead of letting datalad guess', () => {
  const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const handler = app.slice(app.indexOf('elements.publishProjectButton.addEventListener'))
  const push = handler.indexOf("runWorkflowCommand('push'")
  const name = handler.indexOf('remoteNameForProject(')
  assert.ok(name !== -1 && name < push, 'the remote is looked up before the push')
  assert.match(handler.slice(push, push + 120), /\{ projectPath, remoteName \}/)
})

test('Send sets up the server folders of nested subjects before it pushes, and a failure never blocks the push', () => {
  const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const handler = app.slice(app.indexOf('elements.publishProjectButton.addEventListener'))
  const call = handler.indexOf('await prepareServerFolders(projectPath, remoteName, elements.publishProjectButton)')
  const push = handler.indexOf("runWorkflowCommand('push'")
  assert.ok(call !== -1 && call < push, 'subject folders first, then the push')
  const fn = app.slice(app.indexOf('async function prepareServerFolders'), app.indexOf('async function finishSend'))
  const prepare = fn.indexOf('api.prepareSubjectRemotes(projectPath, remoteName, favorites.map((f) => f.address))')
  assert.ok(prepare !== -1)
  assert.match(fn.slice(Math.max(0, prepare - 80), prepare), /try \{/)
  assert.match(fn.slice(prepare), /catch/)
  const preload = readFileSync(new URL('../src/gui/preload.js', import.meta.url), 'utf8')
  assert.match(preload, /prepareSubjectRemotes: \(projectPath, remoteName, favorites\) =>\s*ipcRenderer\.invoke\('adapter:prepareSubjectRemotes', \{ projectPath, remoteName, favorites \}\)/)
})

test('the server-folder message is set after the push (its own status line would hide it) and the button is busy meanwhile', () => {
  const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const fn = app.slice(app.indexOf('async function prepareServerFolders'), app.indexOf('async function finishSend'))
  const busyOn = fn.indexOf("setButtonBusy(button, true, 'Checking the server folders…')")
  const prepare = fn.indexOf('api.prepareSubjectRemotes(')
  const busyOff = fn.indexOf('setButtonBusy(button, false)')
  assert.ok(busyOn !== -1 && busyOn < prepare && prepare < busyOff, 'busy during the prep, released at its end')
  assert.doesNotMatch(fn, /setLastActionState/)
  const handler = app.slice(app.indexOf('elements.publishProjectButton.addEventListener'))
  assert.ok(handler.indexOf("runWorkflowCommand('push'") < handler.indexOf('await finishSend('), 'the prep sentence is shown after the push returns')
})

test('the server-folder note is shown only when the push worked, so a failed send never reads as a success', () => {
  const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const handler = app.slice(app.indexOf('elements.publishProjectButton.addEventListener'))
  const push = handler.indexOf("runWorkflowCommand('push'")
  assert.match(handler.slice(push), /if \(prepNote && result\?\.ok === true\) setLastActionState\(prepNote\.text, prepNote\.tone\)/)
  assert.equal(handler.split('setLastActionState(prepNote.text').length, 2, 'the note has one place only')
  assert.ok(handler.includes('`${failText} Sending your saves carried on without it.`'), 'refused-only sentence')
})
