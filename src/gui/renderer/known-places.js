// Places a remote can be picked from with one click. The address is built from the dataset number only.
import { openNeuroRepoAddressFromId } from './openneuro-url.js'

export const KNOWN_PLACES = Object.freeze([
  Object.freeze({ id: 'openneuro', label: 'OpenNeuro', idLabel: 'Dataset number', idExample: 'ds000001', defaultAccess: 'read' })
])

export function placeAddress(placeId, datasetId) {
  return placeId === 'openneuro' ? openNeuroRepoAddressFromId(datasetId) : null
}

export function accessChoices(_place) {
  return [
    { value: 'read', label: 'Only download (read)' },
    { value: 'write', label: 'Download and send my saves (read and write)' }
  ]
}
