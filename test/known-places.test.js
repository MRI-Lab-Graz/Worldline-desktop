import test from 'node:test'
import assert from 'node:assert/strict'
import { KNOWN_PLACES, placeAddress, accessChoices } from '../src/gui/renderer/known-places.js'
import { openNeuroRepoAddressFromId } from '../src/gui/renderer/openneuro-url.js'

test('ds000001 builds the OpenNeuro address', () => {
  assert.equal(placeAddress('openneuro', 'ds000001'), 'https://github.com/OpenNeuroDatasets/ds000001')
  assert.equal(openNeuroRepoAddressFromId('ds000001'), 'https://github.com/OpenNeuroDatasets/ds000001')
})

test('DS000001 is accepted and lower-cased', () => {
  assert.equal(placeAddress('openneuro', 'DS000001'), 'https://github.com/OpenNeuroDatasets/ds000001')
})

test('ds1, ds0000012, ds000001/../x, a full URL and an empty string give null', () => {
  for (const bad of ['ds1', 'ds0000012', 'ds000001/../x', 'https://openneuro.org/datasets/ds000001', 'https://github.com/OpenNeuroDatasets/ds000001',
    '', '  ds000001  x', 'ds00000١', 'ds000001\n', ' ds000001', undefined, null, 1]) {
    assert.equal(placeAddress('openneuro', bad), null, String(bad))
    assert.equal(openNeuroRepoAddressFromId(bad), null, String(bad))
  }
})

test('an unknown place gives null', () => {
  assert.equal(placeAddress('github', 'ds000001'), null)
  assert.equal(placeAddress('__proto__', 'ds000001'), null)
})

test('default access for OpenNeuro is read, and the choices say it in plain words', () => {
  const place = KNOWN_PLACES.find((p) => p.id === 'openneuro')
  assert.deepEqual({ ...place }, { id: 'openneuro', label: 'OpenNeuro', idLabel: 'Dataset number', idExample: 'ds000001', defaultAccess: 'read' })
  assert.deepEqual(accessChoices(place), [
    { value: 'read', label: 'Only download (read)' },
    { value: 'write', label: 'Download and send my saves (read and write)' }
  ])
})

test('the list of places cannot be changed', () => {
  assert.ok(Object.isFrozen(KNOWN_PLACES))
  assert.ok(KNOWN_PLACES.every(Object.isFrozen))
})

// The quick choice is written out in index.html (its ids are used by the page script and the tests); this list is the
// one source of its words, so the page must say exactly what is listed here.
import { readFileSync } from 'node:fs'

test('the page shows exactly the places and access choices listed here', () => {
  const html = readFileSync(new URL('../src/gui/renderer/index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const form = html.slice(html.indexOf('<details id="add-remote"'), html.indexOf('</details>', html.indexOf('<details id="add-remote"')))
  const badges = [...form.matchAll(/<button id="add-remote-place-([\w-]+)" class="[^"]*" type="button" aria-pressed="false">([^<]*)<\/button>/g)]
  assert.deepEqual(badges.map((m) => ({ id: m[1], label: m[2] })), KNOWN_PLACES.map(({ id, label }) => ({ id, label })))
  for (const place of KNOWN_PLACES) {
    assert.match(form, new RegExp(`<span>${place.idLabel}</span>\\s*<input id="add-remote-dataset-id"[^>]*placeholder="${place.idExample}"`))
    const radios = [...form.matchAll(/<input type="radio" name="add-remote-access" id="add-remote-access-(\w+)" value="(\w+)"( checked)? \/> ([^<]*)<\/label>/g)]
    assert.deepEqual(radios.map((m) => ({ value: m[2], label: m[4].trim() })), accessChoices(place))
    assert.ok(radios.every((m) => m[1] === m[2]), 'each id ends in its value')
    assert.deepEqual(radios.filter((m) => m[3]).map((m) => m[2]), [place.defaultAccess], 'the default is the one ticked')
  }
})
