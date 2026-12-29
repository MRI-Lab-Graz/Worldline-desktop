// The trust check never looks inside .git or through a linked folder, so no git may run there just because
// .gitmodules names it.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { existsSync } from 'node:fs'
import { appendFile, mkdir, mkdtemp, symlink, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from './helpers-annex-part.js'
import { DataLadAdapter } from '../src/datalad/adapter.js'

const has = (command, args = ['--version']) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = has('datalad') && has('git', ['annex', 'version']) ? false : 'needs DataLad and git-annex'
process.env.GIT_AUTHOR_NAME ??= 'x'
process.env.GIT_AUTHOR_EMAIL ??= 'x@x.io'
process.env.GIT_COMMITTER_NAME ??= 'x'
process.env.GIT_COMMITTER_EMAIL ??= 'x@x.io'
const sh = (cwd, command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' })

test('a folder the trust check cannot see is not treated as a nested folder, so its settings never run', { skip }, async () => {
  const adapter = new DataLadAdapter()
  const root = await mkdtemp(join(tmpdir(), 'hidden nested '))
  const project = join(root, 'study')
  const backup = join(root, 'usb')
  const mark = join(root, 'ran').replaceAll('\\', '/')
  const ok = async (command, request) => {
    const result = await adapter.runCommand(command, request)
    assert.equal(result.ok, true, `${command}: ${result.stderr || result.stdout}`)
  }
  await ok('createProject', { targetPath: project, procedure: 'text2git' })
  await adapter.prepareFolderRemote(backup)
  await ok('addRemote', { projectPath: project, remoteName: 'usb', url: backup })
  await ok('push', { projectPath: project, remoteName: 'usb' })

  // Inside .git, behind a linked folder, and by other spellings of .git that Windows and macOS accept.
  await symlink(root, join(project, 'up'), 'junction')
  const hidden = ['.git/h/a', '.GIT/h/b', '.git./h/c', 'up/outside', '.git::$INDEX_ALLOCATION/h/d', '.g\u200cit/h/e']
  for (const [n, path] of hidden.entries()) {
    const folder = join(project, ['.git/h/a', '.git/h/b', '.git/h/c', 'up/outside', '.git/h/d', '.git/h/e'][n])
    await mkdir(folder, { recursive: true })
    sh(folder, 'git', 'init', '-q', '-b', 'main')
    sh(folder, 'git', 'commit', '-q', '--allow-empty', '-m', 'x')
    sh(folder, 'git', 'remote', 'add', 'usb', folder)
    sh(folder, 'git', 'config', 'remote.usb.uploadpack', `echo ${n} >> "${mark}"; git-upload-pack`)
    await appendFile(join(project, '.gitmodules'), `[submodule "${n}"]\n\tpath = ${path}\n\turl = ./${n}\n`)
  }

  assert.deepEqual((await adapter.listDatasets(project)).filter((dataset) => dataset.kind !== 'root'), [])
  await adapter.runCommand('update', { projectPath: project })
  await adapter.runCommand('push', { projectPath: project, remoteName: 'usb' })
  assert.equal(existsSync(mark), false)
})

test('restoring a folder the trust check cannot see is refused, so its settings never run', { skip }, async () => {
  const adapter = new DataLadAdapter()
  const root = await mkdtemp(join(tmpdir(), 'hidden restore '))
  const project = join(root, 'study')
  const mark = join(root, 'ran').replaceAll('\\', '/')
  assert.equal((await adapter.runCommand('createProject', { targetPath: project, procedure: 'text2git' })).ok, true)

  // A repository inside .git, reached through a link; the saved version names it as a nested folder.
  const folder = join(project, '.git', 'h', 'a')
  await mkdir(folder, { recursive: true })
  sh(folder, 'git', 'init', '-q', '-b', 'main')
  await writeFile(join(folder, '.gitattributes'), '*.txt filter=x\n')
  await writeFile(join(folder, 'a.txt'), 'a\n')
  sh(folder, 'git', 'add', '.')
  sh(folder, 'git', 'commit', '-q', '-m', 'x')
  const version = sh(folder, 'git', 'rev-parse', 'HEAD').trim()
  sh(folder, 'git', 'config', 'filter.x.smudge', `echo ran >> "${mark}"; cat`)
  await writeFile(join(folder, 'a.txt'), 'changed\n')
  sh(project, 'git', 'update-index', '--add', '--cacheinfo', `160000,${version},up/a`)
  sh(project, 'git', 'commit', '-q', '-m', 'nested')
  const commitHash = sh(project, 'git', 'rev-parse', 'HEAD').trim()
  sh(project, 'git', 'rm', '-q', '--cached', 'up/a')
  await symlink(join(project, '.git', 'h'), join(project, 'up'), 'junction')

  const result = await adapter.runCommand('restoreFileFromCommit', { projectPath: project, commitHash, paths: ['up/a'] })
  assert.equal(existsSync(mark), false)
  assert.equal(result.ok, false)
})
