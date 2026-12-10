// Real git and git-annex: Check Data Integrity looks at the project and every nested dataset in it.
import test from './helpers-annex-part.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'
import { summarizeFsck } from '../src/gui/renderer/integrity.js'

const has = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = !(has('git', ['annex', 'version']) && has('datalad', ['--version'])) && 'git-annex and datalad are needed'

Object.assign(process.env, {
  GIT_AUTHOR_NAME: 'Ana', GIT_AUTHOR_EMAIL: 'ana@example.org', GIT_COMMITTER_NAME: 'Ana', GIT_COMMITTER_EMAIL: 'ana@example.org'
})

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' })
const adapter = () => new DataLadAdapter({ runner: new ProcessRunner() })
const binary = (text) => Buffer.from(`\0${text}`)

async function nestedProject() {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-verify-'))
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'annex', 'init', 'test')
  await writeFile(join(dir, 'top.bin'), binary('top'))
  git(dir, 'annex', 'add', '-q', 'top.bin')
  git(dir, 'commit', '-q', '-m', 'start')
  await mkdir(join(dir, 'sub-01', 'anat'), { recursive: true })
  await writeFile(join(dir, 'sub-01', 'anat', 'T1w ü.nii'), binary('brain'))
  const nested = await adapter().runCommand('nestSubdataset', { projectPath: dir, relativePath: 'sub-01', procedure: 'text2git' })
  assert.equal(nested.ok, true, nested.stderr)
  const inside = (...args) => git(join(dir, 'sub-01'), '-c', 'core.quotepath=false', ...args)
  const annexed = inside('annex', 'find', '--anything')
  assert.match(annexed, /T1w/, `the nested file is not annexed\n--- annex find\n${annexed}\n--- ls-files -s\n${inside('ls-files', '-s')}\n--- branch\n${inside('branch', '-a')}\n--- nesting said\n${nested.stderr}`)
  return dir
}

async function damage(repo, file) {
  const key = git(repo, 'annex', 'lookupkey', file).trim()
  const object = join(repo, git(repo, 'annex', 'contentlocation', key).trim())
  await chmod(join(object, '..'), 0o755)
  await chmod(object, 0o644)
  await writeFile(object, 'broken')
}

test('verify checks the files of nested datasets too, under their full path', { skip }, async () => {
  const dir = await nestedProject()
  const result = await adapter().runCommand('verify', { projectPath: dir })
  assert.equal(result.ok, true, result.stderr)
  assert.deepEqual(summarizeFsck(result.stdout), { checked: 2, damaged: [] }, `${result.stdout}\n${result.stderr}`)
})

test('verify finds a damaged file inside a nested dataset', { skip }, async () => {
  const dir = await nestedProject()
  await damage(join(dir, 'sub-01'), 'anat/T1w ü.nii')
  const result = await adapter().runCommand('verify', { projectPath: dir })
  assert.equal(result.ok, false)
  assert.deepEqual(summarizeFsck(result.stdout), { checked: 2, damaged: ['sub-01/anat/T1w ü.nii'] })
})

test('verify leaves a project without git-annex as it is', { skip }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-verify-plain-'))
  git(dir, 'init', '-q', '-b', 'main')
  const result = await adapter().runCommand('verify', { projectPath: dir })
  assert.equal(result.ok, true, result.stderr)
  assert.deepEqual(summarizeFsck(result.stdout), { checked: 0, damaged: [] })
  assert.throws(() => git(dir, 'config', '--get', 'annex.uuid'), 'checking must not set git-annex up')
})

// Only the project folder was judged for trust: git must not be run in a folder a link leads out to.
test('verify stays inside the project when a nested path goes through a link', { skip }, async () => {
  const outside = await nestedProject()
  const dir = await nestedProject()
  // 'junction' needs no special rights on Windows and is ignored elsewhere.
  await symlink(outside, join(dir, 'link'), 'junction')
  await writeFile(join(dir, '.gitmodules'), '[submodule "x"]\n\tpath = link/sub-01\n\turl = ./x\n')
  const result = await adapter().runCommand('verify', { projectPath: dir })
  assert.deepEqual(summarizeFsck(result.stdout), { checked: 1, damaged: [] }, 'only the project\'s own top.bin')
})
