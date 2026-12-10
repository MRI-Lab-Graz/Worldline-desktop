import test from 'node:test'
import assert from 'node:assert/strict'
import { nextTabIndex, saveTabMarker, keepTabOrientation } from '../src/gui/renderer/tab-keys.js'

const none = [false, false, false, false]

test('arrow keys move to the next or previous tab and wrap around', () => {
  assert.equal(nextTabIndex(0, 'ArrowDown', none), 1)
  assert.equal(nextTabIndex(0, 'ArrowRight', none), 1)
  assert.equal(nextTabIndex(3, 'ArrowDown', none), 0)
  assert.equal(nextTabIndex(0, 'ArrowUp', none), 3)
  assert.equal(nextTabIndex(2, 'ArrowLeft', none), 1)
})

test('Home and End jump to the first and last tab', () => {
  assert.equal(nextTabIndex(2, 'Home', none), 0)
  assert.equal(nextTabIndex(0, 'End', none), 3)
})

test('hidden tabs are skipped', () => {
  const hidden = [false, true, false, true]
  assert.equal(nextTabIndex(0, 'ArrowDown', hidden), 2)
  assert.equal(nextTabIndex(2, 'ArrowDown', hidden), 0)
  assert.equal(nextTabIndex(0, 'ArrowUp', hidden), 2)
  assert.equal(nextTabIndex(0, 'End', [false, false, true]), 1)
  assert.equal(nextTabIndex(2, 'Home', [true, false, false]), 1)
})

test('other keys are not handled', () => {
  assert.equal(nextTabIndex(0, 'Enter', none), -1)
  assert.equal(nextTabIndex(0, 'a', none), -1)
})

test('the Save tab is marked while a merge is open or saves are unsent, in plain words', () => {
  assert.equal(saveTabMarker({ mergeInProgress: false, unsent: false }), null)
  assert.deepEqual(saveTabMarker({ mergeInProgress: true, unsent: false }), { show: true, label: 'Merge in progress' })
  assert.deepEqual(saveTabMarker({ mergeInProgress: false, unsent: true }), { show: true, label: 'Saves not sent yet' })
  assert.deepEqual(saveTabMarker({ mergeInProgress: true, unsent: true }), { show: true, label: 'Merge in progress and saves not sent yet' })
  assert.equal(saveTabMarker({}), null)
})

test('the tab list says vertical, and horizontal while the tabs are a row (and follows the window)', () => {
  const list = { attrs: {}, setAttribute(name, value) { this.attrs[name] = value } }
  const listeners = []
  const query = { matches: false, addEventListener: (type, fn) => listeners.push([type, fn]) }
  keepTabOrientation(list, query)
  assert.equal(list.attrs['aria-orientation'], 'vertical')
  query.matches = true
  assert.deepEqual(listeners.map(([type]) => type), ['change'])
  listeners[0][1](query)
  assert.equal(list.attrs['aria-orientation'], 'horizontal')
  query.matches = false
  listeners[0][1](query)
  assert.equal(list.attrs['aria-orientation'], 'vertical')
})
