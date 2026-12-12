// A send visits every nested folder (about a second each). Only folders with something new need it. A wrong "nothing
// new" would leave data on this computer only, so anything unclear means the full send. Real git, annex and DataLad.
import test from './helpers-annex-part.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'
import { foldersToSend } from '../src/datalad/send-plan.js'
import { withCommandLog } from '../src/datalad/command-log.js'

const gitConfig = join(mkdtempSync(join(tmpdir(), 'dlad-send-cfg-')), 'gitconfig')
writeFileSync(gitConfig, '[user]\n\tname = Test\n\temail = test@example.org\n')
process.env.GIT_CONFIG_GLOBAL = gitConfig

const has = (cmd, args) => { try { execFileSync(cmd, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = !(has('git', ['annex', 'version']) && has('datalad', ['--version'])) && 'git-annex and datalad are needed'
const run = (cwd, cmd, ...args) => execFileSync(cmd, args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()

// DataLad on Windows cannot create a folder with an umlaut in its name here, so a space stands for odd names.
const SUBS = ['sub-01', 'sub-02 with space', 'sub-03']

// Windows works on "adjusted/<branch>(unlocked)" everywhere; what is sent and compared is <branch>.
const current = (repo) => run(repo, 'git', 'branch', '--show-current')
const base = (repo) => /^adjusted\/(.+)\(/.exec(current(repo))?.[1] ?? current(repo)
const tip = (repo) => run(repo, 'git', 'rev-parse', `refs/heads/${base(repo)}`)

// A server with three nested folders and a clone of it whose folders are all in step.
async function cloned() {
  const root = await mkdtemp(join(tmpdir(), 'dlad-send-'))
  const server = join(root, 'server')
  run(root, 'datalad', 'create', '-c', 'text2git', '--', server)
  for (const sub of SUBS) {
    run(server, 'datalad', 'create', '-d', '.', '-c', 'text2git', '--', sub)
    await writeFile(join(server, sub, 'a.txt'), 'a\n')
  }
  run(server, 'datalad', 'save', '-d', '.', '-r', '-m', 'data')
  const project = join(root, 'project')
  run(root, 'git', 'clone', '-q', server, project)
  run(project, 'datalad', 'get', '-n', '-r', '.')
  for (const dir of [server, ...SUBS.map((sub) => join(server, sub))]) run(dir, 'git', 'config', 'receive.denyCurrentBranch', 'updateInstead')
  // The first send brings the server's record of who has which file up to date.
  run(project, 'datalad', 'push', '-r', '--to', 'origin')
  return { root, server, project }
}

const runner = new ProcessRunner()
const plan = (project) => foldersToSend({ runner, projectPath: project, remoteName: 'origin', folders: SUBS.map((sub) => join(project, sub)) })
const change = async (project, sub, name = 'b.txt', content = 'b\n') => {
  await writeFile(join(project, sub, name), content)
  run(project, 'datalad', 'save', '-d', '.', '-r', '-m', `change ${sub}`)
}
const inStep = (project, server, sub) => tip(join(project, sub)) === tip(join(server, sub))

test('nothing new: no folder needs sending', { skip }, async () => {
  const { project } = await cloned()
  assert.deepEqual(await plan(project), [])
})

test('only the folder with a new save needs sending', { skip }, async () => {
  const { project } = await cloned()
  await change(project, 'sub-02 with space')
  assert.deepEqual(await plan(project), [join(project, 'sub-02 with space')])
})

// The main dataset can be sent while a folder fails: only asking the server catches that.
test('a folder the server is behind on needs sending, even if the main dataset was sent', { skip }, async () => {
  const { project, server } = await cloned()
  const behind = join(server, 'sub-03')
  const before = tip(behind)
  await change(project, 'sub-03')
  run(project, 'datalad', 'push', '-r', '--to', 'origin')
  run(behind, 'git', 'update-ref', `refs/heads/${base(behind)}`, before)
  assert.deepEqual(await plan(project), [join(project, 'sub-03')])
})

test('a data file the server does not have is noticed when the saves are already there', { skip }, async () => {
  const { project } = await cloned()
  const sub = join(project, 'sub-01')
  await writeFile(join(sub, 'scan.dat'), 'x'.repeat(5000))
  run(sub, 'git', 'annex', 'add', '--force-large', 'scan.dat')
  run(sub, 'git', 'commit', '-qm', 'scan')
  if (current(sub) !== base(sub)) run(sub, 'git', 'annex', 'sync', '--no-pull', '--no-push', '--no-content') // hand the save on
  run(sub, 'git', 'push', '-q', 'origin', base(sub), 'git-annex') // the saves arrive, the file's content does not
  assert.deepEqual(await plan(project), [sub])
})

for (const [why, break_] of [
  ['the server cannot be reached for a folder', (sub) => run(sub, 'git', 'remote', 'set-url', 'origin', join(sub, 'gone'))],
  ['a folder has no such server', (sub) => run(sub, 'git', 'remote', 'remove', 'origin')],
  ['a folder sends to a different address than it reads', (sub) => run(sub, 'git', 'config', 'remote.origin.pushurl', join(sub, 'elsewhere'))],
  ['a folder also sends to a second server first', (sub) => run(sub, 'git', 'config', 'remote.origin.datalad-publish-depends', 'store')],
  ['a folder is not on a branch', (sub) => run(sub, 'git', 'checkout', '-q', '--detach')]
]) {
  test(`full send when ${why}`, { skip }, async () => {
    const { project } = await cloned()
    break_(join(project, 'sub-01'))
    assert.equal(await plan(project), null)
  })
}

// Windows: git-annex checks out "adjusted/<branch>(unlocked)", and new saves reach <branch> only later.
test('on the Windows branch layout a new save is never taken for sent', { skip }, async () => {
  const { project } = await cloned()
  const sub = join(project, 'sub-01')
  if (current(sub) === base(sub)) run(sub, 'git', 'annex', 'adjust', '--unlock')
  await writeFile(join(sub, 'new.txt'), 'n\n')
  run(sub, 'git', 'add', 'new.txt')
  run(sub, 'git', 'commit', '-qm', 'only on the adjusted branch')
  const needed = await plan(project)
  assert.ok(needed === null || needed.includes(sub), JSON.stringify(needed))
})

// Into 'sub-03', git on macOS refuses a push to this local test server whatever its settings, so: sub-03.
test('Send sends just the changed folder and the main dataset, and both arrive', { skip }, async () => {
  const { project, server } = await cloned()
  await change(project, 'sub-03')
  const calls = []
  const watching = { run: (command, args, options) => (command === 'datalad' && calls.push(args), runner.run(command, args, options)) }

  const counts = []
  const result = await new DataLadAdapter({ runner: watching }).runCommand('push', { projectPath: project, remoteName: 'origin' }, { onFolders: (count) => counts.push(count) })

  assert.equal(result.ok, true, result.stderr)
  // The changed folder and the main dataset.
  assert.deepEqual(counts, [0, 1, 2].map((done) => ({ done, total: 2 })))
  assert.deepEqual(calls.filter((args) => args.includes('push')), [
    ['-C', join(project, 'sub-03'), 'push', '--to', 'origin'],
    ['-C', project, 'push', '--to', 'origin']
  ])
  assert.ok(inStep(project, server, 'sub-03') && inStep(project, server, '.'))
})

test('when a folder cannot be sent the main dataset is not sent either', { skip }, async () => {
  const { project, server } = await cloned()
  await change(project, 'sub-01')
  const head = tip(server)
  // Someone else's save is already on the server's copy of that folder, so it refuses this one.
  const theirs = join(server, 'sub-01')
  const other = run(theirs, 'git', 'commit-tree', `refs/heads/${base(theirs)}^{tree}`, '-p', `refs/heads/${base(theirs)}`, '-m', 'someone else')
  run(theirs, 'git', 'update-ref', `refs/heads/${base(theirs)}`, other)

  const result = await new DataLadAdapter({ runner }).runCommand('push', { projectPath: project, remoteName: 'origin' })

  assert.equal(result.ok, false)
  assert.equal(tip(server), head)
})

test('a full send counts every folder and the main dataset', { skip }, async () => {
  const { project } = await cloned()
  for (const sub of SUBS) await change(project, sub, `${sub.slice(0, 6)}.txt`)
  const counts = []
  await new DataLadAdapter({ runner }).runCommand('push', { projectPath: project, remoteName: 'origin' }, { onFolders: (count) => counts.push(count) })
  assert.deepEqual(counts[0], { done: 0, total: 4 })
  assert.deepEqual(counts.at(-1), { done: 4, total: 4 })
})

test('the command log says why every folder is sent, and when only some are', { skip }, async () => {
  const { project } = await cloned()
  const lines = []
  const send = () => withCommandLog((line) => lines.push(line), () => new DataLadAdapter({ runner }).runCommand('push', { projectPath: project, remoteName: 'origin' }))
  for (const sub of SUBS) await change(project, sub, `${sub.slice(0, 6)}.txt`)
  await send()
  assert.ok(lines.some((line) => line.endsWith('Sending all 3 folders: 3 of them have something new.')), lines.join('\n'))
  lines.length = 0
  await change(project, 'sub-01', 'again.txt')
  await send()
  assert.ok(lines.some((line) => line.endsWith('Sending 1 of 3 folders: only that one has something new.')), lines.join('\n'))
})
