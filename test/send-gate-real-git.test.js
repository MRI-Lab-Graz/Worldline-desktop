// The Send gate against real git repositories. The validator is faked: it calls the data invalid when a file in the
// checked folder contains the word "bad", so what it reports follows what is really saved on the branch.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { gateSend } from '../src/datalad/prism-gate.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Ana', '-c', 'user.email=ana@example.org', ...args], { stdio: 'pipe' })
const invalid = { valid: false, issues: [{ code: 'BIDS_X', severity: 'ERROR', message: 'bad file', file_path: '/participants.tsv' }], summary: { errors: 1 } }
const valid = { valid: true, issues: [], summary: { errors: 0 } }

async function setUp({ bids = true } = {}) {
  const projectPath = await mkdtemp(join(tmpdir(), 'dlad-sendgate-'))
  const validatorBin = join(await mkdtemp(join(tmpdir(), 'dlad-sendval-')), 'prism-validator')
  await writeFile(validatorBin, 'x')
  git(projectPath, 'init', '-q', '-b', 'main')
  if (bids) await writeFile(join(projectPath, 'dataset_description.json'), '{"BIDSVersion":"1.9.0"}')
  await writeFile(join(projectPath, 'participants.tsv'), 'a\n')
  git(projectPath, 'add', '-A')
  git(projectPath, 'commit', '-q', '-m', 'one')
  const real = new ProcessRunner()
  const seen = { validations: 0 }
  const runner = {
    run: async (command, args, options) => {
      if (command !== validatorBin) return real.run(command, args, options)
      seen.validations++
      const root = args.find((arg) => existsSync(join(arg, 'participants.tsv')))
      const text = await readFile(join(root, 'participants.tsv'), 'utf8')
      return { exitCode: 0, failed: false, stdout: JSON.stringify(text.includes('bad') ? invalid : valid), stderr: '' }
    }
  }
  const send = () => gateSend({ runner, projectPath, validatorBin, checkValidator: async () => true })
  const save = async (text) => {
    await writeFile(join(projectPath, 'participants.tsv'), text)
    git(projectPath, 'add', '-A')
    git(projectPath, 'commit', '-q', '-m', 'save')
  }
  return { projectPath, seen, send, save }
}

test('saved valid BIDS data is allowed', async () => {
  const { send, seen } = await setUp()
  assert.deepEqual(await send(), { allow: true })
  assert.equal(seen.validations, 1)
})

test('saved invalid BIDS data is refused as a Send that did not happen', async () => {
  const { send, save } = await setUp()
  await save('bad\n')
  const gate = await send()
  assert.equal(gate.allow, false)
  assert.equal(gate.result.commandName, 'push')
  assert.equal(gate.result.userError.code, 'PRISM_INVALID')
})

test('on a side branch invalid data is refused; back on a valid main it is allowed', async () => {
  const { projectPath, send, save } = await setUp()
  git(projectPath, 'switch', '-q', '-c', 'wip')
  await save('bad\n')
  assert.equal((await send()).allow, false)
  git(projectPath, 'switch', '-q', 'main')
  assert.equal((await send()).allow, true)
})

test('a modified tracked file is refused as unsaved, without running the validator', async () => {
  const { projectPath, send, seen } = await setUp()
  await writeFile(join(projectPath, 'participants.tsv'), 'changed\n')
  const gate = await send()
  assert.equal(gate.allow, false)
  assert.equal(gate.result.userError.code, 'SEND_UNSAVED')
  assert.equal(seen.validations, 0)
})

test('an ordinary project is allowed and the validator never runs', async () => {
  const { projectPath, send, seen, save } = await setUp({ bids: false })
  await save('bad\n')
  await writeFile(join(projectPath, 'notes.txt'), 'unsaved\n')
  assert.deepEqual(await send(), { allow: true })
  assert.equal(seen.validations, 0)
})

test('deleting the marker file and saving does not open the gate', async () => {
  const { projectPath, send, seen } = await setUp()
  git(projectPath, 'rm', '-q', 'dataset_description.json')
  git(projectPath, 'commit', '-q', '-m', 'remove marker')
  const gate = await send()
  assert.equal(gate.allow, false)
  assert.equal(gate.result.userError.code, 'SEND_MARKER_REMOVED')
  assert.equal(seen.validations, 0)
})

test('a project that never had a marker is sent without the validator', async () => {
  const { send, seen } = await setUp({ bids: false })
  assert.deepEqual(await send(), { allow: true })
  assert.equal(seen.validations, 0)
})
