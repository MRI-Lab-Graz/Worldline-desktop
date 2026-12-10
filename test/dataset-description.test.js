import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir, symlink } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { skipUnlessSymlinks } from './helpers-symlink.js'

const adapter = new DataLadAdapter({ runner: { run: async () => ({ failed: true }) } })
const folder = () => mkdtemp(join(tmpdir(), 'dlad-desc-'))

test('readDatasetDescription answers null when there is no file', async () => {
  assert.equal(await adapter.readDatasetDescription(await folder()), null)
})

test('readDatasetDescription returns only License and Authors', async () => {
  const dir = await folder()
  await writeFile(join(dir, 'dataset_description.json'), JSON.stringify({ Name: 'x', License: 'CC0', Authors: ['A'], Secret: 'no' }))
  assert.deepEqual(await adapter.readDatasetDescription(dir), { License: 'CC0', Authors: ['A'] })
})

test('a file that is not valid JSON, too big, a folder counts as present but empty or absent, never followed', async () => {
  const bad = await folder()
  await writeFile(join(bad, 'dataset_description.json'), '{nope')
  assert.deepEqual(await adapter.readDatasetDescription(bad), { unreadable: true })
  const big = await folder()
  await writeFile(join(big, 'dataset_description.json'), ' '.repeat(2 * 1024 * 1024))
  assert.deepEqual(await adapter.readDatasetDescription(big), { unreadable: true })
  const dir = await folder()
  await mkdir(join(dir, 'dataset_description.json'))
  assert.equal(await adapter.readDatasetDescription(dir), null)
})

test('a link there counts as no file, and is not followed', { skip: skipUnlessSymlinks }, async () => {
  const linked = await folder()
  const outside = join(await folder(), 'x.json')
  await writeFile(outside, JSON.stringify({ License: 'CC0', Authors: ['A'] }))
  await symlink(outside, join(linked, 'dataset_description.json'))
  assert.equal(await adapter.readDatasetDescription(linked), null)
})

test('a file saved with a UTF-8 BOM (Windows Notepad) is still read', async () => {
  const dir = await folder()
  await writeFile(join(dir, 'dataset_description.json'), '\ufeff' + JSON.stringify({ License: 'CC0', Authors: ['A'] }))
  assert.deepEqual(await adapter.readDatasetDescription(dir), { License: 'CC0', Authors: ['A'] })
})
