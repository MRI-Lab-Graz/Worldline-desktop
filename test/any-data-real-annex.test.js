// Real DataLad and git-annex. Projects that are not BIDS or PRISM, and marker files that git-annex looks after.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from './helpers-annex-part.js'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { gateSave, studyOf } from '../src/datalad/prism-gate.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const has = (command, args = ['--version']) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = has('datalad') && has('git', ['annex', 'version']) ? false : 'needs DataLad and git-annex'
process.env.GIT_AUTHOR_NAME ??= 'x'
process.env.GIT_AUTHOR_EMAIL ??= 'x@x.io'
process.env.GIT_COMMITTER_NAME ??= 'x'
process.env.GIT_COMMITTER_EMAIL ??= 'x@x.io'
const runner = new ProcessRunner()
const sh = (cwd, command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' })

// A project where git-annex looks after every file, JSON included (a new project without "text in Git").
async function annexed(files) {
  const adapter = new DataLadAdapter()
  const dir = join(await mkdtemp(join(tmpdir(), 'any annex ')), 'office data') // DataLad on Windows: no umlaut here
  assert.equal((await adapter.runCommand('createProject', { targetPath: dir })).ok, true)
  for (const [name, text] of Object.entries(files)) await writeFile(join(dir, name), text)
  const saved = await adapter.runCommand('save', { projectPath: dir, message: 'one' })
  assert.equal(saved.ok, true, saved.stderr)
  return { dir, adapter }
}
const kind = async (dir) => (await studyOf({ runner, projectPath: dir })).kind

test('a saved description without BIDSVersion stays ordinary when git-annex looks after it', { skip }, async () => {
  const { dir, adapter } = await annexed({ 'dataset_description.json': '{"Name":"interviews"}', 'project.json': '{"name":"web app"}' })
  assert.equal(await kind(dir), null)
  // Saved files are ordinary editable files, so the marker may be written (never through a link: that would change the stored content).
  assert.equal((await adapter.ensureBidsMarker(dir)).created, true)
})

test('annexed BIDS and PRISM files are read, and count while their content is not here', { skip }, async () => {
  const { dir } = await annexed({ 'dataset_description.json': '{"BIDSVersion":"1.9.0"}', 'project.json': '{"PRISM":{"Version":"1.2.0"}}' })
  assert.deepEqual(await studyOf({ runner, projectPath: dir }), { kind: 'prism', introducesPrism: false, version: '1.2.0' })

  const other = await annexed({ 'dataset_description.json': '{"Name":"x"}' })
  sh(other.dir, 'git', 'annex', 'drop', '--force', '--', 'dataset_description.json')
  assert.equal(await kind(other.dir), 'bids') // cannot be judged
})

// Interview data with nothing to do with BIDS, although it has a project.json and a sub- folder.
test('an ordinary project from start to end: save what you pick, branch, send, copy, download, free space', { skip }, async () => {
  const root = await mkdtemp(join(tmpdir(), 'any data '))
  const project = join(root, 'my interviews')
  const sound = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7) % 256))
  // DataLad on Windows cannot save a file with an umlaut in its name here (the CI run of this test said so): a space stands for it.
  const odd = process.platform === 'win32' ? ' ' : 'ü'
  const notes = `notes f${odd}r B${odd}ro.txt`
  const files = {
    [notes]: 'a\n', 'project.json': '{"name":"web app"}\n', 'sound recording.bin': sound,
    [`sub-01/answers ${odd}.csv`]: 'q;a\n', 'derivatives/summary.txt': 'x\n'
  }
  for (const [name, content] of Object.entries(files)) {
    await mkdir(join(project, name, '..'), { recursive: true })
    await writeFile(join(project, name), content)
  }
  const adapter = new DataLadAdapter()
  const ok = async (command, request) => {
    const result = await adapter.runCommand(command, request)
    assert.equal(result.ok, true, `${command}: ${result.stderr || result.stdout}`)
  }
  const git = (...args) => sh(project, 'git', '-c', 'core.quotepath=false', ...args).trim()
  const gate = () => gateSave({ runner, projectPath: project, validatorBin: 'x', checkValidator: async () => assert.fail('nothing is checked') })

  await ok('createProject', { targetPath: project, procedure: 'text2git', force: true })
  assert.equal((await adapter.detectProject(project)).isBids, false)
  assert.deepEqual(await gate(), { allow: true, saveAll: false })
  await ok('save', { projectPath: project, message: 'picked', paths: ['project.json', 'sound recording.bin', 'sub-01', 'derivatives'] })
  assert.match(git('status', '--porcelain'), /^\?\? "?notes f.r B.ro\.txt"?$/)
  await ok('save', { projectPath: project, message: 'notes', paths: [notes] })

  const current = git('branch', '--show-current')
  const base = /^adjusted\/(.+)\(/.exec(current)?.[1] ?? current // Windows works on an adjusted branch
  await ok('createBranch', { projectPath: project, branchName: 'idea' })
  await writeFile(join(project, 'idea.txt'), 'idea\n')
  assert.deepEqual(await gate(), { allow: true, saveAll: false })
  await ok('save', { projectPath: project, message: 'an idea' })
  await ok('switchBranch', { projectPath: project, branchName: base })
  assert.equal(existsSync(join(project, 'idea.txt')), false)

  for (const nothing of ['.gitmodules', 'dataset_description.json', 'sub-01/.git']) assert.equal(existsSync(join(project, nothing)), false, nothing)
  assert.equal(await kind(project), null)

  const backup = join(root, 'backup copy')
  sh(root, 'git', 'init', '-q', '--bare', '-b', base, backup)
  await ok('addRemote', { projectPath: project, remoteName: 'backup', url: backup })
  await ok('push', { projectPath: project, remoteName: 'backup' })
  // The copy holds the saves and the large file.
  assert.equal(sh(backup, 'git', '--git-dir=.', 'rev-parse', base).trim(), git('rev-parse', base))
  assert.match(sh(backup, 'git', '--git-dir=.', 'annex', 'find', '--branch', base, '--include=*'), /sound recording\.bin/)
  // Cloned from the project itself: the app cannot yet clone from the bare folder copy (safe.bareRepository).
  const second = join(root, 'second computer')
  await ok('cloneInstall', { source: project, targetPath: second })
  await ok('get', { projectPath: second, paths: ['sound recording.bin'] })
  assert.deepEqual(await readFile(join(second, 'sound recording.bin')), sound)
  await ok('drop', { projectPath: second, paths: ['sound recording.bin'] })
  assert.notDeepEqual(await readFile(join(second, 'sound recording.bin')).catch(() => null), sound)
})
