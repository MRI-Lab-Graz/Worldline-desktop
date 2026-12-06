import test from 'node:test'
import assert from 'node:assert/strict'
import { setupBadge } from '../src/gui/renderer/setup-badge.js'

const report = (...status) => ({ checks: status.map((s, i) => ({ label: `T${i}`, status: s })) })

test('no badge when every basic tool is there', () => {
  assert.deepEqual(setupBadge(report('ok', 'ok', 'ok')), { count: 0, label: 'Setup' })
})

test('the badge counts the missing tools and the button label says so for screen readers', () => {
  assert.deepEqual(setupBadge(report('ok', 'missing', 'missing')), { count: 2, label: 'Setup, 2 tools missing' })
  assert.deepEqual(setupBadge(report('missing', 'ok')), { count: 1, label: 'Setup, 1 tool missing' })
})

test('a failed or odd check shows nothing instead of a wrong number', () => {
  assert.deepEqual(setupBadge(undefined), { count: 0, label: 'Setup' })
  assert.deepEqual(setupBadge({}), { count: 0, label: 'Setup' })
})

import { startNotice } from '../src/gui/renderer/setup-badge.js'
const ok = { toolsMissing: 0, validatorReady: true, projectIsBidsOrPrism: false, identityComplete: true }

test('nothing missing gives null', () => {
  assert.equal(startNotice(ok), null)
})

test('unknown (check not finished) gives null', () => {
  assert.equal(startNotice({ ...ok, toolsMissing: undefined, validatorReady: undefined, projectIsBidsOrPrism: true }), null)
  assert.equal(startNotice({ ...ok, validatorReady: undefined, projectIsBidsOrPrism: true }), null)
})

test('a missing tool says so in plain words with action open-setup-tools', () => {
  const n = startNotice({ ...ok, toolsMissing: 1 })
  assert.equal(n.action, 'open-setup-tools')
  assert.match(n.text, /missing on this computer/)
  assert.match(startNotice({ ...ok, toolsMissing: 2 }).text, /2 tools/)
})

test('a BIDS or PRISM project without the data checker offers install-validator', () => {
  const n = startNotice({ ...ok, validatorReady: false, projectIsBidsOrPrism: true })
  assert.equal(n.action, 'install-validator')
  assert.match(n.text, /data checker is not installed/)
})

test('a plain project without the data checker gives null', () => {
  assert.equal(startNotice({ ...ok, validatorReady: false }), null)
})

test('a missing tool comes first, and an unset identity is left to its own dialog', () => {
  assert.equal(startNotice({ ...ok, toolsMissing: 1, validatorReady: false, projectIsBidsOrPrism: true }).action, 'open-setup-tools')
  assert.equal(startNotice({ ...ok, toolsMissing: 1, identityComplete: false }), null)
})

import { readFileSync } from 'node:fs'
const html = readFileSync(new URL('../src/gui/renderer/index.html', import.meta.url), 'utf8')
const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8')

test('the notice is a polite status line with a real button, and the install only runs from a click', () => {
  assert.match(html, /<p id="start-notice"[^>]*role="status"[^>]*hidden/)
  assert.match(html, /<button id="start-notice-button" type="button"/)
  assert.equal(app.split('prismEnvInstall.click()').length - 1, 1, 'the install is started in exactly one place')
  assert.match(app, /startNoticeButton\.addEventListener\('click'[\s\S]{0,400}prismEnvInstall\.click\(\)/)
})

const body = (name) => app.slice(app.indexOf(name), app.indexOf('\n}\n', app.indexOf(name)))

test('a second click while the data checker installs is ignored, and the notice says it is installing', () => {
  const handler = app.slice(app.indexOf("elements.prismEnvInstall.addEventListener('click'"), app.indexOf("elements.environmentOutput.addEventListener('click'"))
  assert.match(handler, /if \(state\.installingValidator\) return/)
  assert.match(handler, /state\.installingValidator = true/)
  assert.match(handler, /finally \{[\s\S]*state\.installingValidator = false[\s\S]*renderStartNotice\(\)/)
  assert.match(body('function renderStartNotice'), /installingValidator[\s\S]*disabled/)
})

test('the notice is cleared when the open project is deleted and after the PRISM inspection', () => {
  const del = app.slice(app.indexOf('if (state.rootProjectPath === target.projectPath) {'))
  assert.match(del.slice(0, del.indexOf('deleteProjectNote.textContent = \'\'')), /renderStartNotice\(\)/)
  assert.match(body('async function refreshPrismInspect'), /renderStartNotice\(\)/)
})
