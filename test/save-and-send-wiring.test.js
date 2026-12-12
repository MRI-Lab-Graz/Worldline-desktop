// The Save card: its two buttons follow what is open, a save that checks the data shows the blurred "busy" window with
// Stop, and a save that sends goes through the main process, which alone carries the verdict from the Save to the Send.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const html = read('src/gui/renderer/index.html')
const app = read('src/gui/renderer/app.js')
const preload = read('src/gui/preload.js')
const handler = app.slice(app.indexOf('async function saveProject('), app.indexOf("elements.verifyDataButton.addEventListener('click'"))

test('the Save card has a second button for saving on this computer only, hidden until there is a server', () => {
  assert.match(html, /id="save-local-project"[^>]*\shidden/)
  assert.match(app, /saveButtonLabels\(\{ kind: [^}]*hasRemote/)
  assert.match(app, /saveLocalButton\.hidden = !labels\.secondary/)
})

test('both buttons save through one function; only the main one sends, and only with a server', () => {
  assert.match(app, /saveProjectButton\.addEventListener\('click', \(\) => saveProject\(\{ send: true \}\)\)/)
  assert.match(app, /saveLocalButton\.addEventListener\('click', \(\) => saveProject\(\{ send: false \}\)\)/)
  assert.match(handler, /remoteNameForProject\(state\.projectHealthSnapshot, projectPath\)/)
  assert.match(handler, /sendAfter: true, remoteName/)
})

test('a save that checks the data shows the shared busy window, says what it is doing, and hides it in a finally', () => {
  assert.ok(handler.includes("showGlobalBusyOverlay('Checking your data…')"))
  assert.match(handler, /finally \{[\s\S]*if \(overlay\) hideGlobalBusyOverlay\(\)/)
  assert.match(app, /'sending'[\s\S]{0,80}Sending…/)
  assert.match(app, /updateGlobalBusyOverlay\(/)
})

test('the page never says "already valid": the request has no verdict field', () => {
  assert.doesNotMatch(handler, /verdict/)
  assert.doesNotMatch(preload, /verdict/)
})

test('Ctrl/Cmd+Enter still clicks the main button', () => {
  assert.match(app, /elements\.saveProjectButton\.offsetParent[\s\S]{0,120}elements\.saveProjectButton\.click\(\)/)
})
