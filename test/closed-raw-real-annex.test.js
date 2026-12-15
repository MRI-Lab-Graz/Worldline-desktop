// Closed raw data with real DataLad and git-annex, also with every dataset on an adjusted branch (Windows).
import test from './helpers-annex-part.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { closedRefusal } from '../src/datalad/closed-raw.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'
import { onlyAdjusted, settle } from './helpers-adjusted.js'

// A CI machine has no git identity, and calls its first branch "master".
const config = join(mkdtempSync(join(tmpdir(), 'dlad-closed-config-')), 'gitconfig')
writeFileSync(config, '[user]\n\tname = Ana\n\temail = ana@example.org\n[init]\n\tdefaultBranch = main\n')
process.env.GIT_CONFIG_GLOBAL = config

const runner = new ProcessRunner()
const has = (command, args) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const noDatalad = !(has('datalad', ['--version']) && has('git', ['annex', 'version'])) && 'git-annex and datalad are needed'
const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()

// project / rawdata / sub-01, each its own dataset (plain names: git-annex cannot open others on Windows); project.json says closed in the last save.
async function closedProject(adjusted) {
  const dir = join(await mkdtemp(join(tmpdir(), 'dlad-closed-annex-')), 'study one')
  const datalad = (...args) => execFileSync('datalad', args, { cwd: dir, stdio: 'pipe' })
  execFileSync('datalad', ['create', '-c', 'text2git', dir], { stdio: 'pipe' })
  datalad('create', '-c', 'text2git', '-d', '.', 'rawdata')
  datalad('create', '-d', 'rawdata', join('rawdata', 'sub-01'))
  await writeFile(join(dir, 'rawdata', 'participants.tsv'), 'participant_id\nsub-01\n')
  await writeFile(join(dir, 'rawdata', 'sub-01', 'scan.nii'), Buffer.from([0, 9, 8, 7, 0, 6]))
  await writeFile(join(dir, 'project.json'), JSON.stringify({ RawData: { Status: 'closed' } }))
  datalad('save', '-d', '.', '-r', '-m', 'closed')
  const subject = join(dir, 'rawdata', 'sub-01')
  if (adjusted) {
    for (const repo of [subject, join(dir, 'rawdata'), dir]) {
      if (!git(repo, 'branch', '--show-current').startsWith('adjusted/')) {
        git(repo, 'annex', 'adjust', '--unlock')
      }
      settle(repo)
    }
    assert.ok(git(subject, 'branch', '--show-current').startsWith('adjusted/'))
  }
  return { dir, subject }
}

for (const adjusted of [false, true]) {
  const name = adjusted ? 'on adjusted branches (Windows)' : 'with real DataLad'
  const impossible = noDatalad || (!adjusted && onlyAdjusted() && 'git-annex has no plain branches here')

  test(`${name}: closed raw data refuses a changed subject file and saves metadata`, { skip: impossible }, async () => {
    const { dir, subject } = await closedProject(adjusted)
    const adapter = new DataLadAdapter({ runner })
    assert.equal(await closedRefusal(runner, 'save', { projectPath: dir, message: 'x' }), null)

    await writeFile(join(dir, 'rawdata', 'participants.tsv'), 'participant_id\nsub-01\nsub-02\n')
    const saved = await adapter.runCommand('save', { projectPath: dir, message: 'participants' })
    assert.equal(saved.ok, true, saved.userError?.message ?? saved.stderr)

    git(subject, 'annex', 'unlock', 'scan.nii') // by hand, outside the app
    await writeFile(join(subject, 'scan.nii'), Buffer.from([1, 2, 3]))
    const head = git(dir, 'rev-parse', 'HEAD')
    const result = await adapter.runCommand('save', { projectPath: dir, message: 'x' })
    assert.equal(result.userError?.code, 'RAW_IS_CLOSED', result.stdout + result.stderr)
    assert.ok(result.userError.message.includes('rawdata/sub-01/scan.nii'), result.userError.message)
    assert.equal(git(dir, 'rev-parse', 'HEAD'), head)
  })

  test(`${name}: a run in closed raw data saves only its outputs`, { skip: impossible }, async () => {
    const { dir, subject } = await closedProject(adjusted)
    const adapter = new DataLadAdapter({ runner })
    const before = { top: git(dir, 'rev-parse', 'HEAD'), subject: git(subject, 'rev-parse', 'HEAD') }
    const result = await adapter.runCommand('run', {
      projectPath: dir,
      message: 'run',
      command: 'echo x > "rawdata/sub-01/new.tsv" && mkdir -p derivatives && echo y > derivatives/out.txt',
      outputs: ['derivatives/out.txt']
    })
    assert.equal(result.ok, true, result.userError?.message ?? result.stderr)
    assert.equal(git(subject, 'rev-parse', 'HEAD'), before.subject)
    assert.match(git(subject, 'status', '--porcelain', '--untracked-files=all'), /new\.tsv/)
    assert.notEqual(git(dir, 'rev-parse', 'HEAD'), before.top) // the outputs were saved
    assert.equal(git(dir, 'ls-tree', 'HEAD', '--', 'rawdata'), git(dir, 'ls-tree', before.top, '--', 'rawdata'))
  })
}

