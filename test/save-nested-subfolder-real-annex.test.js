// Adjusted branches (Windows): git-annex copies a save back to the branch underneath, but leaves out a new version of a
// nested dataset that sits inside a plain folder (code/x). What is sent must hold what was saved.
import test from './helpers-annex-part.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rename, writeFile } from 'node:fs/promises'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

// The two settings make git-annex behave as on Windows, on every system.
const config = join(mkdtempSync(join(tmpdir(), 'dlad-nested-config-')), 'gitconfig')
writeFileSync(config, '[user]\n\tname = Ana\n\temail = ana@example.org\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n\tsymlinks = false\n[annex]\n\tcrippledfilesystem = true\n')
process.env.GIT_CONFIG_GLOBAL = config

const has = (command, args) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = !(has('datalad', ['--version']) && has('git', ['annex', 'version'])) && 'git-annex and datalad are needed'
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
const datalad = (...args) => execFileSync('datalad', args, { stdio: 'pipe' })
const adapter = new DataLadAdapter({ runner: new ProcessRunner() })

async function study(path) {
  const root = join(await mkdtemp(join(tmpdir(), 'dlad nested ü ')), 'study')
  datalad('create', '-c', 'text2git', root)
  return { root, add: async (parent, relative) => {
    await mkdir(join(parent, ...relative.split('/'), '..'), { recursive: true })
    datalad('-C', parent, 'create', '-c', 'text2git', '-d', '.', relative)
    return join(parent, ...relative.split('/'))
  } }
}
const save = async (root, message) => {
  const saved = await adapter.runCommand('save', { projectPath: root, message })
  assert.equal(saved.ok, true, saved.userError?.message ?? saved.stderr)
}
// What `parent` sends for the nested folder is the nested folder's own current version, and nothing looks unsaved.
async function records(parent, path) {
  assert.equal(git(parent, 'rev-parse', `main:${path}`), git(join(parent, ...path.split('/')), 'rev-parse', 'main'), path)
  assert.deepEqual((await adapter.getWorkingTreeStatus(parent)).files, [])
}

test('a nested folder inside a plain folder of a subject is recorded all the way up', { skip }, async () => {
  const { root, add } = await study()
  const subject = await add(root, 'sub-01')
  const tools = await add(subject, 'code/tools')
  await save(root, 'folders')
  await writeFile(join(tools, 'a.txt'), 'a\n')
  await save(root, 'a')
  await records(subject, 'code/tools')
  await records(root, 'sub-01')
})

test('Send repairs a project saved before the fix, so the server gets the new version', { skip }, async () => {
  const { root, add } = await study()
  const tools = await add(root, 'code/tools')
  const server = join(root, '..', 'server')
  const bare = async (path) => { await mkdir(path, { recursive: true }); execFileSync('git', ['init', '-q', '--bare', '-b', 'main', path]) }
  await bare(server)
  await bare(join(server, 'code', 'tools'))
  git(root, 'remote', 'add', 'origin', server)
  git(tools, 'remote', 'add', 'origin', join(server, 'code', 'tools'))
  await writeFile(join(tools, 'a.txt'), 'a\n')
  datalad('-C', root, 'save', '-d', '.', '-r', '-m', 'saved without the app')
  assert.notEqual(git(root, 'rev-parse', 'main:code/tools'), git(tools, 'rev-parse', 'main'))
  const sent = await adapter.runCommand('push', { projectPath: root, remoteName: 'origin' })
  assert.equal(sent.ok, true, sent.userError?.message ?? sent.stdout + sent.stderr)
  assert.equal(git(server, '--git-dir=.', 'rev-parse', 'main:code/tools'), git(tools, 'rev-parse', 'main'))
  await records(root, 'code/tools')
})

// git-annex on Windows cannot add a nested dataset whose path has non-ASCII letters (fails in `datalad create` itself).
const spaced = process.platform === 'win32' ? 'code/a b/tools' : 'code/ü b/tools'
for (const path of ['sub-01', 'code/tools', spaced]) {
  test(`Save records the new version of ${path} on the branch that is sent`, { skip }, async () => {
    const { root, add } = await study()
    const nested = await add(root, path)
    assert.match(git(root, 'branch', '--show-current'), /^adjusted\/main\(/)

    await writeFile(join(nested, 'a.txt'), 'a\n')
    await save(root, 'a')
    await records(root, path)
    // A later save and the object database stay sound after the repair.
    await writeFile(join(nested, 'b.txt'), 'b\n')
    await save(root, 'b')
    await records(root, path)
    for (const folder of [root, nested]) git(folder, 'fsck', '--no-dangling')
  })
}

// A nested folder that is not downloaded is an empty folder: git would find the parent there, so its branch is not the folder's.
test('Save keeps the recorded version of a nested folder that is not downloaded', { skip }, async () => {
  const { root, add } = await study()
  const nested = await add(root, 'sub-01')
  await writeFile(join(nested, 'a.txt'), 'a\n')
  await save(root, 'a')
  const before = git(root, 'rev-parse', 'main:sub-01')
  await rename(nested, `${nested} away`)
  await mkdir(nested)
  await writeFile(join(root, 'notes.txt'), 'n\n')
  await save(root, 'notes')
  assert.equal(git(root, 'rev-parse', 'main:sub-01'), before)
})
