// A study with a hundred subject folders: the checks around Save and Send look at several folders at once, and still
// find the same things.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'
import { mapAtOnce } from '../src/datalad/at-once.js'
import { findExecVectors, localRemotePaths } from '../src/gui/folder-trust.js'

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=Ana', '-c', 'user.email=ana@example.org', ...args], { stdio: 'pipe' })
const names = Array.from({ length: 12 }, (_, i) => `sub-${String(i + 1).padStart(2, '0')}`)

async function study() {
  const root = await realpath(await mkdtemp(join(tmpdir(), 'dlad-speed-')))
  git(root, 'init', '-q')
  const server = join(root, '..', `${root.split(/[\\/]/).at(-1)}-server`)
  await mkdir(server)
  for (const name of names) {
    const folder = join(root, name)
    await mkdir(folder)
    git(folder, 'init', '-q')
    await writeFile(join(folder, 'a.txt'), name)
    git(folder, 'add', '-A')
    git(folder, 'commit', '-q', '-m', 'a')
  }
  await writeFile(join(root, '.gitmodules'), names.map((n) => `[submodule "${n}"]\n\tpath = ${n}\n\turl = ./${n}\n`).join(''))
  git(root, 'add', '-A')
  git(root, 'commit', '-q', '-m', 'study')
  // two folders with something for the checks to find
  for (const name of ['sub-03', 'sub-11']) git(join(root, name), 'remote', 'add', 'disk', server)
  return { root, server }
}

// The real git, counting how many run at the same time.
function counting() {
  const runner = new ProcessRunner()
  const run = runner.run.bind(runner)
  const seen = { now: 0, most: 0 }
  runner.run = async (...args) => {
    seen.most = Math.max(seen.most, ++seen.now)
    try {
      return await run(...args)
    } finally {
      seen.now--
    }
  }
  return { runner, seen }
}

test('mapAtOnce runs at most eight at a time and keeps the order of the answers', async () => {
  let now = 0
  let most = 0
  const answers = await mapAtOnce(Array.from({ length: 30 }, (_, i) => i), async (i) => {
    most = Math.max(most, ++now)
    await new Promise((done) => setTimeout(done, (30 - i) % 5))
    now--
    return i * 2
  })
  assert.equal(most, 8)
  assert.deepEqual(answers, Array.from({ length: 30 }, (_, i) => i * 2))
  assert.deepEqual(await mapAtOnce([], async () => 1), [])
})

test('the safety scan looks at several folders at once and reports them in order', async () => {
  const { root } = await study()
  for (const name of ['sub-11', 'sub-03']) await writeFile(join(root, name, '.git', 'hooks', 'pre-commit-annex'), 'x')
  const { runner, seen } = counting()
  const found = await findExecVectors(root, { runner })
  const hooks = found.filter((line) => line.includes('pre-commit-annex'))
  assert.equal(hooks.length, 2, found.join('\n'))
  assert.deepEqual(hooks.map((line) => line.slice(0, 6)), ['sub-11', 'sub-03']) // the same order as one at a time
  assert.ok(seen.most > 2, `most at once: ${seen.most}`)
})

test('the safety scan still says when there are more folders than it looks at', async () => {
  const { root } = await study()
  const found = await findExecVectors(root, { maxRepos: 5 })
  assert.ok(found.some((line) => line.includes('more than 5 repositories')), found.join('\n'))
})

test('the folder remotes of nested folders are collected several at once', async () => {
  const { root, server } = await study()
  const { runner, seen } = counting()
  const remotes = await localRemotePaths(runner, root)
  assert.deepEqual(remotes, [{ name: 'disk', path: server }])
  assert.ok(seen.most > 2, `most at once: ${seen.most}`)
})

test('Save looks for removed folders in several folders at once', async () => {
  const { root } = await study()
  const { runner, seen } = counting()
  // Take a folder out of one nested dataset and leave it on disk: Save must still refuse, naming it.
  const outer = join(root, 'sub-07')
  const inner = join(outer, 'old')
  await mkdir(inner)
  git(inner, 'init', '-q')
  await writeFile(join(inner, 'b.txt'), 'b')
  git(inner, 'add', '-A')
  git(inner, 'commit', '-q', '-m', 'b')
  git(outer, 'add', 'old')
  git(outer, 'commit', '-q', '-m', 'with old')
  git(outer, 'rm', '-q', '--cached', 'old')
  git(outer, 'commit', '-q', '-m', 'without old')
  const adapter = new DataLadAdapter({ runner, analysisGate: async () => null })
  const result = await adapter.runCommand('save', { projectPath: root, message: 'm', paths: ['sub-01'] })
  assert.equal(result.userError?.code, 'REMOVED_FOLDER_STILL_HERE', JSON.stringify(result.userError))
  assert.match(result.userError.technicalDetails, /sub-07\/old/)
  assert.ok(seen.most > 2, `most at once: ${seen.most}`)
})
