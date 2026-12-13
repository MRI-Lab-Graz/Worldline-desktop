import test from 'node:test'
import assert from 'node:assert/strict'
import { publishChecklist } from '../src/gui/renderer/publish-check.js'

const ready = { unsaved: 0, hasUpstream: true, ahead: 0, kind: 'flat', check: null, versions: 1, description: null, docs: { readme: true, license: true } }
const item = (health, id) => publishChecklist(health).find((entry) => entry.id === id)

test('everything done: every shown item is ok', () => {
  const list = publishChecklist(ready)
  assert.deepEqual(list.map((entry) => entry.id), ['saved', 'sent', 'version', 'readme', 'license'])
  assert.ok(list.every((entry) => entry.ok && entry.text))
})

test('unsaved changes make "saved" not ok', () => {
  assert.equal(item({ ...ready, unsaved: 3 }, 'saved').ok, false)
  assert.match(item({ ...ready, unsaved: 3 }, 'saved').text, /3 changes/)
  assert.equal(item({ ...ready, unsaved: null }, 'saved').ok, false) // not known is never ok
})

test('saves not sent, or no remote, make "sent" not ok', () => {
  assert.equal(item({ ...ready, ahead: 2 }, 'sent').ok, false)
  assert.equal(item({ ...ready, ahead: null }, 'sent').ok, false)
  assert.equal(item({ ...ready, hasUpstream: false }, 'sent').ok, false)
})

test('BIDS project with problems makes "valid" not ok; plain project hides the item', () => {
  assert.equal(item({ ...ready, kind: 'bids', check: { verdict: 'invalid' } }, 'valid').ok, false)
  assert.equal(item({ ...ready, kind: 'bids', check: { verdict: 'valid' } }, 'valid').ok, true)
  assert.equal(item({ ...ready, kind: 'prism', check: null }, 'valid').ok, false) // not checked is never ok
  assert.equal(item({ ...ready, kind: 'flat', check: { verdict: 'invalid' } }, 'valid'), undefined)
})

test('no marked version makes "version" not ok', () => {
  assert.equal(item({ ...ready, versions: 0 }, 'version').ok, false)
  assert.equal(item({ ...ready, versions: null }, 'version').ok, false)
})

test('dataset_description without License makes "license" not ok; no file leaves it to the LICENSE file', () => {
  assert.equal(item({ ...ready, description: {} }, 'license').ok, false)
  assert.equal(item({ ...ready, description: { License: 'CC0', Authors: [] } }, 'license').ok, false)
  assert.match(item({ ...ready, description: { License: 'CC0', Authors: [] } }, 'license').text, /author/i)
  assert.equal(item({ ...ready, description: { License: 'CC0', Authors: ['A. Name'] } }, 'license').ok, true)
})

test('nothing is ok when there is no snapshot', () => {
  assert.ok(publishChecklist(null).every((entry) => !entry.ok))
})

test('an unreadable dataset_description.json says so, not "no license"', () => {
  const entry = item({ ...ready, description: { unreadable: true } }, 'license')
  assert.equal(entry.ok, false)
  assert.match(entry.text, /Could not read dataset_description\.json/)
  assert.doesNotMatch(entry.text, /No license/)
})

test('every project is reminded about a README', () => {
  for (const kind of ['flat', 'bids', 'prism']) {
    const missing = item({ ...ready, kind, docs: { readme: false, license: true } }, 'readme')
    assert.equal(missing.ok, false)
    assert.equal(missing.text, 'No README file yet. Add one that says what the data is.')
    assert.equal(item({ ...ready, kind }, 'readme').ok, true)
  }
})

test('without dataset_description.json the license is a LICENSE file', () => {
  assert.equal(item(ready, 'license').ok, true)
  const missing = item({ ...ready, docs: { readme: true, license: false } }, 'license')
  assert.equal(missing.ok, false)
  assert.equal(missing.text, 'No license file. Add one so others know what they may do with the data.')
})

test('with dataset_description.json the License and Authors there still decide, not a LICENSE file', () => {
  const described = { ...ready, kind: 'bids', description: { Authors: ['A'] }, docs: { readme: true, license: true } }
  assert.equal(item(described, 'license').ok, false)
  assert.match(item(described, 'license').text, /No license is named/)
})

test('a top folder that could not be read is never ok', () => {
  for (const docs of [null, undefined]) {
    assert.equal(item({ ...ready, docs }, 'readme').ok, false)
    assert.equal(item({ ...ready, docs }, 'license').ok, false)
    assert.match(item({ ...ready, docs }, 'readme').text, /^Not checked yet/)
  }
})
