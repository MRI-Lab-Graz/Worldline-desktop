// A Save that just passed the data check does not make the badge run the same check again. Only when what was saved is
// exactly what was checked; in every other case the badge looks for itself. Save never uses a kept answer.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkProject, gateSave } from '../src/datalad/prism-gate.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Ana', '-c', 'user.email=ana@example.org', ...args], { stdio: 'pipe' })

async function setUp({ report = { valid: true, issues: [] } } = {}) {
  const projectPath = await mkdtemp(join(tmpdir(), 'dlad-verdict-'))
  const validatorBin = join(await mkdtemp(join(tmpdir(), 'dlad-validator-')), 'prism-validator')
  await writeFile(validatorBin, 'x')
  git(projectPath, 'init', '-q')
  await writeFile(join(projectPath, 'dataset_description.json'), '{"BIDSVersion":"1.9.0"}')
  await writeFile(join(projectPath, 'participants.tsv'), 'a\n')
  git(projectPath, 'add', '-A')
  git(projectPath, 'commit', '-q', '-m', 'one')
  await writeFile(join(projectPath, 'participants.tsv'), 'a\nb\n')
  const real = new ProcessRunner()
  const seen = { validations: 0 }
  const runner = {
    run: async (command, args, options) => {
      if (command !== validatorBin) return real.run(command, args, options)
      seen.validations++
      return { exitCode: 0, failed: false, stdout: JSON.stringify(report), stderr: '' }
    }
  }
  const entries = new Map()
  const cache = { get: (path) => entries.get(path), set: (path, entry) => entries.set(path, entry) }
  const common = { runner, projectPath, validatorBin, checkValidator: async () => true, cache }
  return { projectPath, validatorBin, seen, entries, common }
}

const save = (projectPath) => {
  git(projectPath, 'add', '-A')
  git(projectPath, 'commit', '-q', '-m', 'two')
}

test('after a checked Save the badge answers without checking again', async () => {
  const { projectPath, seen, common } = await setUp()
  const gate = await gateSave(common)
  assert.equal(gate.allow, true)
  save(projectPath)
  await gate.keep()
  assert.deepEqual(await checkProject(common), { kind: 'bids', verdict: 'valid' })
  assert.equal(seen.validations, 1)
})

test('Save itself always checks, whatever is kept', async () => {
  const { projectPath, seen, common } = await setUp()
  const gate = await gateSave(common)
  save(projectPath)
  await gate.keep()
  await gateSave(common)
  assert.equal(seen.validations, 2)
})

const changes = {
  'a file changed between the check and the save': async ({ projectPath }) => {
    await writeFile(join(projectPath, 'participants.tsv'), 'something else\n')
    save(projectPath)
  },
  'a file appeared between the check and the save': async ({ projectPath }) => {
    await writeFile(join(projectPath, 'extra.txt'), 'x')
    save(projectPath)
  },
  'something is still unsaved': async ({ projectPath }) => {
    save(projectPath)
    await writeFile(join(projectPath, 'later.txt'), 'x')
  },
  'more than one new commit appeared': async ({ projectPath }) => {
    save(projectPath)
    await writeFile(join(projectPath, 'participants.tsv'), 'c\n')
    save(projectPath)
  },
  'the validator was replaced meanwhile': async ({ projectPath, validatorBin }) => {
    save(projectPath)
    await writeFile(validatorBin, 'a newer one')
  }
}
for (const [name, change] of Object.entries(changes)) {
  test(`nothing is kept when ${name}`, async () => {
    const setup = await setUp()
    const gate = await gateSave(setup.common)
    await change(setup)
    await gate.keep()
    assert.equal(setup.entries.size, 0)
  })
}

test('nothing is kept for a folder inside the project: the check judged the whole project', async () => {
  const { projectPath, entries, common } = await setUp()
  const inner = join(projectPath, 'code')
  await mkdir(inner)
  await writeFile(join(inner, 'dataset_description.json'), '{"BIDSVersion":"1.9.0"}')
  const gate = await gateSave({ ...common, projectPath: inner })
  save(projectPath)
  await gate.keep()
  assert.equal(entries.size, 0)
})

test('a Save the check calls invalid still saves, but keeps nothing and offers nothing to keep', async () => {
  const { entries, common } = await setUp({ report: { valid: false, issues: [{ severity: 'ERROR', message: 'no' }] } })
  const gate = await gateSave(common)
  assert.equal(gate.allow, true)
  assert.ok(gate.warning)
  assert.equal(gate.keep, undefined)
  assert.equal(entries.size, 0)
})

test('the app hands Save the badge cache and keeps the answer only after a Save that worked', () => {
  const main = readFileSync(new URL('../src/gui/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const block = main.slice(main.indexOf("handle('adapter:runCommand'"), main.indexOf("handle('prism:inspect'"))
  assert.match(block, /gateSave\(\{[\s\S]{0,600}cache: checkCache\(\)/)
  assert.match(block, /if \(result\?\.ok\) \{\n\s*await keepVerdict\?\.\(\)/)
})
