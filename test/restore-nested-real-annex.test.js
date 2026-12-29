// History can bring back an earlier version of a participant folder, and says so when it cannot.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises'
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
const sh = (cwd, command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
// Git for Windows checks text files out with CRLF line endings.
const text = async (file) => (await readFile(file, 'utf8')).replaceAll('\r\n', '\n')

async function twoVersions() {
  const adapter = new DataLadAdapter()
  const project = join(await mkdtemp(join(tmpdir(), 'restore nested ')), 'study')
  const ok = async (command, request) => {
    const result = await adapter.runCommand(command, request)
    assert.equal(result.ok, true, `${command}: ${result.stderr || result.stdout}`)
  }
  await ok('createProject', { targetPath: project, procedure: 'text2git' })
  await ok('createSubdataset', { projectPath: project, relativePath: 'sub-01', procedure: 'text2git' })
  const sub = join(project, 'sub-01')
  await writeFile(join(sub, 'notes.txt'), 'first\n')
  await ok('save', { projectPath: project, message: 'first' })
  const first = sh(project, 'git', 'rev-parse', 'HEAD')
  await writeFile(join(sub, 'notes.txt'), 'second\n')
  await writeFile(join(sub, 'later.txt'), 'later\n')
  await ok('save', { projectPath: project, message: 'second' })
  const restore = () => adapter.runCommand('restoreFileFromCommit', { projectPath: project, commitHash: first, paths: ['sub-01'] })
  return { adapter, project, sub, ok, restore }
}

test('restoring a participant folder brings back its files as they were then', { skip }, async () => {
  const { sub, restore } = await twoVersions()
  const result = await restore()
  assert.equal(result.ok, true, result.stderr)
  assert.equal(await text(join(sub, 'notes.txt')), 'first\n')
  assert.deepEqual((await readdir(sub)).filter((name) => name.endsWith('.txt')), ['notes.txt'])
})

test('a deleted participant folder whose history went with it is not reported as restored', { skip }, async () => {
  const { sub, ok, project, restore } = await twoVersions()
  await rm(sub, { recursive: true, force: true })
  for (const saved of [false, true]) {
    if (saved) await ok('save', { projectPath: project, message: 'removed' })
    const result = await restore()
    assert.equal(result.ok, false)
    assert.equal(result.userError.code, 'NESTED_HISTORY_MISSING')
  }
})
