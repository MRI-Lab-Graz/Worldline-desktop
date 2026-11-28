// "Raw data" from an analysis folder: which folder it goes back to. The note in the analysis folder is only its own
// setting, so it counts only if the two folders really belong together. Plain git.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { mkdir, rename } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'
import { startAnalysis } from '../src/datalad/analysis.js'
import { createAnalysisFolder, findRawFolder } from '../src/datalad/analysis-folder.js'

const config = join(mkdtempSync(join(tmpdir(), 'dlad-raw-folder-config-')), 'gitconfig')
writeFileSync(config, '[user]\n\tname = T\n\temail = t@example.org\n')
process.env.GIT_CONFIG_GLOBAL = config
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
const runner = new ProcessRunner()

async function projects() {
  const root = mkdtempSync(join(tmpdir(), 'dlad-raw-folder-'))
  const raw = join(root, 'study é')
  await mkdir(raw)
  git(raw, 'init', '-q', '-b', 'main')
  writeFileSync(join(raw, 'data.tsv'), 'raw\n')
  git(raw, 'add', '.')
  git(raw, 'commit', '-qm', 'raw')
  assert.equal((await startAnalysis(runner, raw, { name: 'analysis/a' })).ok, true)
  const made = await createAnalysisFolder(new DataLadAdapter({ runner }), raw, 'analysis/a')
  assert.equal(made.ok, true, made.reason)
  return { root, raw, folder: made.path }
}
const refused = async (folder) => {
  const found = await findRawFolder(runner, folder)
  assert.equal(found.ok, false, JSON.stringify(found))
  assert.equal(found.path, undefined)
  assert.match(found.reason, /raw data folder of this analysis could not be found/)
}

test('an analysis folder leads back to the raw data folder it was made from', async () => {
  const p = await projects()
  assert.deepEqual(await findRawFolder(runner, p.folder), { ok: true, path: p.raw })
})

test('a folder that is no analysis folder leads nowhere', async () => {
  const p = await projects()
  await refused(p.raw)
  await refused(p.root)
})

test('a note that names any other folder is not followed', async () => {
  const p = await projects()
  const other = join(p.root, 'other')
  await mkdir(other)
  git(other, 'init', '-q')
  for (const name of [other, 'study é', join(p.raw, 'sub'), '']) {
    git(p.folder, 'config', 'worldline.rawfolder', name)
    await refused(p.folder)
  }
})

test('an unfinished folder, or one no longer on its analysis, leads nowhere', async () => {
  const p = await projects()
  git(p.folder, 'config', '--unset', 'worldline.ready')
  await refused(p.folder)
  git(p.folder, 'config', 'worldline.ready', 'true')
  git(p.folder, 'checkout', '-q', 'main')
  await refused(p.folder)
})

test('a raw data folder that is gone, or is itself an analysis folder, is not opened', async () => {
  const p = await projects()
  git(p.raw, 'config', 'worldline.rawfolder', p.root)
  await refused(p.folder)
  git(p.raw, 'config', '--unset', 'worldline.rawfolder')
  await rename(p.raw, join(p.root, 'moved'))
  await refused(p.folder)
})
