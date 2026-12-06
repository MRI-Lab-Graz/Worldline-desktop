// What makes a folder a BIDS or PRISM project: what the two root files say, in the folder and in the last save.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { checkProject, folderStudy, gateSave, inspectProject, studyOf } from '../src/datalad/prism-gate.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const runner = new ProcessRunner()
const DESCRIPTION = 'dataset_description.json'
const BIDS = '{"Name":"x","BIDSVersion":"1.9.0"}'
const PRISM = '{"PRISM":{"Version":"1.2.0"}}'

const folder = async (files = {}) => {
  const dir = await mkdtemp(join(tmpdir(), 'study ü '))
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
  return dir
}
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { stdio: 'pipe', encoding: 'utf8' })
async function repo(saved = {}) {
  const dir = await folder(saved)
  git(dir, 'init', '-q')
  git(dir, 'config', 'user.email', 'ana@example.org')
  git(dir, 'config', 'user.name', 'Ana')
  git(dir, 'config', 'commit.gpgsign', 'false')
  if (Object.keys(saved).length > 0) {
    git(dir, 'add', '-A')
    git(dir, 'commit', '-qm', 'one')
  }
  return dir
}
const kindOf = async (files) => (await folderStudy(await folder(files))).kind

const ROWS = [
  ['nothing', {}, null],
  ['a lone project.json with PRISM.Version', { 'project.json': PRISM }, 'prism'],
  ['a lone broken project.json', { 'project.json': '{' }, null],
  ['a description without BIDSVersion', { [DESCRIPTION]: '{"Name":"x"}' }, null],
  ['an empty BIDSVersion', { [DESCRIPTION]: '{"BIDSVersion":" "}' }, null],
  ['a number as BIDSVersion', { [DESCRIPTION]: '{"BIDSVersion":1}' }, null],
  ['a description that is a list', { [DESCRIPTION]: '[1]' }, null],
  ['BIDS', { [DESCRIPTION]: BIDS }, 'bids'],
  ['BIDS written with a byte-order mark', { [DESCRIPTION]: `﻿${BIDS}` }, 'bids'],
  ['BIDS beside another project.json', { [DESCRIPTION]: BIDS, 'project.json': '{"name":"web app"}' }, 'bids'],
  ['an empty PRISM.Version', { [DESCRIPTION]: BIDS, 'project.json': '{"PRISM":{"Version":""}}' }, 'bids'],
  ['PRISM by version', { [DESCRIPTION]: BIDS, 'project.json': PRISM }, 'prism'],
  ['older PRISM by TaskDefinitions', { [DESCRIPTION]: BIDS, 'project.json': '{"TaskDefinitions":{}}' }, 'prism'],
  ['older PRISM by schema version', { [DESCRIPTION]: BIDS, 'project.json': '{"Metadata":{"SchemaVersion":"1.0"}}' }, 'bids'],
  ['TaskDefinitions that is a list', { [DESCRIPTION]: BIDS, 'project.json': '{"TaskDefinitions":[]}' }, 'bids'],
  ['a broken description', { [DESCRIPTION]: '{' }, 'bids'],
  ['a broken project.json beside BIDS', { [DESCRIPTION]: BIDS, 'project.json': '{' }, 'prism'],
  ['a pointer to content not downloaded', { [DESCRIPTION]: '/annex/objects/SHA256E-s9--abc.json\n' }, 'bids'],
  ['an implausibly large description', { [DESCRIPTION]: `{"x":"${'a'.repeat(5 * 1024 * 1024)}"}` }, 'bids']
]
for (const [name, files, kind] of ROWS) {
  test(`detection: ${name} is ${kind ?? 'ordinary'}`, async () => assert.equal(await kindOf(files), kind))
}

test('a marker that is a folder cannot be judged, so it counts', async () => {
  const dir = await folder()
  await mkdir(join(dir, DESCRIPTION))
  assert.equal((await folderStudy(dir)).kind, 'bids')
})

test('a marker that is a link cannot be judged, so it counts, whether or not it leads anywhere', { skip: process.platform === 'win32' }, async () => {
  const dir = await folder({ other: '{}' })
  await symlink('other', join(dir, DESCRIPTION))
  assert.equal((await folderStudy(dir)).kind, 'bids')
  await rm(join(dir, 'other'))
  assert.equal((await folderStudy(dir)).kind, 'bids')
})

test('a saved BIDS or PRISM project stays one when its files are deleted or emptied in the folder', async () => {
  const bids = await repo({ [DESCRIPTION]: BIDS })
  await writeFile(join(bids, DESCRIPTION), '{}')
  assert.equal((await studyOf({ runner, projectPath: bids })).kind, 'bids')
  await rm(join(bids, DESCRIPTION))
  assert.equal((await studyOf({ runner, projectPath: bids })).kind, 'bids')

  const prism = await repo({ [DESCRIPTION]: BIDS, 'project.json': PRISM })
  await rm(join(prism, 'project.json'))
  await rm(join(prism, DESCRIPTION))
  assert.deepEqual(await studyOf({ runner, projectPath: prism }), { kind: 'prism', introducesPrism: false, version: '1.2.0' })
})

