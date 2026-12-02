// Real git and the real runner: the closed state is what the last saved project.json says.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { isLockedPath, rawDataClosed } from '../src/datalad/closed-raw.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const runner = new ProcessRunner()

async function makeRepo(projectJson) {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-closed-'))
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'ana@example.org')
  git('config', 'user.name', 'Ana')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.autocrlf', 'false')
  if (projectJson !== undefined) {
    await writeFile(join(dir, 'project.json'), projectJson)
    git('add', '--', 'project.json')
    git('commit', '-qm', 'project')
  }
  return { dir, git }
}
const status = (value) => JSON.stringify({ RawData: { Status: value } })

const cases = [
  ['closed', status('closed'), true],
  ['open', status('open'), false],
  ['Closed', status('Closed'), false],
  ['no key', '{}', false],
  ['array', '[]', false],
  ['invalid JSON', '{"RawData":', false],
  ['no project.json', undefined, false],
  ['5 MiB file', JSON.stringify({ pad: 'x'.repeat(5 * 1024 * 1024), RawData: { Status: 'closed' } }), false],
]
for (const [name, json, expected] of cases) {
  test(`rawDataClosed is ${expected} for: ${name}`, async () => {
    const { dir } = await makeRepo(json)
    assert.equal(await rawDataClosed(runner, dir), expected)
  })
}

test('rawDataClosed is false in a repository with no commit', async () => {
  const { dir } = await makeRepo()
  assert.equal(await rawDataClosed(runner, dir), false)
})

test('rawDataClosed ignores a working tree that only says closed', async () => {
  const { dir } = await makeRepo(status('open'))
  await writeFile(join(dir, 'project.json'), status('closed'))
  assert.equal(await rawDataClosed(runner, dir), false)
})

test('rawDataClosed is true when HEAD says closed and the working tree says open', async () => {
  const { dir } = await makeRepo(status('closed'))
  await writeFile(join(dir, 'project.json'), status('open'))
  assert.equal(await rawDataClosed(runner, dir), true)
})

test('isLockedPath', () => {
  for (const p of ['rawdata/sub-x', 'rawdata/sub-x/y/z', 'sourcedata/sub-x/a', 'Rawdata/SUB-01/a.tsv', 'rawdata/sub-é 1/a.tsv']) {
    assert.equal(isLockedPath(p), true, p)
  }
  for (const p of ['rawdata/participants.tsv', 'rawdata/dataset_description.json', 'sub-01/x', 'derivatives/sub-01/x', 'rawdata', 'sourcedata/readme']) {
    assert.equal(isLockedPath(p), false, p)
  }
})
