import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { messageBody, saveMessage } from '../src/gui/renderer/message-suggestion.js'
import { isSaveShortcut } from '../src/gui/renderer/save-shortcut.js'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const html = read('src/gui/renderer/index.html')
const app = read('src/gui/renderer/app.js')

test('without more notes the save message is the one line alone', () => {
  assert.equal(saveMessage(' Add notes ', ''), 'Add notes')
  assert.equal(saveMessage('Add notes', '  \n '), 'Add notes')
})

test('more notes follow the one line after an empty line', () => {
  assert.equal(saveMessage('Add notes', 'Why:\r\nthe pilot changed.\n'), 'Add notes\n\nWhy:\nthe pilot changed.')
})

test('notes never stand in for the one line', () => {
  assert.equal(saveMessage('  ', 'only notes'), '')
})

test('History shows the notes without repeating the one line above them', () => {
  assert.equal(messageBody('Add notes\n\nBecause.\n\nAnd more.\n'), 'Because.\n\nAnd more.')
  assert.equal(messageBody('Add notes\r\n'), '')
  assert.equal(messageBody(undefined), '')
  assert.match(app, /messageBody\(details\.message\)/)
})

const key = (over) => ({ key: 's', ctrlKey: false, metaKey: false, altKey: false, shiftKey: false, repeat: false, ...over })

test('Ctrl+S and Cmd+S are the Save shortcut', () => {
  assert.equal(isSaveShortcut(key({ ctrlKey: true })), true)
  assert.equal(isSaveShortcut(key({ metaKey: true })), true)
  assert.equal(isSaveShortcut(key({ ctrlKey: true, key: 'S' })), true) // Caps Lock
})

test('plain s, AltGr+S, Shift and a held key do not save', () => {
  assert.equal(isSaveShortcut(key({})), false)
  assert.equal(isSaveShortcut(key({ ctrlKey: true, altKey: true })), false) // AltGr on Windows keyboards
  assert.equal(isSaveShortcut(key({ ctrlKey: true, shiftKey: true })), false)
  assert.equal(isSaveShortcut(key({ ctrlKey: true, repeat: true })), false)
})

test('the notes box is optional, limited in length (Windows command lines are) and sits above Save', () => {
  const box = /<textarea id="message-details"[^>]*>/.exec(html)?.[0] ?? ''
  assert.match(box, /maxlength="4000"/)
  assert.ok(html.indexOf('id="message-details"') < html.indexOf('id="save-project"'))
  assert.match(html, /More notes \(optional\)/)
})

test('Use suggestion sits beside the one line, and the grey text reads as an example', () => {
  const row = html.slice(html.indexOf('id="save-step-message"'), html.indexOf('id="message-details"'))
  assert.match(row, /id="use-suggestion"/)
  assert.match(app, /`For example: \$\{suggestion\}`/)
})

test('the start screen lists recent projects itself, not inside Open Project', () => {
  const start = html.slice(html.indexOf('id="onboarding-group"'), html.indexOf('class="onboarding-picker'))
  assert.match(start, /id="recent-projects-output"/)
  assert.match(start, /id="clear-recent-projects"/)
})
