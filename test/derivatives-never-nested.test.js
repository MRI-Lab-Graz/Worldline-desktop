// derivatives/ is never made into a nested dataset, with or without analyses. What exists is left alone.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'

async function study() {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-deriv-'))
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  await writeFile(join(dir, 'dataset_description.json'), '{"Name":"x","BIDSVersion":"1.9.0"}\n')
  for (const name of ['sub-01', 'derivatives', 'sourcedata']) {
    await mkdir(join(dir, name))
    await writeFile(join(dir, name, 'a.txt'), 'a\n')
  }
  return dir
}

test('derivatives is never offered for nesting', async () => {
  const dir = await study()
  const adapter = new DataLadAdapter()
  assert.deepEqual((await adapter.findUnnestedBidsCandidates(dir)).sort(), ['sourcedata', 'sub-01'])
  const found = await adapter.inspectBidsCandidate(dir)
  assert.deepEqual(found.candidateSubpaths.sort(), ['sourcedata', 'sub-01'])
  assert.equal(found.bidsLikely, true)
})

for (const [command, request] of [
  ['nestSubdataset', { relativePath: 'derivatives' }],
  ['nestSubdataset', { relativePath: 'Derivatives. ' }], // how Windows would read the same folder
  ['createSubdataset', { relativePath: 'derivatives' }],
  ['createSubdataset', { relativePath: 'derivatives/fmriprep' }],
  ['createSubdataset', { relativePath: './derivatives\\fmriprep' }]
]) {
  test(`${command} ${request.relativePath} is refused`, async () => {
    const dir = await study()
    const calls = []
    const adapter = new DataLadAdapter({ runner: { run: async (...args) => (calls.push(args), { failed: true, exitCode: 1, stdout: '', stderr: '' }) }, analysisGate: async () => null })
    const result = await adapter.runCommand(command, { projectPath: dir, ...request })
    assert.equal(result.userError?.code, 'DERIVATIVES_NEVER_NESTED')
    assert.match(result.userError.message, /never/)
    assert.deepEqual(calls.filter(([cmd]) => cmd === 'datalad'), [])
  })
}

test('the app neither offers the button for derivatives nor says it nests it', () => {
  const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8')
  const app = read('../src/gui/renderer/app.js')
  assert.match(app, /!isRegisteredSubdataset && !node\.saved && node\.name\.toLowerCase\(\) !== 'derivatives'/)
  for (const text of [app, read('../src/gui/renderer/index.html')]) {
    assert.doesNotMatch(text, /rawdata\/derivatives|<em>derivatives<\/em> and <em>sourcedata/)
  }
  assert.match(read('../src/gui/renderer/index.html'), /<em>derivatives<\/em> is never/)
})
