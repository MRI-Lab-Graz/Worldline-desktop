// Real DataLad and git-annex: a backup folder (USB drive, share) as the app makes it, with a nested subject dataset.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { appendFile, mkdir, mkdtemp, readdir, readFile, stat, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from './helpers-annex-part.js'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const has = (command, args = ['--version']) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = has('datalad') && has('git', ['annex', 'version']) ? false : 'needs DataLad and git-annex'
process.env.GIT_AUTHOR_NAME ??= 'x'
process.env.GIT_AUTHOR_EMAIL ??= 'x@x.io'
process.env.GIT_COMMITTER_NAME ??= 'x'
process.env.GIT_COMMITTER_EMAIL ??= 'x@x.io'
const sh = (cwd, command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' })
// Git for Windows still starts new repositories on "master"; the app's projects start on "main".
process.env.GIT_CONFIG_COUNT = '1'
process.env.GIT_CONFIG_KEY_0 = 'init.defaultBranch'
process.env.GIT_CONFIG_VALUE_0 = 'master'
const BRAIN = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7) % 256))

async function study() {
  const adapter = new DataLadAdapter()
  const root = await mkdtemp(join(tmpdir(), 'folder backup '))
  const project = join(root, 'memory study')
  const ok = async (command, request) => {
    const result = await adapter.runCommand(command, request)
    assert.equal(result.ok, true, `${command}: ${result.stderr || result.stdout}`)
    return result
  }
  await ok('createProject', { targetPath: project, procedure: 'text2git' })
  await ok('createSubdataset', { projectPath: project, relativePath: 'sub-01', procedure: 'text2git' })
  await writeFile(join(project, 'sub-01', 'T1w.bin'), BRAIN)
  await ok('save', { projectPath: project, message: 'first participant' })
  return { adapter, root, project, ok }
}

test('the app can clone a backup folder, subject data included, and git still guards bare repositories', { skip }, async () => {
  const { adapter, root, project, ok } = await study()
  const backup = join(root, 'usb stick')
  await adapter.prepareFolderRemote(backup)
  await adapter.prepareFolderRemote(join(backup, 'sub-01'))
  sh(project, 'git', 'remote', 'add', 'usb', backup)
  sh(join(project, 'sub-01'), 'git', 'remote', 'add', 'usb', join(backup, 'sub-01'))
  await ok('push', { projectPath: project, remoteName: 'usb' })

  const second = join(root, 'colleague')
  await ok('cloneInstall', { source: backup, targetPath: second })
  await ok('get', { projectPath: join(second, 'sub-01'), paths: ['T1w.bin'] })
  assert.deepEqual(await readFile(join(second, 'sub-01', 'T1w.bin')), BRAIN)
  // The backup itself still says "master"; the colleague's copy must be on the project's branch all the same.
  assert.equal(sh(root, 'git', '--git-dir', backup, 'symbolic-ref', 'HEAD').trim(), 'refs/heads/master')
  assert.match(sh(second, 'git', 'branch', '--show-current').trim(), /main/)

  const guard = await new ProcessRunner().run('git', ['config', '--get', 'safe.bareRepository'])
  assert.equal(guard.stdout.trim(), 'explicit')
})

async function connected(name = 'usb stick') {
  const made = await study()
  const backup = join(made.root, name)
  await made.adapter.prepareFolderRemote(backup)
  await made.ok('addRemote', { projectPath: made.project, remoteName: 'usb', url: backup })
  const prepare = (hooks = {}) => made.adapter.prepareSubjectRemotes(made.project, { remoteName: 'usb', ...hooks })
  return { ...made, backup, prepare }
}

