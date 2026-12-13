// Files that do not belong in a BIDS study: said plainly, files git never sends do not block, and one can be left out of
// the check (.bidsignore).
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, readFile, realpath, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { checkProject, interpretReport } from '../src/datalad/prism-gate.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'
import { skipUnlessSymlinks } from './helpers-symlink.js'

const error = (root, path, code = 'BIDS_NOT_INCLUDED', message = `[BIDS] ${code.slice(5)} Location: /${path}`) =>
  ({ severity: 'ERROR', code, file_path: join(root, path), message })
const report = (issues) => JSON.stringify({ valid: issues.length === 0, issues, summary: { errors: issues.length } })
const ROOT = join(tmpdir(), 'study')

test('problems name the file inside the project, in plain words', () => {
  const made = interpretReport(report([
    error(ROOT, 'notes.docx'), error(ROOT, 'participants.xlsx', 'BIDS_EXTENSION_MISMATCH'),
    error(ROOT, 'task.json', 'BIDS_JSON', `Invalid ${join(ROOT, 'task.json')}`)
  ]), { root: ROOT })
  assert.deepEqual(made.errors, [
    'notes.docx: is not part of the BIDS layout',
    'participants.xlsx: is not the kind of file BIDS expects here',
    'task.json: Invalid task.json'
  ])
  assert.deepEqual(made.leaveOut, ['notes.docx', 'participants.xlsx'])
})

test('leaving out is not offered inside a participant folder, and a stray folder is offered as a whole', () => {
  const made = interpretReport(report([
    error(ROOT, 'sub-01/anat/scan_final.nii.gz'), error(ROOT, 'scripts/'), error(ROOT, 'scripts/run.py')
  ]), { root: ROOT })
  assert.deepEqual(made.leaveOut, ['scripts'])
})

async function study() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'left out ')))
  execFileSync('git', ['init', '-q', root])
  await writeFile(join(root, 'dataset_description.json'), '{"Name":"x","BIDSVersion":"1.9.0"}')
  return root
}
// git is real; the validator is whatever this report says.
const runnerSaying = (issues) => {
  const real = new ProcessRunner()
  return { run: (command, args, options) => (command === 'validator' ? Promise.resolve({ stdout: report(issues), exitCode: 1 }) : real.run(command, args, options)) }
}
const check = (root, issues) => checkProject({ runner: runnerSaying(issues), projectPath: root, validatorBin: 'validator', checkValidator: async () => true })

test('a file git ignores is never sent, so it does not block', async () => {
  const root = await study()
  await writeFile(join(root, '.git', 'info', 'exclude'), 'Thumbs.db\n')
  await writeFile(join(root, 'Thumbs.db'), 'x')
  await mkdir(join(root, 'sub-01'))
  execFileSync('git', ['init', '-q', join(root, 'sub-01')])
  await writeFile(join(root, 'sub-01', '.git', 'info', 'exclude'), 'Thumbs.db\n')
  await writeFile(join(root, 'sub-01', 'Thumbs.db'), 'x')
  const noise = [error(root, 'Thumbs.db'), error(root, 'Thumbs.db', 'BIDS_EMPTY_FILE'), error(root, 'sub-01/Thumbs.db')]
  assert.deepEqual(await check(root, noise), { kind: 'bids', verdict: 'valid' })

  await writeFile(join(root, 'notes.docx'), 'x')
  const mixed = await check(root, [...noise, error(root, 'notes.docx')])
  assert.deepEqual([mixed.verdict, mixed.errorCount, mixed.errors], ['invalid', 1, ['notes.docx: is not part of the BIDS layout']])
})

test('a problem about a file that is missing stays, even where git would ignore that name', async () => {
  const root = await study()
  await writeFile(join(root, '.git', 'info', 'exclude'), '*.json\n')
  const missing = await check(root, [error(root, 'events.json', 'PRISM201', 'Missing sidecar')])
  assert.equal(missing.verdict, 'invalid')
})

test('leaving a file out writes one exact line into .bidsignore, once', async () => {
  const root = await study()
  await writeFile(join(root, '.bidsignore'), 'old-line')
  await writeFile(join(root, 'a[1] notes.txt'), 'x')
  await mkdir(join(root, 'scripts'))
  const adapter = new DataLadAdapter()
  await adapter.leaveOutOfCheck(root, 'a[1] notes.txt')
  await adapter.leaveOutOfCheck(root, 'scripts')
  await adapter.leaveOutOfCheck(root, 'scripts')
  assert.equal(await readFile(join(root, '.bidsignore'), 'utf8'), 'old-line\n/a\\[1\\] notes.txt\n/scripts\n')
})

test('nothing else can be left out: participant folders, places outside, made-up names, or through a link', { skip: skipUnlessSymlinks }, async () => {
  const root = await study()
  await mkdir(join(root, 'sub-01'))
  await writeFile(join(root, 'sub-01', 'x.txt'), 'x')
  const adapter = new DataLadAdapter()
  for (const path of ['sub-01', 'sub-01/x.txt', '..', '../x', '/etc/passwd', '.git', '', 'not there.txt', 'a\nb']) {
    await assert.rejects(adapter.leaveOutOfCheck(root, path), /cannot be left out/, JSON.stringify(path))
  }
  const elsewhere = join(await mkdtemp(join(tmpdir(), 'elsewhere ')), 'ignore')
  await writeFile(elsewhere, '')
  await symlink(elsewhere, join(root, '.bidsignore'))
  await writeFile(join(root, 'notes.docx'), 'x')
  await assert.rejects(adapter.leaveOutOfCheck(root, 'notes.docx'), /\.bidsignore is a link/)
  assert.equal(await readFile(elsewhere, 'utf8'), '')
})
