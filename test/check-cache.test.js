import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createCheckCache } from '../src/gui/check-cache.js'
import { checkProject } from '../src/datalad/prism-gate.js'

const temp = () => mkdtemp(join(tmpdir(), 'checks '))
const valid = { now: 'abc', result: { kind: 'bids', verdict: 'valid' } }

test('a stored answer is there again after a restart', async () => {
  const file = join(await temp(), 'not yet', 'checks.json')
  createCheckCache(file).set('/study', valid)
  assert.deepEqual(createCheckCache(file).get('/study'), valid)
})

test('a damaged or made-up file is ignored: only whole valid or invalid answers are believed', async () => {
  const file = join(await temp(), 'checks.json')
  for (const text of ['not json', '[]', 'null', '{"/a":{"now":1,"result":{"verdict":"valid"}}}', '{"/a":{"now":"x","result":{"kind":"bids","verdict":"checking"}}}', '{"/a":{"now":"x"}}']) {
    await writeFile(file, text)
    assert.equal(createCheckCache(file).get('/a'), undefined, text)
  }
})

test('the file keeps only the most recent folders, and a failed write never breaks the check', async () => {
  const dir = await temp()
  const file = join(dir, 'checks.json')
  const cache = createCheckCache(file, { limit: 2 })
  for (const path of ['/a', '/b', '/c']) cache.set(path, valid)
  assert.deepEqual(Object.keys(JSON.parse(await readFile(file, 'utf8'))), ['/b', '/c'])
  await mkdir(join(dir, 'taken'))
  const blocked = createCheckCache(join(dir, 'taken'))
  blocked.set('/a', valid)
  assert.deepEqual(blocked.get('/a'), valid)
})

const report = JSON.stringify({ valid: true, issues: [], summary: { total: 0, errors: 0, warnings: 0, info: 0 } })
const runnerFor = (state) => ({
  validatorRuns: 0,
  async run(command, args) {
    if (command === 'git') return { failed: false, exitCode: 0, stdout: args.includes('rev-parse') ? 'aaa\n' : state.status, stderr: '' }
    this.validatorRuns += 1
    return { failed: false, exitCode: 0, stdout: report, stderr: '' }
  }
})
async function study() {
  const dir = await temp()
  await writeFile(join(dir, 'dataset_description.json'), '{"BIDSVersion":"1.9.0"}')
  return dir
}
const check = (runner, projectPath, extra) => checkProject({ runner, projectPath, validatorBin: '/env/bin/prism-validator', checkValidator: async () => true, ...extra })

test('"Check again" really checks, and its answer is the one kept', async () => {
  const dir = await study()
  const runner = runnerFor({ status: '' })
  const cache = new Map()
  await check(runner, dir, { cache })
  await check(runner, dir, { cache, fresh: true })
  await check(runner, dir, { cache })
  assert.equal(runner.validatorRuns, 2)
})

test('a changed folder (a nested dataset with changes) cannot be compared, so it is always checked again', async () => {
  const dir = await study()
  await mkdir(join(dir, 'sub-01'))
  const runner = runnerFor({ status: ' M sub-01\0' })
  const cache = new Map()
  await check(runner, dir, { cache })
  await check(runner, dir, { cache })
  assert.equal(runner.validatorRuns, 2)
  assert.equal(cache.size, 0)
})

test('an answer older than a week is not trusted any more', async () => {
  const dir = await study()
  const runner = runnerFor({ status: '' })
  const cache = new Map()
  const day = 24 * 60 * 60 * 1000
  await check(runner, dir, { cache, now: () => 0 })
  await check(runner, dir, { cache, now: () => 6 * day })
  await check(runner, dir, { cache, now: () => 8 * day })
  assert.equal(runner.validatorRuns, 2)
})

test('the "Check again" button asks for a fresh check', async () => {
  const app = await readFile(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8')
  assert.match(app, /saveValidityRecheck\.addEventListener\('click', \(\) => void refreshValidity\(state\.rootProjectPath, \{ fresh: true \}\)\)/)
})