test('sending to a backup folder sends the subject data too, and a copy of the backup holds it', { skip }, async () => {
  const { root, project, backup, prepare, ok } = await connected()
  // A backup made with an earlier version: the top was sent, the subject never was.
  await ok('push', { projectPath: project, remoteName: 'usb' }).catch(() => {})
  const trusted = []
  const made = []
  const prep = await prepare({ trustFolder: async (path) => trusted.push(path), madeFolder: (path) => made.push(path) })
  assert.deepEqual([prep.folders, prep.refused], [['sub-01'], []])
  assert.deepEqual([trusted, made], [[backup], [join(backup, 'sub-01')]])
  const sent = await ok('push', { projectPath: project, remoteName: 'usb' })
  assert.equal(sent.notSent, undefined)

  const second = join(root, 'colleague')
  await ok('cloneInstall', { source: backup, targetPath: second })
  await ok('get', { projectPath: join(second, 'sub-01'), paths: ['T1w.bin'] })
  assert.deepEqual(await readFile(join(second, 'sub-01', 'T1w.bin')), BRAIN)

  // A second time there is nothing left to do.
  assert.deepEqual((await prepare()).folders, [])
})

test('nothing is written into a backup folder that is not trusted', { skip }, async () => {
  const { backup, prepare } = await connected()
  await assert.rejects(prepare({ trustFolder: async () => { throw new Error('Not pushed: the remote folder was not trusted.') } }), /not trusted/)
  await assert.rejects(stat(join(backup, 'sub-01')), /ENOENT/)
})

test('a link or somebody else’s files where the subject folder would go are left alone', { skip }, async () => {
  const linked = await connected()
  const elsewhere = await mkdtemp(join(tmpdir(), 'elsewhere '))
  await symlink(elsewhere, join(linked.backup, 'sub-01'), 'junction')
  let prep = await linked.prepare()
  assert.deepEqual([prep.folders, prep.refused.map((r) => r.name)], [[], ['sub-01']])
  assert.deepEqual(await readdir(elsewhere), [])

  const taken = await connected()
  await mkdir(join(taken.backup, 'sub-01'))
  await writeFile(join(taken.backup, 'sub-01', 'mine.txt'), 'x')
  prep = await taken.prepare()
  assert.deepEqual([prep.folders, prep.refused.map((r) => r.name)], [[], ['sub-01']])
  assert.deepEqual(await readdir(join(taken.backup, 'sub-01')), ['mine.txt'])
})

// The backup is itself a repository: a folder of the project with one of its names must not be written into it.
test('a nested folder named like a part of the repository is refused', { skip }, async () => {
  const { project, backup, prepare, ok } = await connected()
  await ok('createSubdataset', { projectPath: project, relativePath: 'hooks' })
  const before = (await readdir(join(backup, 'hooks'))).sort()
  const prep = await prepare()
  assert.deepEqual([prep.folders, prep.refused.map((r) => r.name)], [['sub-01'], ['hooks']])
  assert.deepEqual((await readdir(join(backup, 'hooks'))).sort(), before)
})

// Windows reads a backslash in .gitmodules as a folder separator, so the name check must too.
test('a backslash path into a part of the backup repository is refused', { skip }, async () => {
  const { project, backup, prepare } = await connected()
  await mkdir(join(project, 'hooks\\sub'), { recursive: true })
  sh(join(project, 'hooks\\sub'), 'git', 'init')
  await appendFile(join(project, '.gitmodules'), '[submodule "odd"]\n\tpath = hooks\\sub\n\turl = ./odd\n')
  const before = (await readdir(join(backup, 'hooks'))).sort()
  const prep = await prepare()
  assert.deepEqual(prep.refused.map((r) => r.name), ['hooks\\sub'])
  assert.deepEqual((await readdir(join(backup, 'hooks'))).sort(), before)
})

test('a participant folder that is not at the other end is named, and gone from the list once it is sent', { skip }, async () => {
  const { adapter, project, prepare, ok } = await connected()
  await ok('push', { projectPath: project, remoteName: 'usb' })
  await adapter.trackRemote(project, 'usb')
  assert.deepEqual((await adapter.getProjectHealth(project)).notThere, ['sub-01'])
  await prepare()
  await ok('push', { projectPath: project, remoteName: 'usb' })
  assert.deepEqual((await adapter.getProjectHealth(project)).notThere, [])
})
