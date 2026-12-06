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
