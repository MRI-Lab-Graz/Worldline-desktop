import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (path) => readFile(new URL(`../${path}`, import.meta.url), 'utf8')

test('the Setup card and the install guide say that BIDS is checked too, with no extra install', async () => {
  assert.match(await read('src/gui/renderer/index.html'), /follows the PRISM and BIDS structure/)
  const guide = await read('docs/install.md')
  assert.match(guide, /BIDS projects\*\* \(a `dataset_description\.json`/)
  assert.match(guide, /no extra install/i)
})

test('SECURITY.md says the BIDS validator ships inside the hash-locked environment', async () => {
  const sec = await read('SECURITY.md')
  assert.match(sec, /bids-validator-deno/)
})

test('the changelog lists the gate fix and BIDS checking', async () => {
  const log = await read('CHANGELOG.md')
  assert.match(log, /BIDS projects are now checked before every save/)
})

test('the docs say Save always works and Send needs valid data, and that it is not a security control', async () => {
  const sec = await read('SECURITY.md')
  assert.match(sec, /Send check is a data-quality check, not a security control/)
  assert.match(sec, /Save always saves/)
  assert.match(sec, /sendAfter/)
  assert.match(sec, /pre-receive/)
  assert.match(await read('CHANGELOG.md'), /Save always works/)
  assert.match(await read('README.md'), /Not ready to send yet/)
  const guide = await read('docs/install.md')
  assert.match(guide, /Save always works/)
  assert.doesNotMatch(guide, /Save only goes through when/)
  assert.doesNotMatch(await read('docs/tutorials/01-first-checkpoint.md'), /holds the save back/)
  assert.doesNotMatch(await read('docs/product/researcher-workflow.md'), /Save in a PRISM project only/)
})
