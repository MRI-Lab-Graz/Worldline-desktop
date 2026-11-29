import test from 'node:test'
import assert from 'node:assert/strict'
import { createCalmText, describeActivity } from '../src/gui/renderer/run-activity.js'

test('tool output is put into plain words', () => {
  const cases = {
    '[INFO] Determine push target': 'Checking what needs to be sent',
    '[INFO] Push refspecs': 'Sending your saves',
    'publish(ok): sub-01 (dataset) [refs/heads/main->origin]': 'Sending your saves',
    '[INFO] Transfer data': 'Sending data files',
    'copy(ok): a.nii (file) [to origin...]': 'Sending data files',
    'Enumerating objects: 5, done.': 'Preparing',
    'Receiving objects:  40% (2/5)': 'Downloading',
    'get(ok): a.nii (file) [from origin...]': 'Downloading data files',
    '[INFO] Fetching updates for Dataset(/x)': 'Looking for new saves',
    'merge(ok): . (dataset)': 'Adding the new saves to your project',
    '[INFO] Attempting to clone from x to y': 'Downloading the project',
    'add(ok): a.txt (file)': 'Saving your files',
    'Nested 3 of 16: sub-03': 'Preparing folder 3 of 16'
  }
  for (const [line, text] of Object.entries(cases)) assert.equal(describeActivity(line), text, line)
})

test('a line we have no words for is not shown', () => {
  assert.equal(describeActivity('[DEBUG] something internal'), '')
  assert.equal(describeActivity(''), '')
})

test('each text stays long enough to be read, then the newest one follows', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const shown = []
  const calm = createCalmText((text) => shown.push(text), 2500)
  calm.push('first')
  calm.push('second')
  calm.push('third')
  assert.deepEqual(shown, ['first'])
  t.mock.timers.tick(2499)
  assert.deepEqual(shown, ['first'])
  t.mock.timers.tick(1)
  assert.deepEqual(shown, ['first', 'third'])
  t.mock.timers.tick(2500)
  calm.push('fourth')
  assert.deepEqual(shown, ['first', 'third', 'fourth'])
})

test('a text that came back before its turn does not flicker, and stop drops what waits', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout', 'Date'] })
  const shown = []
  const calm = createCalmText((text) => shown.push(text), 2500)
  calm.push('a')
  calm.push('b')
  calm.push('a')
  t.mock.timers.tick(2500)
  assert.deepEqual(shown, ['a'])
  calm.push('b')
  calm.push('c')
  calm.stop()
  t.mock.timers.tick(5000)
  assert.deepEqual(shown, ['a', 'b'])
})

test('the plain words are not set in the code font', async () => {
  const { readFileSync } = await import('node:fs')
  const css = readFileSync(new URL('../src/gui/renderer/styles.css', import.meta.url), 'utf8')
  assert.doesNotMatch(/\.running-line \{[^}]*\}/.exec(css)[0], /--mono/)
})