// Update brings in a teammate's commits; the clone stands for the server, of the project and of rawdata.
async function teammateSaves(adjusted, change) {
  const project = await closedProject(adjusted)
  const clone = join(await mkdtemp(join(tmpdir(), 'dlad-closed-clone-')), 'clone two')
  execFileSync('datalad', ['install', '-r', '-s', project.dir, clone], { stdio: 'pipe' })
  await change(clone)
  execFileSync('datalad', ['save', '-d', clone, '-r', '-m', 'teammate'], { stdio: 'pipe' })
  for (const repo of [join(clone, 'rawdata', 'sub-01'), join(clone, 'rawdata'), clone]) {
    settle(repo)
  }
  // Only what a server carries: never the clone's adjusted branch.
  for (const inner of ['.', 'rawdata']) {
    const repo = join(project.dir, inner)
    git(repo, 'remote', 'add', 'teammate', join(clone, inner))
    git(repo, 'config', '--replace-all', 'remote.teammate.fetch', '+refs/heads/main:refs/remotes/teammate/main')
    git(repo, 'config', '--add', 'remote.teammate.fetch', '+refs/heads/synced/*:refs/remotes/teammate/synced/*')
    git(repo, 'config', '--add', 'remote.teammate.fetch', '+refs/heads/git-annex:refs/remotes/teammate/git-annex')
  }
  return project
}

for (const adjusted of [false, true]) {
  const name = adjusted ? 'on adjusted branches (Windows)' : 'with real DataLad'
  const impossible = noDatalad || (!adjusted && onlyAdjusted() && 'git-annex has no plain branches here')

  test(`${name}: Update refuses a teammate's subject change and brings in participants.tsv`, { skip: impossible }, async () => {
    const adapter = new DataLadAdapter({ runner })
    const subject = await teammateSaves(adjusted, (clone) => writeFile(join(clone, 'rawdata', 'sub-01', 'new.tsv'), 'x\n'))
    const head = git(subject.dir, 'rev-parse', 'HEAD')
    const refused = await adapter.runCommand('update', { projectPath: subject.dir })
    assert.equal(refused.userError?.code, 'RAW_IS_CLOSED', refused.stdout + refused.stderr)
    assert.ok(refused.userError.message.includes('rawdata/sub-01'), refused.userError.message)
    assert.equal(git(subject.dir, 'rev-parse', 'HEAD'), head)

    const meta = await teammateSaves(adjusted, (clone) => writeFile(join(clone, 'rawdata', 'participants.tsv'), 'participant_id\nsub-01\nsub-02\n'))
    const before = git(meta.dir, 'rev-parse', 'HEAD')
    const updated = await adapter.runCommand('update', { projectPath: meta.dir })
    assert.equal(updated.ok, true, updated.userError?.message ?? updated.stderr)
    assert.notEqual(git(meta.dir, 'rev-parse', 'HEAD'), before)
  })
}
