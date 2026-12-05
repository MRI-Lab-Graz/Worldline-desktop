import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(`../src/gui/${path}`, import.meta.url), 'utf8')

test('the panel keeps only the newest lines', async () => {
  const { appendLog } = await import('../src/gui/renderer/command-log.js')
  const kept = []
  assert.equal(appendLog(kept, ['a', 'b'], 3), 'a\nb')
  assert.equal(appendLog(kept, ['c', 'd'], 3), 'b\nc\nd')
})

test('the log is off by default, read-only and written as text', () => {
  const html = read('renderer/index.html')
  const toggle = /<input[^>]*id="command-log-toggle"[^>]*>/.exec(html)?.[0]
  assert.ok(toggle && !/\bchecked\b/.test(toggle), String(toggle))
  assert.match(html, /<details id="command-log"[^>]*hidden/)
  assert.doesNotMatch(/<details id="command-log"[\s\S]*?<\/details>/.exec(html)[0], /<input|<textarea|contenteditable/)
  const app = read('renderer/app.js')
  assert.match(app, /commandLogOutput\.textContent = /)
  assert.doesNotMatch(app, /commandLogOutput\.innerHTML/)
})

test('the log sits at the very bottom of the page, under raw data and analyses alike', () => {
  const html = read('renderer/index.html').replace(/\r\n/g, '\n')
  assert.match(html, /<pre id="command-log-output"[^>]*><\/pre>\n\s*<\/details>\n\s*<\/div>\n\n\s*<div id="identity-overlay"/)
})

test('actions collect the log and send it to the page', () => {
  const main = read('main.js')
  assert.match(main, /withCommandLog\(/)
  assert.match(main, /send\('command:log', /)
  assert.match(read('preload.js'), /onCommandLog:/)
})
