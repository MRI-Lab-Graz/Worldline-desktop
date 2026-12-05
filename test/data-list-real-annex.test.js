// Real git and git-annex: presence and size come from git-annex itself.
import test from './helpers-annex-part.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const hasAnnex = (() => { try { execFileSync('git', ['annex', 'version'], { stdio: 'ignore' }); return true } catch { return false } })()

test('listDataFiles reports a present and a dropped annexed file, and marks plain git files as kept', { skip: !hasAnnex && 'git-annex is not installed' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-list-annex-'))
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' })
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'ana@example.org')
  git('config', 'user.name', 'Ana')
  git('config', 'commit.gpgsign', 'false')
  git('annex', 'init', 'test')
  await writeFile(join(dir, 'keep.dat'), 'twelve bytes')
  await writeFile(join(dir, 'ünï.dat'), 'will be dropped')
  git('annex', 'add', 'keep.dat', 'ünï.dat')
  await writeFile(join(dir, 'plain.txt'), 'x')
  await mkdir(join(dir, 'func'))
  await writeFile(join(dir, 'func', 'sub-1 ü_physio.tsv'), 'x')
  await writeFile(join(dir, 'gone.txt'), 'x')
  git('add', 'plain.txt', 'func', 'gone.txt')
  git('commit', '-qm', 'files')
  await rm(join(dir, 'gone.txt')) // deleted here: not on this computer, so not claimed
  git('update-index', '--add', '--cacheinfo', `160000,${git('rev-parse', 'HEAD').trim()},not-installed`)
  await mkdir(join(dir, 'not-installed'))
  await writeFile(join(dir, '.gitmodules'), '[submodule "n"]\n\tpath = not-installed\n\turl = ../n\n')
  git('annex', 'drop', '--force', 'ünï.dat')

  const files = await new DataLadAdapter({ runner: new ProcessRunner() }).listDataFiles(dir)

  assert.deepEqual(
    files.sort((a, b) => a.path.localeCompare(b.path)),
    [
      { path: 'func/sub-1 ü_physio.tsv', present: true, bytes: null, kept: true },
      { path: 'keep.dat', present: true, bytes: 12 },
      { path: 'plain.txt', present: true, bytes: null, kept: true },
      { path: 'ünï.dat', present: false, bytes: 15 }
    ]
  )
})

test('listDataFiles prefixes subdataset paths and lists the git files of one without annex', { skip: !hasAnnex && 'git-annex is not installed' }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-list-annex-sub-'))
  const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' })
  const setup = (cwd) => {
    git(cwd, 'init', '-q', '-b', 'main')
    git(cwd, 'config', 'user.email', 'ana@example.org')
    git(cwd, 'config', 'user.name', 'Ana')
    git(cwd, 'config', 'commit.gpgsign', 'false')
  }
  setup(dir)
  await mkdir(join(dir, 'sub-01'))
  await mkdir(join(dir, 'plain'))
  setup(join(dir, 'sub-01'))
  setup(join(dir, 'plain'))
  git(join(dir, 'sub-01'), 'annex', 'init', 'test')
  await writeFile(join(dir, 'sub-01', 'scan.nii'), 'abc')
  git(join(dir, 'sub-01'), 'annex', 'add', 'scan.nii')
  git(join(dir, 'sub-01'), 'commit', '-qm', 'scan')
  await writeFile(join(dir, 'plain', 'a.txt'), 'x')
  git(join(dir, 'plain'), 'add', 'a.txt')
  git(join(dir, 'plain'), 'commit', '-qm', 'a')
  git(dir, 'submodule', 'add', './sub-01')
  git(dir, 'submodule', 'add', './plain')

  const files = await new DataLadAdapter({ runner: new ProcessRunner() }).listDataFiles(dir)

  assert.deepEqual(files.filter((file) => file.path !== '.gitmodules'), [
    { path: 'sub-01/scan.nii', present: true, bytes: 3 },
    { path: 'plain/a.txt', present: true, bytes: null, kept: true }
  ])
})

// A clone that git-annex was never set up in holds pointer files: small text, not the data.
test('listDataFiles never calls an annex pointer file kept, and lists the git files of a repository without annex', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-list-plain-'))
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' })
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'ana@example.org')
  git('config', 'user.name', 'Ana')
  git('config', 'commit.gpgsign', 'false')
  await writeFile(join(dir, 'scan.nii'), '/annex/objects/SHA256E-s3--abc.nii\n')
  await writeFile(join(dir, 'notes.tsv'), 'a\tb\n')
  git('add', '.')
  git('commit', '-qm', 'files')

  const files = await new DataLadAdapter({ runner: new ProcessRunner() }).listDataFiles(dir)

  assert.deepEqual(files, [{ path: 'notes.tsv', present: true, bytes: null, kept: true }])
})
