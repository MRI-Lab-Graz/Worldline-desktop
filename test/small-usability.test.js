import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { loadAppFunctions } from './helpers-app-fns.js'
import { escapeHtml } from '../src/gui/renderer/escape-html.js'

const read = (name) => readFileSync(new URL(`../src/gui/renderer/${name}`, import.meta.url), 'utf8')
const html = read('index.html')
const css = read('styles.css')

test('with nothing to report, the "Last action" chip is not shown', () => {
  assert.match(html, /<span id="last-action-state" class="state-pill state-idle"><\/span>/)
  assert.match(css, /\.strip-state-group:has\(#last-action-state:empty\)\s*\{\s*display:\s*none/)
})

test('"Last saved" is written in the normal font', () => {
  assert.doesNotMatch(css.match(/^\.hero-meta \{[^}]*\}/m)[0], /font-family/)
})

test('a History row shows the date and time beside the age', () => {
  const timestamp = Math.floor(Date.now() / 1000) - 3 * 86400
  const elements = { timeMachineHistoryOutput: {}, timeMachineLoadMoreButton: {} }
  loadAppFunctions(['renderTimeMachineHistory'], {
    state: { timeMachineCommits: [{ timestamp, commitHash: 'abc', subject: 'x', author: 'A' }] },
    elements, escapeHtml, formatAge: () => '3 days ago', isRunCommit: () => false, historyText: (t) => t
  }).renderTimeMachineHistory()
  const exact = new Date(timestamp * 1000).toLocaleString(undefined, { dateStyle: 'medium', timeStyle: 'short' })
  assert.ok(elements.timeMachineHistoryOutput.innerHTML.includes(`3 days ago · ${escapeHtml(exact)}<`))
})

test('the History text does not talk about branches', () => {
  const zone = html.slice(html.indexOf('id="time-machine-zone"'), html.indexOf('id="tm-history-title"'))
  assert.doesNotMatch(zone, /branch from/)
})
