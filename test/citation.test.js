import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// Zenodo and GitHub's "Cite this repository" read CITATION.cff; a Zenodo record cannot be changed by a later release.
const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('CITATION.cff names the author with ORCID, the licence and the version being released', () => {
  const cff = read('CITATION.cff')
  const pkg = JSON.parse(read('package.json'))
  for (const line of ['cff-version: 1.2.0', 'title: Worldline Desktop', 'type: software', 'license: MIT', `version: ${pkg.version}`]) {
    assert.ok(cff.split('\n').includes(line), line)
  }
  assert.match(cff, /family-names: Koschutnig\n\s+given-names: Karl\n\s+orcid: "https:\/\/orcid\.org\/0000-0001-6234-0498"/)
  assert.match(cff, /^date-released: "\d{4}-\d{2}-\d{2}"$/m)
  assert.match(cff, /^repository-code: "https:\/\/github\.com\/MRI-Lab-Graz\/Worldline-desktop"$/m)
})

// Zenodo takes .zenodo.json instead of CITATION.cff for its record, so the two must say the same.
test('.zenodo.json agrees with CITATION.cff and links the documentation', () => {
  const zenodo = JSON.parse(read('.zenodo.json'))
  const cff = read('CITATION.cff')
  assert.equal(zenodo.title, 'Worldline Desktop')
  assert.equal(zenodo.upload_type, 'software')
  assert.equal(zenodo.access_right, 'open')
  assert.equal(zenodo.license, 'MIT')
  assert.deepEqual(zenodo.creators, [{ name: 'Koschutnig, Karl', orcid: '0000-0001-6234-0498', affiliation: 'University of Graz' }])
  assert.ok(cff.includes(zenodo.creators[0].orcid) && cff.includes(zenodo.creators[0].affiliation))
  const docs = 'https://worldline-desktop.readthedocs.io/'
  assert.deepEqual(zenodo.related_identifiers, [{ identifier: docs, relation: 'isDocumentedBy', scheme: 'url', resource_type: 'publication-softwaredocumentation' }])
  assert.ok(zenodo.description.includes(`href="${docs}"`), 'also clickable in the description')
  assert.match(cff, /^url: "https:\/\/worldline-desktop\.readthedocs\.io\/"$/m)
})
