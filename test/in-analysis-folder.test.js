// The Send gate is skipped only inside an analysis folder, and only when that is certain. Not being able to tell
// means the gate runs (inAnalysis, for its other callers, still answers yes when it cannot tell).
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LABEL_FILE, inAnalysis, inAnalysisFolder } from '../src/datalad/analysis.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const runner = new ProcessRunner()
const gitAt = (dir) => (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim()
const settle = (git) => {
  for (const [k, v] of [['user.email', 'ana@example.org'], ['user.name', 'Ana'], ['commit.gpgsign', 'false'], ['core.autocrlf', 'false']]) git('config', k, v)
}

async function folders() {
  const root = await mkdtemp(join(tmpdir(), 'dlad-inanalysis-'))
  const raw = join(root, 'raw')
  execFileSync('git', ['init', '-q', '-b', 'main', raw])
  const git = gitAt(raw)
  settle(git)
  await writeFile(join(raw, 'raw.txt'), 'raw\n')
  git('add', '-A')
  git('commit', '-qm', 'raw')
  git('checkout', '-q', '-b', 'analysis/x', 'main')
  await writeFile(join(raw, LABEL_FILE), JSON.stringify({ analysis: 'analysis/x', rawBranch: 'main' }))
  git('add', '-A')
  git('commit', '-qm', 'label')
  git('checkout', '-q', 'main')
  const folder = join(root, 'folder')
  execFileSync('git', ['clone', '-q', '-c', 'core.autocrlf=false', '-b', 'analysis/x', raw, folder])
  const inFolder = gitAt(folder)
  settle(inFolder)
  inFolder('config', 'worldline.rawfolder', raw)
  inFolder('config', 'worldline.rawbranch', 'main')
  return { raw, folder }
}

test('an analysis folder skips the gate; raw data does not', async () => {
  const { raw, folder } = await folders()
  assert.equal(await inAnalysisFolder(runner, folder), true)
  assert.equal(await inAnalysisFolder(runner, raw), false)
})

test('when it cannot tell, the gate is not skipped (inAnalysis itself still says yes)', async () => {
  const broken = { run: async () => { throw new Error('git is gone') } }
  assert.equal(await inAnalysisFolder(broken, '/nowhere'), false)
  assert.equal(await inAnalysis(broken, '/nowhere'), true)
})
