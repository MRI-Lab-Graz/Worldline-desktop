// Real DataLad and git-annex: a backup folder (USB drive, share) as the app makes it, with a nested subject dataset.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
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

// The layout by hand, so that the clone test does not depend on the code that prepares it.
function bareByHand(folder) {
  sh(tmpdir(), 'git', 'init', '-q', '--bare', '--', folder)
  sh(tmpdir(), 'git', '--git-dir', folder, 'annex', 'init', 'backup')
}

test('the app can clone a backup folder, subject data included, and git still guards bare repositories', { skip }, async () => {
  const { root, project, ok } = await study()
  const backup = join(root, 'usb stick')
  bareByHand(backup)
  bareByHand(join(backup, 'sub-01'))
  sh(project, 'git', 'remote', 'add', 'usb', backup)
  sh(join(project, 'sub-01'), 'git', 'remote', 'add', 'usb', join(backup, 'sub-01'))
  await ok('push', { projectPath: project, remoteName: 'usb' })

  const second = join(root, 'colleague')
  await ok('cloneInstall', { source: backup, targetPath: second })
  await ok('get', { projectPath: join(second, 'sub-01'), paths: ['T1w.bin'] })
  assert.deepEqual(await readFile(join(second, 'sub-01', 'T1w.bin')), BRAIN)

  const guard = await new ProcessRunner().run('git', ['config', '--get', 'safe.bareRepository'])
  assert.equal(guard.stdout.trim(), 'explicit')
})
