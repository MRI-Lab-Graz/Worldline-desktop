// Real DataLad and git-annex: a backup folder (USB drive, share) as the app makes it, with a nested subject dataset.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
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