test('a saved description without BIDSVersion keeps the project ordinary, and says why', async () => {
  const dir = await repo({ [DESCRIPTION]: '{"Name":"x"}' })
  const study = await studyOf({ runner, projectPath: dir })
  assert.equal(study.kind, null)
  assert.equal(study.note, 'Not checked as BIDS: dataset_description.json has no BIDSVersion.')
  assert.equal((await inspectProject({ runner, projectPath: dir, checkValidator: async () => true })).note, study.note)
  assert.equal((await studyOf({ runner, projectPath: await repo() })).note, undefined)
})

test('the PRISM version is shown as short plain text', async () => {
  const long = `{"PRISM":{"Version":"  1.2.0-${'x'.repeat(100)}  "}}`
  const { version } = await studyOf({ runner, projectPath: await repo({ [DESCRIPTION]: BIDS, 'project.json': long }) })
  assert.equal(version, `1.2.0-${'x'.repeat(14)}`)
  assert.equal((await studyOf({ runner, projectPath: await repo({ [DESCRIPTION]: BIDS, 'project.json': '{"TaskDefinitions":{}}' }) })).version, undefined)
})

const gate = (projectPath, extra = {}) => gateSave({
  runner, projectPath, validatorBin: 'prism-validator-not-there', checkValidator: async () => false, ...extra
})

test('an ordinary project saves what was ticked and never asks for the validator', async () => {
  const dir = await repo({ 'project.json': '{"name":"web app"}', [DESCRIPTION]: '{"Name":"x"}' })
  const never = async () => assert.fail('asked for the validator')
  assert.deepEqual(await gate(dir, { checkValidator: never }), { allow: true, saveAll: false })
  assert.deepEqual(await gate(await repo(), { checkValidator: never }), { allow: true, saveAll: false })
})

test('the save that first makes a project PRISM is exempt and saves everything', async () => {
  const dir = await repo({ [DESCRIPTION]: BIDS })
  await writeFile(join(dir, 'project.json'), PRISM)
  assert.equal((await studyOf({ runner, projectPath: dir })).introducesPrism, true)
  assert.deepEqual(await gate(dir), { allow: true, saveAll: true })
})

test('the first save of a project.json that names PRISM.Version is exempt, also without a description', async () => {
  const dir = await repo()
  await writeFile(join(dir, 'project.json'), PRISM)
  assert.deepEqual(await studyOf({ runner, projectPath: dir }), { kind: 'prism', introducesPrism: true, version: '1.2.0' })
  assert.deepEqual(await gate(dir), { allow: true, saveAll: true })
})

test('no exemption when a marker cannot be read: the data is checked', async () => {
  const dir = await repo()
  await writeFile(join(dir, DESCRIPTION), BIDS)
  await writeFile(join(dir, 'project.json'), '{')
  assert.equal((await studyOf({ runner, projectPath: dir })).introducesPrism, false)
  const out = await gate(dir)
  assert.equal(out.allow, true)
  assert.match(out.warning.message, /could not be checked/)
})

for (const ignored of ['project.json', DESCRIPTION]) {
  test(`the first PRISM save is refused while git ignores ${ignored}`, async () => {
    const dir = await repo()
    await writeFile(join(dir, DESCRIPTION), BIDS)
    await writeFile(join(dir, 'project.json'), PRISM)
    await writeFile(join(dir, '.gitignore'), `${ignored}\n`)
    const refused = await gate(dir)
    assert.equal(refused.allow, false)
    assert.match(refused.result.userError.technicalDetails, new RegExp(`${ignored} is ignored by git`))
  })
}

test('when git cannot say what was saved, nothing is saved and nothing is called valid', async () => {
  const dir = await repo()
  const broken = { run: (command, args, options) => args.includes('ls-tree') || args.includes('--verify') ? Promise.resolve({ failed: true, exitCode: 128, stdout: '', stderr: 'boom' }) : runner.run(command, args, options) }
  const refused = await gate(dir, { runner: broken })
  assert.equal(refused.allow, false)
  assert.equal(refused.result.userError.code, 'PRISM_UNCHECKED')
  const check = await checkProject({ runner: broken, projectPath: dir, validatorBin: 'x', checkValidator: async () => true })
  assert.equal(check.verdict, 'unchecked')
})

test('opening a project: BIDS is what was saved, even when the file is gone from the folder', async () => {
  const dir = await repo({ [DESCRIPTION]: BIDS })
  await rm(join(dir, DESCRIPTION))
  const project = await new DataLadAdapter().detectProject(dir)
  assert.equal(project.isBids, true)
  assert.match(project.bidsReason, /dataset_description\.json/)
})
