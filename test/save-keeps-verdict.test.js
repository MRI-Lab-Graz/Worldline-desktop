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
  assert.match(block, /result\?\.ok \? await afterSave\(\{ warning: saveWarning, keep: keepVerdict \}\)/)
})

// ---- Save and send: the one check serves the send, but only for exactly what was saved ----
import { afterSave, gateSend } from '../src/datalad/prism-gate.js'

const sendGate = (common, extra = {}) => gateSend({ ...common, ...extra })

test('Save and send validates once: the send skips only the validator run', async () => {
  const { projectPath, seen, common } = await setUp()
  const gate = await gateSave({ ...common, sendAfter: true })
  save(projectPath)
  const after = await afterSave(gate)
  assert.deepEqual(after, { send: true, verdict: 'valid' })
  assert.deepEqual(await sendGate(common, { verdict: after.verdict }), { allow: true })
  assert.equal(seen.validations, 1)
})

test('a plain Send afterwards checks again', async () => {
  const { projectPath, seen, common } = await setUp()
  const gate = await gateSave({ ...common, sendAfter: true })
  save(projectPath)
  await afterSave(gate)
  assert.deepEqual(await sendGate(common), { allow: true })
  assert.equal(seen.validations, 2)
})

test('the verdict never skips the unsaved-changes check', async () => {
  const { projectPath, seen, common } = await setUp()
  const gate = await gateSave({ ...common, sendAfter: true })
  save(projectPath)
  const after = await afterSave(gate)
  await writeFile(join(projectPath, 'later.txt'), 'x')
  const out = await sendGate(common, { verdict: after.verdict })
  assert.equal(out.allow, false)
  assert.equal(out.result.userError.code, 'SEND_UNSAVED')
  assert.equal(seen.validations, 1)
})

test('only the word valid skips the run: anything else validates', async () => {
  for (const verdict of [true, 'yes', 1, {}, undefined]) {
    const { projectPath, seen, common } = await setUp({ report: { valid: false, issues: [{ severity: 'ERROR', message: 'no' }] } })
    save(projectPath)
    const out = await sendGate(common, { verdict })
    assert.equal(out.allow, false, String(verdict))
    assert.equal(seen.validations, 1)
  }
})

test('save and send with invalid data saves, does not send, and says how many problems', async () => {
  const { projectPath, seen, common } = await setUp({ report: { valid: false, issues: [{ severity: 'ERROR', message: 'no' }, { severity: 'ERROR', message: 'no2' }], summary: { errors: 2 } } })
  const gate = await gateSave({ ...common, sendAfter: true })
  assert.equal(gate.allow, true)
  assert.equal(gate.warning.message, 'Saved, but not sent: 2 problems. Fix them, save again, then send.')
  save(projectPath)
  assert.deepEqual(await afterSave(gate), { send: false })
  assert.equal(seen.validations, 1)
})

test('a save that was not exactly what was checked gets no verdict, so the send checks itself', async () => {
  const setup = await setUp()
  const gate = await gateSave({ ...setup.common, sendAfter: true })
  await writeFile(join(setup.projectPath, 'participants.tsv'), 'something else\n')
  save(setup.projectPath)
  assert.deepEqual(await afterSave(gate), { send: true })
})

test('nothing to check (not BIDS/PRISM) still sends, with no verdict', async () => {
  assert.deepEqual(await afterSave({ allow: true, saveAll: false }), { send: true })
})

test('the app keeps the verdict in the main process only', () => {
  const main = readFileSync(new URL('../src/gui/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(main, /handle\('adapter:runCommand', \(event, payload\) => runCommand\(event, payload\)\)/) // no 3rd argument from the page
  assert.match(main, /verdict: internal\.verdict/)
  assert.doesNotMatch(main, /payload\.request\??\.verdict|payload\.verdict/)
})

// Runs gate.keep() and tells the caller about every look at the changed files it takes.
async function keepWatched(setup, onStatus) {
  const gate = await gateSave(setup.common)
  save(setup.projectPath)
  const { run } = setup.common.runner
  setup.common.runner.run = async (command, args, options) => {
    const result = await run(command, args, options)
    if (args.includes('status')) await onStatus()
    return result
  }
  await gate.keep()
  setup.common.runner.run = run
}

test('keeping the answer looks at the changed files once', async () => {
  const setup = await setUp()
  let looks = 0
  await keepWatched(setup, async () => looks++)
  assert.equal(looks, 1)
})

test('a file that appears while the answer is kept is checked again', async () => {
  const setup = await setUp()
  let appeared = false
  await keepWatched(setup, async () => {
    if (appeared) return
    appeared = true
    await writeFile(join(setup.projectPath, 'late.txt'), 'x')
  })
  await checkProject(setup.common)
  assert.equal(setup.seen.validations, 2)
})
