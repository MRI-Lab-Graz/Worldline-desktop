// Send from an analysis, and Run & record: whatever slipped past the earlier checks must not leave this computer into
// the raw data. Real DataLad against bare "server" repositories.
import test from './helpers-annex-part.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFile, mkdir, mkdtemp, rm, symlink, writeFile } from 'node:fs/promises'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { analysisRefusal, rawViolations, startAnalysis } from '../src/datalad/analysis.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'
import { onlyAdjusted, settle } from './helpers-adjusted.js'

const config = join(mkdtempSync(join(tmpdir(), 'dlad-send-config-')), 'gitconfig')
writeFileSync(config, '[user]\n\tname = Ana\n\temail = ana@example.org\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n')
process.env.GIT_CONFIG_GLOBAL = config

const has = (command, args) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = !(has('datalad', ['--version']) && has('git', ['annex', 'version'])) && 'git-annex and datalad are needed'
const git = (cwd, ...args) => execFileSync('git', ['-c', 'protocol.file.allow=always', '-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
const datalad = (cwd, ...args) => execFileSync('datalad', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' })

class Spy extends ProcessRunner {
  pushes = []
  async run(command, args, options = {}) {
    if (command === 'datalad' && args.includes('push')) this.pushes.push({ args, env: options.env })
    return super.run(command, args, options)
  }
}

async function put(dir, name, text = `${name}\n`) {
  await mkdir(dirname(join(dir, name)), { recursive: true })
  await writeFile(join(dir, name), text)
}

async function commit(dir, name, text) {
  await put(dir, name, text)
  git(dir, 'add', '--', name)
  git(dir, 'commit', '-qm', name)
  settle(dir)
}

// Everything on a server repository except git-annex's own records.
const refs = (repo) => git(repo, '--git-dir=.', 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads/main', 'refs/tags')
const has_ = (repo, ref) => { try { git(repo, '--git-dir=.', 'rev-parse', '--verify', '-q', ref); return true } catch { return false } }

async function bare(path) {
  await mkdir(path, { recursive: true })
  git(path, 'init', '-q', '--bare', '-b', 'main')
  return path
}

// A raw project (text files in git) with a nested subject, sent to bare repositories, with one analysis started.
async function rawProject({ bids = false, analysis = true } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dlad send '))
  const raw = join(root, 'raw')
  datalad(root, 'create', '-c', 'text2git', raw)
  datalad(raw, 'create', '-c', 'text2git', '-d', '.', 'sub-01')
  await put(raw, 'participants.tsv')
  await put(raw, 'sub-01/anat.txt')
  if (bids) await put(raw, 'dataset_description.json', '{"BIDSVersion":"1.9.0"}\n')
  datalad(raw, 'save', '-d', '.', '-r', '-m', 'raw')
  const server = await bare(join(root, 'server'))
  const serverSub = await bare(join(root, 'server', 'sub-01'))
  git(raw, 'remote', 'add', 'origin', server)
  git(join(raw, 'sub-01'), 'remote', 'add', 'origin', serverSub)
  datalad(raw, 'push', '-r', '--to', 'origin')
  git(raw, 'remote', 'set-head', 'origin', 'main')
  if (analysis) {
    assert.deepEqual(await startAnalysis(new ProcessRunner(), raw, { name: 'analysis/a' }), { ok: true, branch: 'analysis/a' })
    git(raw, 'push', '-q', 'origin', 'analysis/a')
  }
  const runner = new Spy()
  const adapter = new DataLadAdapter({ runner })
  const send = (projectPath, extra = {}) => adapter.runCommand('push', { projectPath, remoteName: 'origin', ...extra })
  return { root, raw, server, serverSub, runner, adapter, send }
}

// The analysis folder: a copy of the server's project, on the analysis branch.
async function analysisProject(options) {
  const p = await rawProject(options)
  const dir = join(p.root, 'analysis')
  git(p.root, 'clone', '-q', p.server, dir)
  git(p.root, 'clone', '-q', p.serverSub, join(dir, 'sub-01'))
  git(dir, 'annex', 'init', '-q')
  git(join(dir, 'sub-01'), 'annex', 'init', '-q')
  git(dir, 'checkout', '-q', 'analysis/a')
  const before = { server: refs(p.server), sub: refs(p.serverSub) }
  const untouched = () => assert.deepEqual({ server: refs(p.server), sub: refs(p.serverSub) }, before)
  return { ...p, dir, untouched }
}

// A nested result dataset with a place on the server.
async function resultFolder(p, { place = true } = {}) {
  datalad(p.dir, 'create', '-c', 'text2git', '-d', '.', join('derivatives', 'fs'))
  await put(p.dir, 'derivatives/fs/out.txt')
  await put(p.dir, 'summary.txt')
  datalad(p.dir, 'save', '-d', '.', '-r', '-m', 'results')
  const folder = join(p.dir, 'derivatives', 'fs')
  const server = await bare(join(p.root, 'server-fs'))
  if (place) git(folder, 'remote', 'add', 'origin', server)
  return { folder, server }
}

async function refused(p, result, code) {
  assert.equal(result.ok, false, result.stdout + result.stderr)
  assert.equal(result.userError.code, code, result.userError.message)
  assert.deepEqual(p.runner.pushes, [])
}

test('a project with no analysis is sent exactly as before', { skip }, async () => {
  const p = await rawProject({ analysis: false, bids: true })
  await commit(p.raw, 'derivatives/old.txt')
  const result = await p.send(p.raw)
  assert.equal(result.ok, true, result.stderr)
  assert.deepEqual(p.runner.pushes, [{ args: ['-C', p.raw, 'push', '-r', '--to', 'origin'], env: undefined }])
})

test('the analysis and its result folder arrive; the raw data on the server stays', { skip }, async () => {
  const p = await analysisProject()
  const results = await resultFolder(p)
  const result = await p.send(p.dir)
  assert.equal(result.ok, true, result.stdout + result.stderr)
  assert.equal(result.notSent, undefined)
  assert.equal(git(p.server, '--git-dir=.', 'rev-parse', 'analysis/a'), git(p.dir, 'rev-parse', 'analysis/a'))
  assert.equal(git(results.server, '--git-dir=.', 'rev-parse', 'main'), git(results.folder, 'rev-parse', 'main'))
  p.untouched()
  assert.deepEqual(p.runner.pushes.map(({ args }) => args), [
    ['-C', p.runner.pushes[0].args[1], 'push', '--to', 'origin'],
    ['-C', join(p.runner.pushes[0].args[1], 'derivatives', 'fs'), 'push', '-r', '--to', 'origin']
  ])
})

test('a result folder with no place on the server is named as not sent', { skip }, async () => {
  const p = await analysisProject()
  await resultFolder(p, { place: false })
  const result = await p.send(p.dir)
  assert.equal(result.ok, true, result.stdout + result.stderr)
  assert.deepEqual(result.notSent, ['derivatives/fs'])
  assert.match(result.warnings.at(-1).message, /Not sent: derivatives\/fs\./)
})

test('a save made by plain git inside a raw subject stops Send', { skip }, async () => {
  const p = await analysisProject()
  await commit(join(p.dir, 'sub-01'), 'extra.txt')
  const result = await p.send(p.dir)
  await refused(p, result, 'RAW_CHANGED')
  assert.match(result.userError.message, /sub-01/)
  p.untouched()
  // Also recorded in the analysis itself, and from inside the subject folder.
  datalad(p.dir, 'save', '-d', '.', '-m', 'recorded')
  await refused(p, await p.send(p.dir), 'RAW_CHANGED')
  await refused(p, await p.send(join(p.dir, 'sub-01')), 'RAW_CHANGED')
  p.untouched()
})

test('a changed raw file stops Send and sending versions', { skip }, async () => {
  const p = await analysisProject()
  await commit(p.dir, 'participants.tsv', 'changed\n')
  git(p.dir, 'tag', '-a', '-m', 'v', 'v1')
  await refused(p, await p.send(p.dir), 'RAW_CHANGED')
  const tags = await p.adapter.runCommand('pushTags', { projectPath: p.dir, remoteName: 'origin', tagNames: ['v1'] })
  await refused(p, tags, 'RAW_CHANGED')
  p.untouched()
})

test('versions of an untouched analysis are sent', { skip }, async () => {
  const p = await analysisProject()
  await commit(p.dir, 'summary.txt')
  git(p.dir, 'tag', '-a', '-m', 'v', 'v1')
  const tags = await p.adapter.runCommand('pushTags', { projectPath: p.dir, remoteName: 'origin', tagNames: ['v1'] })
  assert.equal(tags.ok, true, tags.stderr)
  assert.equal(has_(p.server, 'refs/tags/v1'), true)
})

test('git settings cannot lead the analysis, or other branches, into the raw data', { skip }, async () => {
  const p = await analysisProject()
  // This copy's own main has an unsent change; the analysis branch is set to follow the raw branch.
  git(p.dir, 'checkout', '-q', 'main')
  await commit(p.dir, 'participants.tsv', 'changed\n')
  git(p.dir, 'checkout', '-q', 'analysis/a')
  await commit(p.dir, 'summary.txt')
  git(p.dir, 'config', 'branch.analysis/a.remote', 'origin')
  git(p.dir, 'config', 'branch.analysis/a.merge', 'refs/heads/main')
  for (const value of ['upstream', 'matching']) {
    git(p.dir, 'config', 'push.default', value)
    git(p.dir, 'config', 'push.recurseSubmodules', 'on-demand')
    const result = await p.send(p.dir)
    assert.equal(result.ok, true, result.stdout + result.stderr)
    p.untouched()
  }
  assert.equal(git(p.server, '--git-dir=.', 'rev-parse', 'analysis/a'), git(p.dir, 'rev-parse', 'analysis/a'))
})

test('a server with its own list of what to send is refused', { skip }, async () => {
  const p = await analysisProject()
  await commit(p.dir, 'summary.txt')
  git(p.dir, 'config', 'remote.origin.push', 'refs/heads/analysis/a:refs/heads/main')
  await refused(p, await p.send(p.dir), 'SEND_SETTINGS')
  git(p.dir, 'config', '--unset', 'remote.origin.push')
  git(p.dir, 'config', 'remote.origin.mirror', 'true')
  await refused(p, await p.send(p.dir), 'SEND_SETTINGS')
  p.untouched()
})

test('a copy of raw data inside the results is never sent with saves of its own', { skip }, async () => {
  const p = await analysisProject()
  const { folder } = await resultFolder(p)
  git(folder, 'clone', '-q', p.serverSub, 'input')
  git(folder, '-c', 'advice.addEmbeddedRepo=false', 'add', 'input')
  git(folder, 'commit', '-qm', 'input')
  datalad(p.dir, 'save', '-d', '.', '-m', 'input')
  const untouchedCopy = await p.send(p.dir)
  assert.equal(untouchedCopy.ok, true, untouchedCopy.stdout + untouchedCopy.stderr)
  p.untouched()
  p.runner.pushes.length = 0
  await commit(join(folder, 'input'), 'anat.txt', 'changed\n')
  await refused(p, await p.send(p.dir), 'RAW_CHANGED')
  await refused(p, await p.send(folder), 'RAW_CHANGED')
  p.untouched()
})

test('a result folder that is a link to raw data is refused', { skip: skip || process.platform === 'win32' }, async () => {
  const p = await analysisProject()
  const { folder } = await resultFolder(p)
  await rm(folder, { recursive: true })
  await symlink(join(p.dir, 'sub-01'), folder)
  await refused(p, await p.send(p.dir), 'SEND_UNKNOWN')
})

test('an untouched analysis on a Windows-style adjusted branch is sent', { skip }, async () => {
  const p = await analysisProject()
  git(join(p.dir, 'sub-01'), 'annex', 'adjust', '--unlock')
  git(p.dir, 'annex', 'adjust', '--unlock')
  const result = await p.send(p.dir)
  assert.equal(result.ok, true, JSON.stringify(result.userError) + result.stderr)
  p.untouched()
})

test('Send refuses when it cannot tell', { skip }, async () => {
  const p = await analysisProject()
  git(p.dir, 'checkout', '-q', '--detach')
  await refused(p, await p.send(p.dir), 'SEND_UNKNOWN')
})

test('no server folders are made for raw subjects from an analysis', { skip }, async () => {
  const p = await analysisProject()
  git(p.dir, 'remote', 'set-url', 'origin', 'ssh://lab/data/study')
  let asked = 0
  const result = await p.adapter.prepareSubjectRemotes(p.dir, {
    remoteName: 'origin', favorites: ['ssh://lab/data'], runSsh: async () => { asked += 1; return { code: 0, stdout: '' } }
  })
  assert.equal(result.skipped, 'analysis')
  assert.equal(asked, 0)
  assert.equal(git(join(p.dir, 'sub-01'), 'remote', 'get-url', 'origin'), p.serverSub)
})

test('from the raw data: ordinary saves are sent, analysis results are not', { skip }, async () => {
  const p = await rawProject()
  await commit(p.raw, 'notes.txt')
  const ordinary = await p.send(p.raw)
  assert.equal(ordinary.ok, true, ordinary.stdout + ordinary.stderr)
  git(p.raw, 'merge', '-q', '--no-ff', '-m', 'merged outside the app', 'analysis/a')
  const before = refs(p.server)
  p.runner.pushes.length = 0
  await refused(p, await p.send(p.raw), 'ANALYSIS_INTO_RAW')
  assert.equal(refs(p.server), before)
})

test('from BIDS raw data: nothing new or changed under derivatives/ is sent, deletions are', { skip }, async () => {
  const p = await rawProject({ bids: true, analysis: false })
  await commit(p.raw, 'derivatives/old.txt')
  await commit(p.raw, 'derivatives/other.txt')
  git(p.raw, 'push', '-q', 'origin', 'main')
  assert.equal((await startAnalysis(new ProcessRunner(), p.raw, { name: 'analysis/a' })).ok, true)
  const nothingNew = await p.send(p.raw)
  assert.equal(nothingNew.ok, true, JSON.stringify(nothingNew.userError))
  git(p.raw, 'rm', '-q', 'derivatives/other.txt')
  git(p.raw, 'commit', '-qm', 'delete')
  settle(p.raw)
  const deletion = await p.send(p.raw)
  assert.equal(deletion.ok, true, JSON.stringify(deletion.userError))
  const before = refs(p.server)
  git(p.raw, 'mv', 'participants.tsv', 'derivatives/participants.tsv')
  git(p.raw, 'commit', '-qm', 'moved')
  settle(p.raw)
  git(p.raw, 'tag', '-a', '-m', 'v', 'v1')
  p.runner.pushes.length = 0
  await refused(p, await p.send(p.raw), 'DERIVATIVES_IN_RAW')
  await refused(p, await p.adapter.runCommand('pushTags', { projectPath: p.raw, remoteName: 'origin', tagNames: ['v1'] }), 'DERIVATIVES_IN_RAW')
  assert.equal(refs(p.server), before)
})

test('Run & record in an analysis warns about changed raw data, and Send stays blocked', { skip }, async () => {
  const p = await analysisProject()
  const clean = await p.adapter.runCommand('run', { projectPath: p.dir, message: 'r', command: 'echo a > result.txt' })
  assert.equal(clean.ok, true, clean.stderr)
  assert.equal(clean.warnings.some((w) => /raw data/.test(w.message)), false)
  const result = await p.adapter.runCommand('run', { projectPath: p.dir, message: 'r', command: 'echo a >> participants.tsv' })
  assert.equal(result.ok, true, result.stderr)
  assert.equal(result.warnings.at(-1).message, 'This run changed raw data (participants.tsv). It cannot be sent. Undo it in History.')
  await refused(p, await p.send(p.dir), 'RAW_CHANGED')
  p.untouched()
})

test('Run & record in BIDS raw data warns about files put into derivatives/', { skip }, async () => {
  const p = await rawProject({ bids: true })
  const clean = await p.adapter.runCommand('run', { projectPath: p.raw, message: 'r', command: 'echo a > result.txt' })
  assert.equal(clean.ok, true, clean.stderr)
  assert.equal(clean.warnings.some((w) => /derivatives/.test(w.message)), false)
  await mkdir(join(p.raw, 'derivatives'))
  const result = await p.adapter.runCommand('run', { projectPath: p.raw, message: 'r', command: 'echo a > derivatives/x.txt' })
  assert.equal(result.ok, true, result.stderr)
  assert.equal(result.warnings.at(-1).message, 'This run put files into derivatives/, which does not belong in the raw data. It cannot be sent. Undo it in History.')
})

test('on adjusted branches: results are sent, and raw data still refuses new derivatives', { skip }, async () => {
  const p = await analysisProject()
  const results = await resultFolder(p)
  git(results.folder, 'annex', 'adjust', '--unlock')
  git(join(p.dir, 'sub-01'), 'annex', 'adjust', '--unlock')
  git(p.dir, 'annex', 'adjust', '--unlock')
  const result = await p.send(p.dir)
  assert.equal(result.ok, true, JSON.stringify(result.userError) + result.stderr)
  assert.equal(git(results.server, '--git-dir=.', 'rev-parse', 'main'), git(results.folder, 'rev-parse', 'main'))
  p.untouched()
  const raw = await rawProject({ bids: true })
  git(raw.raw, 'annex', 'adjust', '--unlock')
  const clean = await raw.send(raw.raw)
  assert.equal(clean.ok, true, JSON.stringify(clean.userError) + clean.stderr)
  await commit(raw.raw, 'derivatives/new.txt') // by hand on the adjusted branch: git-annex would copy it down
  const before = refs(raw.server)
  raw.runner.pushes.length = 0
  await refused(raw, await raw.send(raw.raw), 'DERIVATIVES_IN_RAW')
  assert.equal(refs(raw.server), before)
})

test('a state that changes between the check and the send is refused, never sent as a whole', { skip }, async () => {
  const p = await analysisProject()
  // The earlier checks agree; then the folder is on no branch any more.
  const adapter = new DataLadAdapter({
    runner: p.runner,
    analysisGate: async (...args) => {
      const refusal = await analysisRefusal(...args)
      git(p.dir, 'checkout', '-q', '--detach')
      return refusal
    }
  })
  await refused(p, await adapter.runCommand('push', { projectPath: p.dir, remoteName: 'origin' }), 'SEND_UNKNOWN')
  p.untouched()
})

test('a git failure while checking is a refusal, and Stop reaches the checks', { skip }, async () => {
  const p = await analysisProject()
  const failing = new Spy()
  const run = failing.run.bind(failing)
  failing.run = (command, args, options) => {
    if (args.includes('ls-files')) throw new Error('boom')
    return run(command, args, options)
  }
  const thrown = await new DataLadAdapter({ runner: failing }).runCommand('push', { projectPath: p.dir, remoteName: 'origin' })
  assert.equal(thrown.userError?.code, 'SEND_UNKNOWN')
  assert.deepEqual(failing.pushes, [])
  const stop = new AbortController()
  const signals = []
  const watching = new Spy()
  const watched = watching.run.bind(watching)
  watching.run = (command, args, options = {}) => {
    if (args.includes('^remote\\..*\\.(push|mirror)$')) {
      signals.push(options.signal)
      stop.abort()
    }
    return watched(command, args, options)
  }
  const stopped = await new DataLadAdapter({ runner: watching }).runCommand('push', { projectPath: p.dir, remoteName: 'origin' }, { signal: stop.signal })
  assert.equal(signals[0], stop.signal)
  assert.equal(stopped.cancelled, true)
  assert.deepEqual(watching.pushes, [])
  p.untouched()
})

test('a first send to a new server takes old derivatives/ files along', { skip }, async () => {
  const p = await rawProject({ bids: true, analysis: false })
  await commit(p.raw, 'derivatives/old.txt')
  git(p.raw, 'push', '-q', 'origin', 'main')
  assert.equal((await startAnalysis(new ProcessRunner(), p.raw, { name: 'analysis/a' })).ok, true)
  const backup = await bare(join(p.root, 'backup'))
  git(p.raw, 'remote', 'add', 'backup', backup)
  const first = await p.send(p.raw, { remoteName: 'backup' })
  assert.equal(first.ok, true, JSON.stringify(first.userError) + first.stdout)
  const other = await bare(join(p.root, 'other'))
  git(p.raw, 'remote', 'add', 'other', other)
  await commit(p.raw, 'derivatives/new.txt')
  p.runner.pushes.length = 0
  await refused(p, await p.send(p.raw, { remoteName: 'other' }), 'DERIVATIVES_IN_RAW')
})

test('a project never sent anywhere: only derivatives/ added since the analyses began are refused', { skip }, async () => {
  const p = await rawProject({ bids: true, analysis: false })
  for (const dir of [p.raw, join(p.raw, 'sub-01')]) git(dir, 'remote', 'remove', 'origin')
  await commit(p.raw, 'derivatives/old.txt')
  assert.equal((await startAnalysis(new ProcessRunner(), p.raw, { name: 'analysis/a' })).ok, true)
  assert.equal((await startAnalysis(new ProcessRunner(), p.raw, { name: 'analysis/b' })).ok, true)
  await commit(p.raw, 'notes.txt')
  git(p.raw, 'remote', 'add', 'origin', await bare(join(p.root, 'new')))
  const first = await p.adapter.runCommand('push', { projectPath: p.raw, remoteName: 'origin' })
  assert.equal(first.ok, true, JSON.stringify(first.userError) + first.stdout)
  git(p.raw, 'remote', 'remove', 'origin')
  await commit(p.raw, 'derivatives/new.txt')
  git(p.raw, 'remote', 'add', 'origin', await bare(join(p.root, 'newer')))
  p.runner.pushes.length = 0
  await refused(p, await p.send(p.raw), 'DERIVATIVES_IN_RAW')
})

test('git settings do not send tags along', { skip }, async () => {
  const p = await analysisProject()
  await commit(p.dir, 'summary.txt')
  git(p.dir, 'tag', '-a', '-m', 'v', 'kept-here')
  git(p.dir, 'config', 'push.followTags', 'true')
  const result = await p.send(p.dir)
  assert.equal(result.ok, true, result.stdout + result.stderr)
  assert.equal(has_(p.server, 'refs/tags/kept-here'), false)
})

test('no server folders are made from a folder anywhere inside an analysis', { skip }, async () => {
  const p = await analysisProject()
  const { folder } = await resultFolder(p)
  datalad(folder, 'create', '-d', '.', 'sub-09')
  git(folder, 'remote', 'set-url', 'origin', 'ssh://lab/data/study')
  let asked = 0
  const result = await p.adapter.prepareSubjectRemotes(folder, {
    remoteName: 'origin', favorites: ['ssh://lab/data'], runSsh: async () => { asked += 1; return { code: 0, stdout: '' } }
  })
  assert.equal(result.skipped, 'analysis')
  assert.equal(asked, 0)
})

test('without analyses a run is not followed by a warning, even when git fails', { skip }, async () => {
  const p = await rawProject({ analysis: false, bids: true })
  const runner = new ProcessRunner()
  const run = runner.run.bind(runner)
  runner.run = (command, args, options) => args.includes('--show-prefix') ? Promise.reject(new Error('boom')) : run(command, args, options)
  // Without the gate in front, the only look around is the one for the warning.
  const result = await new DataLadAdapter({ runner, analysisGate: async () => null }).runCommand('run', { projectPath: p.raw, message: 'r', command: 'echo a > r.txt' })
  assert.equal(result.ok, true, result.stderr)
  assert.deepEqual(result.warnings.filter((w) => /raw data/.test(w.message)), [])
})

test('the result folders sent are those the index lists, as the trust check sees them', { skip }, async () => {
  const p = await analysisProject()
  await resultFolder(p)
  git(p.dir, 'rm', '-q', '--cached', join('derivatives', 'fs'))
  const result = await p.send(p.dir)
  assert.equal(result.ok, true, JSON.stringify(result.userError) + result.stdout)
  assert.deepEqual(p.runner.pushes.map(({ args }) => args.includes('-r')), [false])
})

test('a copy of raw data is known by its history, whatever its dataset id says', { skip }, async () => {
  const p = await analysisProject()
  const { folder } = await resultFolder(p)
  git(folder, 'clone', '-q', p.serverSub, 'input')
  const input = join(folder, 'input')
  git(input, 'config', '-f', '.datalad/config', 'datalad.dataset.id', 'something-else')
  git(input, 'commit', '-qam', 'another id')
  git(folder, '-c', 'advice.addEmbeddedRepo=false', 'add', 'input')
  git(folder, 'commit', '-qm', 'input')
  datalad(p.dir, 'save', '-d', '.', '-m', 'input')
  await refused(p, await p.send(p.dir), 'RAW_CHANGED')
  p.untouched()
})

test('a raw change made by a run can be restored from History, saved, and then sent', { skip }, async () => {
  const p = await analysisProject()
  const before = git(p.dir, 'rev-parse', 'HEAD')
  const run = (command) => p.adapter.runCommand('run', { projectPath: p.dir, message: 'r', command })
  assert.equal((await run('echo more >> participants.tsv')).ok, true)
  await refused(p, await p.send(p.dir), 'RAW_CHANGED')
  const restore = (commitHash, paths) => p.adapter.runCommand('restoreFileFromCommit', { projectPath: p.dir, commitHash, paths })
  const save = () => p.adapter.runCommand('save', { projectPath: p.dir, message: 'undo' })
  // Anything but exactly the raw data's version stays refused.
  assert.equal((await restore(git(p.dir, 'rev-parse', 'HEAD'), ['participants.tsv'])).userError?.code, 'RAW_IS_READ_ONLY')
  await put(p.dir, 'participants.tsv', 'something else\n')
  assert.equal((await save()).userError?.code, 'RAW_IS_READ_ONLY')
  const restored = await restore(before, ['participants.tsv'])
  assert.equal(restored.ok, true, JSON.stringify(restored.userError))
  const saved = await save()
  assert.equal(saved.ok, true, JSON.stringify(saved.userError) + saved.stderr)
  const sent = await p.send(p.dir)
  assert.equal(sent.ok, true, JSON.stringify(sent.userError) + sent.stdout)
  p.untouched()
})

test('a deleted raw file can be restored and saved; nothing inside a raw nested folder is restored', { skip }, async () => {
  const p = await analysisProject()
  const before = git(p.dir, 'rev-parse', 'HEAD')
  git(p.dir, 'rm', '-q', 'participants.tsv')
  git(p.dir, 'commit', '-qm', 'deleted')
  const restored = await p.adapter.runCommand('restoreFileFromCommit', { projectPath: p.dir, commitHash: before, paths: ['participants.tsv'] })
  assert.equal(restored.ok, true, JSON.stringify(restored.userError))
  const saved = await p.adapter.runCommand('save', { projectPath: p.dir, message: 'undo' })
  assert.equal(saved.ok, true, JSON.stringify(saved.userError) + saved.stderr)
  assert.deepEqual(await rawViolations(new ProcessRunner(), p.dir, 'main'), [])
  // Inside a raw nested folder nothing is restored from here.
  const nested = await p.adapter.runCommand('restoreFileFromCommit', { projectPath: p.dir, commitHash: before, paths: ['sub-01/anat.txt'] })
  assert.equal(nested.userError?.code, 'RAW_IS_READ_ONLY')
})

test('a raw subject folder that is only behind does not stop Send', { skip }, async () => {
  const p = await rawProject({ analysis: false })
  await put(p.raw, 'sub-01/second.txt')
  datalad(p.raw, 'save', '-d', '.', '-r', '-m', 'second')
  datalad(p.raw, 'push', '-r', '--to', 'origin')
  assert.equal((await startAnalysis(new ProcessRunner(), p.raw, { name: 'analysis/a' })).ok, true)
  git(p.raw, 'push', '-q', 'origin', 'analysis/a')
  const dir = join(p.root, 'analysis')
  git(p.root, 'clone', '-q', p.server, dir)
  git(p.root, 'clone', '-q', p.serverSub, join(dir, 'sub-01'))
  git(dir, 'checkout', '-q', 'analysis/a')
  git(join(dir, 'sub-01'), 'reset', '-q', '--hard', 'HEAD~1')
  const before = { server: refs(p.server), sub: refs(p.serverSub) }
  const result = await p.send(dir)
  assert.equal(result.ok, true, JSON.stringify(result.userError) + result.stdout)
  assert.deepEqual({ server: refs(p.server), sub: refs(p.serverSub) }, before)
  const run = await p.adapter.runCommand('run', { projectPath: dir, message: 'r', command: 'echo a > r.txt' })
  assert.deepEqual(run.warnings.filter((w) => /raw data/.test(w.message)), [])
})

for (const [adjusted, from] of [[false, 'HEAD'], [true, 'HEAD'], [true, 'HEAD~1']]) {
  test(`an annexed raw file can be restored and saved${adjusted ? ` on an adjusted branch (Windows) from ${from}` : ''}`, { skip: skip || (!adjusted && onlyAdjusted() && 'git-annex has no plain branches here') }, async () => {
    const p = await rawProject({ analysis: false })
    await put(p.raw, '.gitattributes', `${'* annex.backend=MD5E'}\n*.bin annex.largefiles=anything\n`)
    await put(p.raw, 'scan.bin', 'original\n')
    datalad(p.raw, 'save', '-d', '.', '-m', 'scan')
    assert.equal((await startAnalysis(new ProcessRunner(), p.raw, { name: 'analysis/a' })).ok, true)
    git(p.raw, 'config', 'worldline.rawbranch', 'main')
    git(p.raw, 'checkout', '-q', 'analysis/a')
    if (adjusted) git(p.raw, 'annex', 'adjust', '--unlock')
    const before = git(p.raw, 'rev-parse', from)
    await rm(join(p.raw, 'scan.bin'))
    await put(p.raw, 'scan.bin', 'changed\n')
    datalad(p.raw, 'save', '-d', '.', '-m', 'changed outside the app')
    assert.deepEqual(await rawViolations(new ProcessRunner(), p.raw, 'main'), ['scan.bin'])
    // Content that is not the raw data's stays refused, saved or restored.
    await rm(join(p.raw, 'scan.bin'))
    await put(p.raw, 'scan.bin', 'neither\n')
    assert.equal((await p.adapter.runCommand('save', { projectPath: p.raw, message: 'x' })).userError?.code, 'RAW_IS_READ_ONLY')
    git(p.raw, 'checkout', '-q', '--', 'scan.bin')
    const restored = await p.adapter.runCommand('restoreFileFromCommit', { projectPath: p.raw, commitHash: before, paths: ['scan.bin'] })
    assert.equal(restored.ok, true, JSON.stringify(restored.userError) + restored.stderr)
    const saved = await p.adapter.runCommand('save', { projectPath: p.raw, message: 'undo' })
    assert.equal(saved.ok, true, JSON.stringify(saved.userError) + saved.stderr)
    assert.deepEqual(await rawViolations(new ProcessRunner(), p.raw, 'main'), [])
  })
}
