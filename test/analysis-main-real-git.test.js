// Real git: an analysis can be brought into analysis/main, and nothing else changes by it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { LABEL_FILE, bringInAnalysis } from '../src/datalad/analysis.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const runner = new ProcessRunner()
const label = (analysis) => JSON.stringify({ analysis, rawBranch: 'main', note: 'Analysis results. Never merge this into main.' })

const gitAt = (dir) => (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim()
const settle = (git) => {
  git('config', 'user.email', 'ana@example.org')
  git('config', 'user.name', 'Ana')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.autocrlf', 'false')
}

// The original folder with raw data, analysis/main and analysis/x; `folder` is the copy for analysis/main.
async function project({ x = { 'result.txt': 'from x\n' }, main = {}, on = 'analysis/main' } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dlad-amain-'))
  const raw = join(root, 'raw')
  execFileSync('git', ['init', '-q', '-b', 'main', raw])
  const git = gitAt(raw)
  settle(git)
  const commit = async (files) => {
    for (const [name, text] of Object.entries(files)) await writeFile(join(raw, name), text)
    git('add', '-A')
    git('commit', '-qm', Object.keys(files).join(' '))
  }
  await commit({ 'raw.txt': 'raw\n' })
  for (const [name, files] of [['analysis/main', main], ['analysis/x', x]]) {
    git('checkout', '-q', '-b', name, 'main')
    await commit({ [LABEL_FILE]: label(name), ...files })
  }
  git('checkout', '-q', 'main')
  const folder = join(root, 'folder')
  // Set while cloning: Git for Windows would otherwise check out CRLF, and every file then counts as changed.
  execFileSync('git', ['clone', '-q', '-c', 'core.autocrlf=false', '-b', on, raw, folder])
  const inFolder = gitAt(folder)
  settle(inFolder)
  inFolder('config', 'worldline.rawfolder', raw)
  inFolder('config', 'worldline.rawbranch', 'main')
  const read = (name) => readFile(join(folder, name), 'utf8')
  return { folder, git: inFolder, read }
}

async function refusedWithoutAChange(p, name, message) {
  const before = [p.git('rev-parse', 'HEAD'), p.git('status', '--porcelain')]
  const result = await bringInAnalysis(runner, p.folder, { name })
  assert.equal(result.ok, false)
  assert.match(result.reason, message)
  assert.deepEqual([p.git('rev-parse', 'HEAD'), p.git('status', '--porcelain')], before)
}

test('the results arrive and the main analysis keeps its own label', async () => {
  const p = await project()
  assert.deepEqual(await bringInAnalysis(runner, p.folder, { name: 'analysis/x' }), { ok: true, conflicts: [] })
  assert.equal(await p.read('result.txt'), 'from x\n')
  assert.equal(await p.read(LABEL_FILE), label('analysis/main'))
  assert.equal(p.git('status', '--porcelain'), '')
})

test('only the main analysis takes others in', async () => {
  await refusedWithoutAChange(await project({ on: 'analysis/x' }), 'analysis/main', /main analysis/)
})

test('an analysis that changed the raw data is refused', async () => {
  await refusedWithoutAChange(await project({ x: { 'raw.txt': 'tampered\n' } }), 'analysis/x', /raw data/)
})

test('a branch that is no analysis, and unsaved changes, are refused', async () => {
  const p = await project()
  await refusedWithoutAChange(p, 'main', /not an analysis/)
  await writeFile(join(p.folder, 'notes.txt'), 'x')
  await refusedWithoutAChange(p, 'analysis/x', /Save/)
})

test('the same file changed on both sides stays open for the person, and can then be finished', async () => {
  const p = await project({ main: { 'result.txt': 'from main\n' } })
  assert.deepEqual(await bringInAnalysis(runner, p.folder, { name: 'analysis/x' }), { ok: true, conflicts: ['result.txt'] })
  assert.equal(await p.read(LABEL_FILE), label('analysis/main'))
  await writeFile(join(p.folder, 'result.txt'), 'both\n')
  p.git('add', 'result.txt')
  const finished = await new DataLadAdapter({ runner }).runCommand('finishMerge', { projectPath: p.folder })
  assert.equal(finished.ok, true, finished.userError?.message ?? finished.stderr)
})

test('a bring-in that would change the main analysis label cannot be finished', async () => {
  const p = await project({ main: { 'result.txt': 'from main\n' } })
  await bringInAnalysis(runner, p.folder, { name: 'analysis/x' })
  await writeFile(join(p.folder, 'result.txt'), 'both\n')
  await writeFile(join(p.folder, LABEL_FILE), label('analysis/x'))
  p.git('add', '-A')
  const finished = await new DataLadAdapter({ runner }).runCommand('finishMerge', { projectPath: p.folder })
  assert.equal(finished.ok, false)
  assert.match(finished.userError.message, /label of the main analysis/)
})
