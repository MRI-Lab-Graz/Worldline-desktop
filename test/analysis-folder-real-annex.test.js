// Each analysis opens in a folder of its own, made from the raw data folder. Real DataLad, bare "server" repositories.
import test from './helpers-annex-part.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFile, mkdir, mkdtemp, readFile, readdir, readlink, rename, symlink, writeFile } from 'node:fs/promises'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { analysisFolderName, createAnalysisFolder, getNewRawData, planAnalysisFolder } from '../src/datalad/analysis-folder.js'
import { analysisInfo, analysisRefusal, startAnalysis } from '../src/datalad/analysis.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'
import { findExecVectors } from '../src/gui/folder-trust.js'
import { onlyAdjusted, settle } from './helpers-adjusted.js'

const config = join(mkdtempSync(join(tmpdir(), 'dlad-folder-config-')), 'gitconfig')
writeFileSync(config, '[user]\n\tname = Ana\n\temail = ana@example.org\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n')
process.env.GIT_CONFIG_GLOBAL = config

const has = (command, args) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = !(has('datalad', ['--version']) && has('git', ['annex', 'version'])) && 'git-annex and datalad are needed'
const noPlain = !skip && onlyAdjusted() && 'git-annex has no plain branches here'
const git = (cwd, ...args) => execFileSync('git', ['-c', 'protocol.file.allow=always', '-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()
const datalad = (cwd, ...args) => execFileSync('datalad', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' })
const runner = new ProcessRunner()
const adapter = new DataLadAdapter({ runner })
const BINARY = Buffer.from([0, 1, 2, 3, 0, 255])
// Windows: git-annex checks out "adjusted/<branch>(unlocked)"; these name the branch underneath.
const branchOf = (dir) => git(dir, 'symbolic-ref', '--short', 'HEAD').replace(/^adjusted\/(.+)\([^)]*\)$/, '$1')
const tipOf = (dir) => git(dir, 'rev-parse', `refs/heads/${branchOf(dir)}`)
const adjust = (dir) => { if (!git(dir, 'symbolic-ref', '--short', 'HEAD').startsWith('adjusted/')) git(dir, 'annex', 'adjust', '--unlock') }

async function put(dir, name, text = `${name}\n`) {
  await mkdir(dirname(join(dir, name)), { recursive: true })
  await writeFile(join(dir, name), text)
}

async function bare(path) {
  await mkdir(path, { recursive: true })
  git(path, 'init', '-q', '--bare', '-b', 'main')
  git(path, 'annex', 'init', '-q')
  return path
}

// Every file under `dir`, the .git folders included, with its content: "left byte-identical".
async function snapshot(dir, at = '', found = {}) {
  for (const entry of await readdir(join(dir, at), { withFileTypes: true })) {
    const name = at ? `${at}/${entry.name}` : entry.name
    if (entry.isDirectory()) await snapshot(dir, name, found)
    else if (entry.isSymbolicLink()) found[name] = `-> ${await readlink(join(dir, name))}`
    else found[name] = (await readFile(join(dir, name))).toString('base64')
  }
  return found
}

// Raw data with a nested subject (a text file in git, a binary one in git-annex), maybe on a server, one analysis.
async function rawProject({ server = true, start = true, name = 'my study é', before = async () => {} } = {}) {
  const root = await mkdtemp(join(tmpdir(), 'dlad folder ü '))
  const raw = join(root, name)
  datalad(root, 'create', '-c', 'text2git', raw)
  datalad(raw, 'create', '-c', 'text2git', '-d', '.', 'sub-01')
  await put(raw, 'participants.tsv')
  await put(raw, 'sub-01/notes.txt')
  await put(raw, 'sub-01/scan.dat', BINARY)
  datalad(raw, 'save', '-d', '.', '-r', '-m', 'raw')
  const p = { root, raw, sub: join(raw, 'sub-01') }
  if (server) {
    p.server = await bare(join(root, 'server'))
    p.serverSub = await bare(join(root, 'server', 'sub-01'))
    git(raw, 'remote', 'add', 'origin', p.server)
    git(p.sub, 'remote', 'add', 'origin', p.serverSub)
    datalad(raw, 'push', '-r', '--to', 'origin')
    for (const dir of [raw, p.sub]) git(dir, 'branch', '-q', '--set-upstream-to=origin/main', 'main')
  }
  await before(p)
  if (start) assert.deepEqual(await startAnalysis(runner, raw, { name: 'analysis/a' }), { ok: true, branch: 'analysis/a' })
  p.folder = join(root, `${analysisFolderName(raw, 'analysis/a')}`)
  return p
}

const create = (p, branch = 'analysis/a', options) => createAnalysisFolder(adapter, p.raw, branch, options)
async function created(p, branch = 'analysis/a') {
  const result = await create(p, branch)
  assert.deepEqual({ ok: result.ok, created: result.created, reason: result.reason }, { ok: true, created: true, reason: undefined })
  return result.path
}
const missing = async (path) => assert.equal(await readdir(path).catch((error) => error.code), 'ENOENT')

// The folder behaves as an analysis.
async function behavesAsAnalysis(dir) {
  const info = await analysisInfo(runner, dir)
  assert.deepEqual([info.kind, info.current, info.rawBranch], ['analysis', 'analysis/a', 'main'])
  // Not `git status`: on an adjusted branch a nested folder always shows there.
  assert.deepEqual((await adapter.getWorkingTreeStatus(dir)).files, [])
  await put(dir, 'result.txt')
  const saved = await adapter.runCommand('save', { projectPath: dir, message: 'a result' })
  assert.equal(saved.ok, true, saved.stderr)
  assert.deepEqual((await adapter.getWorkingTreeStatus(dir)).files, [])
  await appendFile(join(dir, 'participants.tsv'), 'edited\n')
  assert.equal((await analysisRefusal(runner, 'save', { projectPath: dir, message: 'x' }))?.code, 'RAW_IS_READ_ONLY')
  git(dir, 'checkout', '-q', '--', 'participants.tsv')
}

test('the folder name is the project and the analysis, safe on Windows', () => {
  const name = (project, branch) => analysisFolderName(join(tmpdir(), project), branch)
  assert.equal(name('study', 'analysis/freesurfer'), 'study-freesurfer')
  assert.equal(name('my study é', 'analysis/a/b'), 'my-study-é-a-b')
  assert.equal(name('studie', 'analysis/Größe_1.2'), 'studie-Größe_1.2')
  assert.equal(name('研究', 'तुलना'), '研究-तुलना')
  assert.equal(name('p', 'analysis/x<y>"z|w'), 'p-x-y--z-w')
  assert.equal(name('p', 'analysis/x. . '), 'p-x')
  assert.equal(name('p', 'analysis/con'), 'p-con')
  for (const reserved of ['con', 'NUL', 'aux', 'com1', 'lpt9', 'prn']) {
    assert.equal(name(`${reserved}.v2`, 'analysis/a'), `${reserved}_.v2-a`)
  }
  assert.equal(name('console.v2', 'analysis/a'), 'console.v2-a')
})

test('opening from a server project: raw folder untouched, subjects installed, pointed at the server', { skip }, async () => {
  const p = await rawProject()
  git(p.raw, 'config', 'worldline.sourceAccepts', 'yes')
  const before = await snapshot(p.raw)
  assert.deepEqual(await planAnalysisFolder(runner, p.raw, 'analysis/a'), { path: p.folder, state: 'new' })
  const dir = await created(p)
  assert.equal(dir, p.folder)
  assert.deepEqual(await snapshot(p.raw), before)

  const sub = join(dir, 'sub-01')
  assert.equal(branchOf(dir), 'analysis/a')
  assert.equal(git(dir, 'remote', 'get-url', 'origin'), p.server)
  assert.equal(git(sub, 'remote', 'get-url', 'origin'), p.serverSub)
  assert.equal(branchOf(sub), 'main')
  assert.equal(tipOf(sub), git(dir, 'rev-parse', 'refs/heads/analysis/a:sub-01'))
  assert.ok(git(sub, 'config', 'annex.uuid'))
  // "+" on an adjusted branch: git-annex's own commit lies above the recorded one.
  assert.match(git(dir, 'submodule', 'status'), noPlain ? /^\+[0-9a-f]{40} sub-01/ : /^ ?[0-9a-f]{40} sub-01/)
  assert.equal(git(dir, 'symbolic-ref', 'refs/remotes/origin/HEAD'), 'refs/remotes/origin/main')
  assert.equal(git(dir, 'config', 'worldline.rawbranch'), 'main')
  assert.equal(git(dir, 'config', 'worldline.rawfolder'), p.raw)
  assert.equal(git(dir, 'config', 'worldline.ready'), 'true')
  assert.equal(git(dir, 'config', 'core.longpaths'), 'true')
  // Not sent yet, so nothing claims the server has this analysis.
  assert.equal(git(dir, 'for-each-ref', 'refs/remotes/origin/analysis'), '')
  assert.deepEqual(await findExecVectors(dir), [])
  assert.deepEqual(await planAnalysisFolder(runner, p.raw, 'analysis/a'), { path: dir, state: 'ready' })
  assert.deepEqual(await create(p), { ok: true, path: dir, created: false })

  // Data only on request, and then it can be had.
  await assert.rejects(readFile(join(sub, 'scan.dat')).then((data) => assert.deepEqual(data, BINARY)))
  datalad(sub, 'get', '--', 'scan.dat')
  assert.deepEqual(await readFile(join(sub, 'scan.dat')), BINARY)
  await behavesAsAnalysis(dir)
  assert.deepEqual(await snapshot(p.raw), before)
})

test('raw saves not yet sent are there, and sending the analysis leaves the server raw data alone', { skip }, async () => {
  const p = await rawProject({
    before: async (p) => {
      await put(p.raw, 'sub-01/unsent.txt')
      await put(p.raw, 'unsent.txt')
      datalad(p.raw, 'save', '-d', '.', '-r', '-m', 'unsent')
    }
  })
  const serverMain = git(p.server, '--git-dir=.', 'rev-parse', 'main')
  const dir = await created(p)
  assert.equal(await readFile(join(dir, 'unsent.txt'), 'utf8'), 'unsent.txt\n')
  assert.equal(await readFile(join(dir, 'sub-01', 'unsent.txt'), 'utf8'), 'sub-01/unsent.txt\n')
  // origin says what the server has; the raw branch here says what the raw folder has.
  assert.equal(git(dir, 'rev-parse', 'origin/main'), serverMain)
  assert.equal(git(dir, 'rev-parse', 'main'), git(p.raw, 'rev-parse', 'main'))
  await behavesAsAnalysis(dir)
  const sent = await adapter.runCommand('push', { projectPath: dir, remoteName: 'origin' })
  assert.equal(sent.ok, true, sent.stdout + sent.stderr)
  assert.equal(git(p.server, '--git-dir=.', 'rev-parse', 'main'), serverMain)
  assert.equal(git(p.server, '--git-dir=.', 'rev-parse', 'analysis/a'), git(dir, 'rev-parse', 'analysis/a'))
})

test('without a server the folder takes from the raw data folder', { skip }, async () => {
  const p = await rawProject({ server: false })
  git(p.raw, 'config', 'worldline.sourceAccepts', 'no')
  const before = await snapshot(p.raw)
  const dir = await created(p)
  assert.deepEqual(await snapshot(p.raw), before)
  assert.equal(git(dir, 'remote', 'get-url', 'origin'), p.raw)
  assert.equal(git(join(dir, 'sub-01'), 'remote', 'get-url', 'origin'), p.sub)
  assert.deepEqual(await findExecVectors(dir), [])
  datalad(join(dir, 'sub-01'), 'get', '--', 'scan.dat')
  assert.deepEqual(await readFile(join(dir, 'sub-01', 'scan.dat')), BINARY)
  await behavesAsAnalysis(dir)
})

test('an analysis known only from the server opens', { skip }, async () => {
  const p = await rawProject()
  git(p.raw, 'push', '-q', 'origin', 'analysis/a')
  git(p.raw, 'fetch', '-q', 'origin')
  git(p.raw, 'branch', '-q', '-D', 'analysis/a')
  const dir = await created(p)
  assert.equal(tipOf(dir), git(p.raw, 'rev-parse', 'origin/analysis/a'))
  assert.equal(git(dir, 'rev-parse', '--abbrev-ref', 'analysis/a@{upstream}'), 'origin/analysis/a')
  await behavesAsAnalysis(dir)
})

// Windows: git-annex keeps the folders on an adjusted branch.
test('a raw data folder on adjusted branches opens, and an adjusted analysis folder is still its own', { skip }, async () => {
  const p = await rawProject()
  adjust(p.sub)
  adjust(p.raw)
  const dir = await created(p)
  assert.equal(branchOf(join(dir, 'sub-01')), 'main')
  adjust(dir)
  assert.deepEqual(await planAnalysisFolder(runner, p.raw, 'analysis/a'), { path: dir, state: 'ready' })
})

test('folders nested inside subjects come too; one the raw data folder never installed stays empty', { skip }, async () => {
  const p = await rawProject({
    server: false,
    before: async (p) => {
      datalad(p.sub, 'create', '-c', 'text2git', '-d', '.', 'ses-1')
      await put(p.sub, 'ses-1/run.txt')
      datalad(p.raw, 'create', '-c', 'text2git', '-d', '.', 'sub-02')
      datalad(p.sub, 'create', '-c', 'text2git', '-d', '.', 'ses-2')
      datalad(p.raw, 'save', '-d', '.', '-r', '-m', 'sessions')
    }
  })
  await rename(join(p.raw, 'sub-02'), join(p.root, 'sub-02 away'))
  await mkdir(join(p.raw, 'sub-02'))
  await rename(join(p.sub, 'ses-2'), join(p.root, 'ses-2 away'))
  await mkdir(join(p.sub, 'ses-2'))
  const dir = await created(p)
  assert.equal(await readFile(join(dir, 'sub-01', 'ses-1', 'run.txt'), 'utf8'), 'ses-1/run.txt\n')
  assert.deepEqual(await readdir(join(dir, 'sub-02')), [])
  assert.deepEqual(await readdir(join(dir, 'sub-01', 'ses-2')), [])
  assert.deepEqual(await findExecVectors(dir), [])
  await behavesAsAnalysis(dir)
})

// A result folder made in the analysis, listed with `url`, then the analysis sent and fetched into the raw folder.
async function sentResults(url) {
  const p = await rawProject()
  const first = await created(p)
  datalad(first, 'create', '-c', 'text2git', '-d', '.', join('derivatives', 'fs'))
  const folder = join(first, 'derivatives', 'fs')
  await put(folder, 'out.txt')
  // Through the app, as a person does: on Windows its Save also records the results folder's new version (git-annex does not).
  const saved = await adapter.runCommand('save', { projectPath: first, message: 'results' })
  assert.equal(saved.ok, true, saved.stderr)
  if (url) {
    git(first, 'config', '-f', '.gitmodules', 'submodule.derivatives/fs.url', url(p))
    git(first, 'commit', '-qm', 'url', '--', '.gitmodules')
    settle(first)
  }
  await bare(join(p.server, 'derivatives', 'fs'))
  git(folder, 'push', '-q', join(p.server, 'derivatives', 'fs'), 'main', '+git-annex')
  git(first, 'push', '-q', 'origin', 'analysis/a')
  git(p.raw, 'fetch', '-q', 'origin')
  git(p.raw, 'branch', '-q', '-f', 'analysis/a', 'origin/analysis/a')
  await rename(first, `${first} before`)
  return p
}

test('a folder only the analysis has comes from the address', { skip }, async () => {
  const p = await sentResults()
  const dir = await created(p)
  const folder = join(dir, 'derivatives', 'fs')
  assert.equal(await readFile(join(folder, 'out.txt'), 'utf8'), 'out.txt\n')
  assert.equal(tipOf(folder), git(dir, 'rev-parse', 'refs/heads/analysis/a:derivatives/fs'))
  assert.equal(git(folder, 'remote', 'get-url', 'origin'), `${p.server}/derivatives/fs`)
  assert.ok(git(folder, 'config', 'annex.uuid'))
  assert.deepEqual(await findExecVectors(dir), [])
  assert.deepEqual((await adapter.getWorkingTreeStatus(dir)).files, [])
})

// What the dataset itself names must not run anything, nor reach into folders of this computer.
for (const [what, url] of [
  ['a command', (p) => `ext::sh -c "touch% '${join(p.root, 'ran')}'"`],
  ['a command with a space in front', (p) => ` ext::sh -c "touch% '${join(p.root, 'ran')}'"`],
  ['a folder of this computer', (p) => join(p.server, 'derivatives', 'fs')],
  ['a file address', (p) => `file://${join(p.server, 'derivatives', 'fs')}`],
  ['a way out of the address', () => './../server/derivatives/fs'],
  ['an option', () => '--upload-pack=false']
]) {
  test(`a nested folder whose address is ${what} is not downloaded`, { skip }, async () => {
    const p = await sentResults(url)
    const result = await create(p)
    assert.equal(result.ok, true, result.reason)
    assert.equal(result.reason, 'Not downloaded: derivatives/fs.')
    assert.deepEqual(await readdir(join(result.path, 'derivatives', 'fs')), [])
    await missing(join(p.root, 'ran'))
  })
}

// A server address the dataset names is asked, with every other way of reaching it switched off.
test('a plain server address in the dataset is tried with network transports only', { skip }, async () => {
  const p = await sentResults(() => 'https://example.invalid/fs.git')
  const clones = []
  class Spy extends ProcessRunner {
    async run(command, args, options) {
      if (args[0] === 'clone') clones.push([args.at(-2), options.env])
      return super.run(command, args, options)
    }
  }
  const result = await createAnalysisFolder(new DataLadAdapter({ runner: new Spy() }), p.raw, 'analysis/a')
  assert.equal(result.reason, 'Not downloaded: derivatives/fs.')
  assert.deepEqual(clones, [['https://example.invalid/fs.git', { GIT_ALLOW_PROTOCOL: 'https:http:ssh:git' }]])
})

test('a folder that is something else is refused and left as it is', { skip }, async () => {
  const p = await rawProject()
  await put(p.folder, 'mine.txt')
  const before = await snapshot(p.folder)
  assert.deepEqual(await planAnalysisFolder(runner, p.raw, 'analysis/a'), { path: p.folder, state: 'occupied' })
  assert.deepEqual(await create(p), { ok: false, path: p.folder, reason: `There is already something else at ${p.folder}. Rename or move it, then try again.` })
  assert.deepEqual(await snapshot(p.folder), before)
})

test('two analyses whose names give the same folder: the second is refused', { skip }, async () => {
  const p = await rawProject({ start: false })
  for (const name of ['analysis/x/y', 'analysis/x-y']) await startAnalysis(runner, p.raw, { name })
  const dir = await created(p, 'analysis/x/y')
  const before = await snapshot(dir)
  assert.deepEqual(await planAnalysisFolder(runner, p.raw, 'analysis/x-y'), { path: dir, state: 'occupied' })
  assert.equal((await create(p, 'analysis/x-y')).ok, false)
  assert.deepEqual(await snapshot(dir), before)
})

test('the folder of another project with the same names is not this one', { skip }, async () => {
  const p = await rawProject()
  const dir = await created(p)
  git(dir, 'config', 'worldline.rawfolder', join(p.root, 'elsewhere'))
  assert.equal((await planAnalysisFolder(runner, p.raw, 'analysis/a')).state, 'occupied')
})

for (const step of ['init', 'fetch', 'reset', 'annex']) {
  test(`stopped at ${step}: the unfinished folder is reported and never reused or deleted`, { skip }, async () => {
    const p = await rawProject()
    const stop = new AbortController()
    class Stopping extends ProcessRunner {
      async run(command, args, options) {
        if (args.includes(step) && options?.signal) stop.abort()
        return super.run(command, args, options)
      }
    }
    const reason = `An unfinished folder is in the way: ${p.folder}. Delete or rename it, then choose Open again.`
    const result = await createAnalysisFolder(new DataLadAdapter({ runner: new Stopping() }), p.raw, 'analysis/a', { signal: stop.signal })
    assert.deepEqual(result, { ok: false, path: p.folder, reason })
    assert.deepEqual(await planAnalysisFolder(runner, p.raw, 'analysis/a'), { path: p.folder, state: 'occupied' })
    const before = await snapshot(p.folder)
    assert.deepEqual(await create(p), { ok: false, path: p.folder, reason })
    assert.deepEqual(await snapshot(p.folder), before)
  })
}

test('a branch that is no analysis, and a folder that is already an analysis folder, are refused', { skip }, async () => {
  const p = await rawProject()
  git(p.raw, 'branch', 'side')
  for (const branch of ['side', 'main', 'nothing', '-x']) {
    const result = await create(p, branch)
    assert.equal(result.ok, false, branch)
    assert.ok(result.reason, branch)
  }
  assert.deepEqual((await readdir(p.root)).sort(), ['my study é', 'server'])
  const dir = await created(p)
  const again = await createAnalysisFolder(adapter, dir, 'analysis/a')
  assert.deepEqual([again.ok, again.reason], [false, 'Open analyses from the raw data folder.'])
})

const NOT_CONNECTED = 'The raw data is not connected to its server. Send it once from the raw data folder, then try again.'
const originOf = (dir) => git(dir, 'remote', 'get-url', 'origin')
const noUpstream = (p) => { git(p.raw, 'branch', '--unset-upstream', 'main') }

// Sent by hand, so no branch says which server it belongs to.
for (const [what, prepare] of [
  ['origin and its default branch', (p) => git(p.raw, 'remote', 'set-head', 'origin', 'main')],
  ['origin alone', () => {}],
  ['another name with a default branch', (p) => {
    git(p.raw, 'remote', 'rename', 'origin', 'lab')
    git(p.raw, 'remote', 'set-head', 'lab', 'main')
  }]
]) {
  test(`without an upstream the server is still found: ${what}`, { skip }, async () => {
    const p = await rawProject()
    noUpstream(p)
    prepare(p)
    const dir = await created(p)
    assert.equal(originOf(dir), p.server)
    assert.equal(git(dir, 'rev-parse', 'origin/main'), git(p.raw, 'rev-parse', 'main'))
  })
}

test('a server that cannot be chosen is refused, never replaced by the raw data folder', { skip }, async () => {
  const p = await rawProject()
  noUpstream(p)
  git(p.raw, 'remote', 'rename', 'origin', 'lab')
  assert.deepEqual(await create(p), { ok: false, path: p.folder, reason: NOT_CONNECTED })
  await missing(p.folder)
})

const detach = (p) => { git(p.sub, 'checkout', '-q', '--detach') }

for (const [what, prepare] of [
  ['its origin', () => {}],
  ['the server that has the version', (p) => {
    git(p.sub, 'branch', '--unset-upstream', 'main')
    git(p.sub, 'remote', 'rename', 'origin', 'lab')
    git(p.sub, 'remote', 'add', 'empty', join(p.root, 'nowhere'))
  }]
]) {
  test(`a subject on no branch still points at ${what}`, { skip }, async () => {
    const p = await rawProject()
    prepare(p)
    detach(p)
    const dir = await created(p)
    assert.equal(originOf(join(dir, 'sub-01')), p.serverSub)
  })
}

for (const [what, prepare] of [
  ['cannot be chosen', (p) => {
    detach(p)
    git(p.sub, 'remote', 'remove', 'origin')
    git(p.sub, 'remote', 'add', 'lab', p.serverSub)
  }],
  ['cannot be copied', (p) => { git(p.sub, 'remote', 'set-url', 'origin', 'https://ana:secret@example.org/sub.git') }]
]) {
  test(`a subject whose server ${what} is named, not taken from the raw data folder`, { skip }, async () => {
    const p = await rawProject()
    prepare(p)
    const result = await create(p)
    assert.deepEqual([result.ok, result.reason], [true, 'Not downloaded: sub-01.'])
    assert.deepEqual(await readdir(join(result.path, 'sub-01')), [])
  })
}

// What nesting adds to a subject after a download is a place to fetch from, not its server.
test('a subject that only has a download source takes from the raw data folder', { skip }, async () => {
  const p = await rawProject({
    server: false,
    before: async (p) => { git(p.sub, 'remote', 'add', 'download-only-lab', join(p.root, 'elsewhere')) }
  })
  const dir = await created(p)
  assert.equal(originOf(join(dir, 'sub-01')), p.sub)
})

test('without a server no adjusted branch is offered as the server\'s', { skip }, async () => {
  const p = await rawProject({ server: false })
  adjust(p.sub)
  adjust(p.raw)
  const dir = await created(p)
  for (const repo of [dir, join(dir, 'sub-01')]) {
    assert.equal(git(repo, 'for-each-ref', 'refs/remotes/origin/adjusted'), '')
  }
})

test('a project folder that is gone is refused, not an error', { skip }, async () => {
  const p = await rawProject()
  await created(p)
  await rename(p.raw, `${p.raw} moved`)
  assert.deepEqual(await planAnalysisFolder(runner, p.raw, 'analysis/a'), { path: p.folder, state: 'occupied' })
  assert.equal((await create(p)).ok, false)
})

// A server that is a folder: what lies below it must be there itself, not behind a link.
test('a nested folder behind a link in a server folder is not downloaded', { skip }, async () => {
  const p = await sentResults()
  const there = join(p.server, 'derivatives', 'fs')
  await rename(there, join(p.root, 'private'))
  await symlink(join(p.root, 'private'), there, 'junction')
  const result = await create(p)
  assert.deepEqual([result.ok, result.reason], [true, 'Not downloaded: derivatives/fs.'])
  assert.deepEqual(await readdir(join(result.path, 'derivatives', 'fs')), [])
})

test('a server address with a password is not copied', { skip }, async () => {
  const p = await rawProject()
  git(p.raw, 'remote', 'set-url', 'origin', 'https://ana:secret@example.org/study.git')
  const result = await create(p)
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'The server address of this project cannot be copied (it holds a password or is not a plain address).')
  await missing(p.folder)
})

// Task 7 leftovers.
test('a recorded version that only an adjusted branch reaches does not stop creation', { skip }, async () => {
  const p = await rawProject()
  // What a parent saved by hand can record: git-annex's own commit, on no branch but the adjusted one.
  adjust(p.sub)
  git(p.raw, 'add', 'sub-01')
  git(p.raw, 'commit', '-qm', 'records the adjusted commit')
  settle(p.raw)
  git(p.raw, 'branch', '-q', '-f', 'analysis/a', git(p.raw, 'commit-tree', '-p', 'main', '-m', 'mark', git(p.raw, 'merge-tree', '--write-tree', `--merge-base=main~1`, 'main', 'analysis/a')))
  const recorded = git(p.raw, 'rev-parse', 'main:sub-01')
  assert.equal(git(p.sub, 'branch', '--contains', recorded, '--format=%(refname:short)'), 'adjusted/main(unlocked)')
  const dir = await created(p)
  assert.equal(git(join(dir, 'sub-01'), 'rev-parse', 'refs/heads/main'), recorded)
})

test('a folder of a server that is no repository is never taken for the repository beside it', { skip }, async () => {
  const p = await sentResults()
  const there = join(p.server, 'derivatives', 'fs')
  await rename(there, join(p.root, 'private'))
  await mkdir(there)
  await symlink(join(p.root, 'private'), `${there}.git`, 'junction')
  const result = await create(p)
  assert.deepEqual([result.ok, result.reason], [true, 'Not downloaded: derivatives/fs.'])
  assert.deepEqual(await readdir(join(result.path, 'derivatives', 'fs')), [])
})

// Get new raw data.

// New raw data arrives: a file, a changed subject and a new subject, saved in the raw data folder and (usually) sent.
async function moreRaw(p, { send = true, subject = 'sub-02' } = {}) {
  await put(p.raw, 'new.txt')
  await put(p.raw, 'sub-01/more.txt')
  datalad(p.raw, 'create', '-c', 'text2git', '-d', '.', subject)
  await put(p.raw, `${subject}/a.txt`)
  await put(p.raw, `${subject}/scan.dat`, BINARY)
  datalad(p.raw, 'save', '-d', '.', '-r', '-m', 'more raw')
  if (p.server) {
    const there = await bare(join(p.server, subject))
    git(join(p.raw, subject), 'remote', 'add', 'origin', there)
    if (send) datalad(p.raw, 'push', '-r', '--to', 'origin')
  }
}

// An analysis folder with a saved result; adjusted: as on Windows.
async function working(p, { adjusted = false } = {}) {
  const dir = await created(p)
  if (adjusted) {
    adjust(join(dir, 'sub-01'))
    adjust(dir)
  }
  await put(dir, 'result.txt')
  const saved = await adapter.runCommand('save', { projectPath: dir, message: 'a result' })
  assert.equal(saved.ok, true, saved.stderr)
  return dir
}

const get = (dir, options) => getNewRawData(adapter, dir, options)
const refs = (repo) => git(repo, '--git-dir=.', 'for-each-ref', '--format=%(refname) %(objectname)')
const rawRefsOf = (p) => [p.server, p.serverSub].map((repo) => refs(repo).split('\n').filter((line) => /refs\/heads\/main /.test(line)).join())
const messages = (result) => result.warnings.map((warning) => warning.message)
const save = (dir, message) => adapter.runCommand('save', { projectPath: dir, message })
const send = (dir) => adapter.runCommand('push', { projectPath: dir, remoteName: 'origin' })
const recordedIn = (dir, path) => git(dir, 'rev-parse', `HEAD:${path}`)
const atRecorded = (dir, path) => assert.equal(tipOf(join(dir, path)), recordedIn(dir, path), path)

async function arrived(dir, subject = 'sub-02') {
  assert.equal(await readFile(join(dir, 'new.txt'), 'utf8'), 'new.txt\n')
  assert.equal(await readFile(join(dir, 'sub-01', 'more.txt'), 'utf8'), 'sub-01/more.txt\n')
  assert.equal(await readFile(join(dir, subject, 'a.txt'), 'utf8'), `${subject}/a.txt\n`)
  assert.equal(await readFile(join(dir, 'result.txt'), 'utf8'), 'result.txt\n')
  atRecorded(dir, 'sub-01')
  atRecorded(dir, subject)
  // Never data content.
  await assert.rejects(readFile(join(dir, subject, 'scan.dat')).then((data) => assert.deepEqual(data, BINARY)))
}

for (const adjusted of [false, true]) {
  const how = adjusted ? 'on adjusted branches' : 'on plain branches'
  for (const server of [true, false]) {
    test(`new raw data arrives ${how}, ${server ? 'from the server' : 'from the raw data folder'}`, { skip: skip || (!adjusted && noPlain) }, async () => {
      const p = await rawProject({ server })
      const dir = await working(p, { adjusted })
      await moreRaw(p)
      const before = await snapshot(p.raw)
      const there = server && rawRefsOf(p)
      assert.deepEqual(await get(dir), { ok: true, warnings: [] })
      await arrived(dir)
      assert.deepEqual(await snapshot(p.raw), before)
      assert.equal(branchOf(dir), 'analysis/a')
      assert.equal(git(dir, 'symbolic-ref', '--short', 'HEAD').startsWith('adjusted/'), adjusted)
      assert.deepEqual(await findExecVectors(dir), [])
      assert.equal(git(join(dir, 'sub-02'), 'remote', 'get-url', 'origin'), server ? join(p.server, 'sub-02') : join(p.raw, 'sub-02'))
      assert.deepEqual((await adapter.getWorkingTreeStatus(dir)).files, [])
      // The new data can be had on request.
      datalad(join(dir, 'sub-02'), 'get', '--', 'scan.dat')
      assert.deepEqual(await readFile(join(dir, 'sub-02', 'scan.dat')), BINARY)
      await put(dir, 'second.txt')
      assert.equal((await save(dir, 'second')).ok, true)
      assert.deepEqual(await get(dir), { ok: true, warnings: [] })
      if (server) {
        const sent = await send(dir)
        assert.equal(sent.ok, true, sent.stdout + sent.stderr)
        assert.deepEqual(rawRefsOf(p), there)
        assert.equal(git(p.server, '--git-dir=.', 'rev-parse', 'analysis/a'), git(dir, 'rev-parse', 'analysis/a'))
      }
    })
  }

  for (const keep of ['theirs', 'abort']) {
    test(`a result that collides with new raw data is a merge to ${keep === 'abort' ? 'cancel' : 'finish'}, ${how}`, { skip: skip || (!adjusted && noPlain) }, async () => {
      const p = await rawProject()
      const dir = await working(p, { adjusted })
      await put(dir, 'new.txt', 'my own\n')
      assert.equal((await save(dir, 'mine')).ok, true)
      const before = git(dir, 'rev-parse', 'analysis/a')
      await moreRaw(p)
      const result = await get(dir)
      assert.deepEqual([result.ok, result.conflicts], [true, true], messages(result).join())
      assert.match(messages(result).join(), /new\.txt/)
      const status = await adapter.getWorkingTreeStatus(dir)
      assert.equal(status.mergeInProgress, true)
      assert.equal((await get(dir)).ok, false, 'not while a merge is open')
      if (keep === 'abort') {
        const aborted = await adapter.runCommand('abortMerge', { projectPath: dir })
        assert.equal(aborted.ok, true, aborted.stderr)
        assert.equal(git(dir, 'rev-parse', 'analysis/a'), before)
        assert.equal(await readFile(join(dir, 'new.txt'), 'utf8'), 'my own\n')
      } else {
        await adapter.resolveConflict(dir, 'new.txt', 'theirs')
        const finished = await adapter.runCommand('finishMerge', { projectPath: dir })
        assert.equal(finished.ok, true, finished.stderr)
        assert.deepEqual(messages(finished), ['Choose Get new raw data again to finish bringing in the subject folders.'])
        assert.deepEqual(await get(dir), { ok: true, warnings: [] })
        await arrived(dir)
        const sent = await send(dir)
        assert.equal(sent.ok, true, sent.stdout + sent.stderr)
      }
      assert.equal(git(dir, 'symbolic-ref', '--short', 'HEAD').startsWith('adjusted/'), adjusted)
      assert.deepEqual((await adapter.getWorkingTreeStatus(dir)).files, [])
    })
  }
}

test('keeping the result instead of the new raw file is refused', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p)
  await put(dir, 'new.txt', 'my own\n')
  await save(dir, 'mine')
  await moreRaw(p)
  assert.equal((await get(dir)).conflicts, true)
  await adapter.resolveConflict(dir, 'new.txt', 'ours')
  assert.equal((await adapter.runCommand('finishMerge', { projectPath: dir })).userError?.code, 'RAW_IS_READ_ONLY')
})

test('raw saves not yet sent are mentioned and not brought in', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p)
  await put(p.raw, 'unsent.txt')
  datalad(p.raw, 'save', '-m', 'one')
  assert.deepEqual(messages(await get(dir)), ['1 save in your raw data folder is not sent yet, so it is not included.'])
  await put(p.raw, 'unsent-2.txt')
  datalad(p.raw, 'save', '-m', 'two')
  assert.deepEqual(messages(await get(dir)), ['2 saves in your raw data folder are not sent yet, so they are not included.'])
  await missing(join(dir, 'unsent.txt'))
})

test('only the raw data branch comes in', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p, { adjusted: true })
  const extra = git(dir, 'commit-tree', 'main^{tree}', '-p', 'analysis/a', '-m', 'EXTRA')
  git(dir, 'update-ref', 'refs/heads/synced/analysis/a', extra)
  git(p.server, '--git-dir=.', 'update-ref', 'refs/heads/other', git(p.server, '--git-dir=.', 'commit-tree', 'main^{tree}', '-p', 'main', '-m', 'OTHER'))
  await moreRaw(p)
  assert.equal((await get(dir)).ok, true)
  assert.doesNotMatch(git(dir, 'log', '--format=%s', 'analysis/a'), /EXTRA|OTHER/)
  assert.equal(git(dir, 'for-each-ref', 'refs/remotes/origin/other'), '')
})

test('a subject with its own saves or changes is left alone and named', { skip }, async () => {
  for (const kind of ['saved', 'unsaved']) {
    const p = await rawProject()
    const dir = await working(p)
    const sub = join(dir, 'sub-01')
    await put(sub, 'own.txt')
    if (kind === 'saved') datalad(sub, 'save', '-m', 'own')
    const before = tipOf(sub)
    await moreRaw(p)
    const result = await get(dir)
    assert.equal(result.ok, true, kind)
    assert.deepEqual(messages(result), ['Not updated: sub-01. It has its own saves or unsaved changes.'], kind)
    assert.equal(tipOf(sub), before)
    assert.equal(await readFile(join(sub, 'own.txt'), 'utf8'), 'own.txt\n')
    assert.equal(await readFile(join(dir, 'sub-02', 'a.txt'), 'utf8'), 'sub-02/a.txt\n')
  }
})

test('an ignored file is never written over by new raw data', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p)
  await moreRaw(p)
  const ignore = (repo, name) => appendFile(join(repo, '.git', 'info', 'exclude'), `${name}\n`)
  await ignore(dir, 'new.txt')
  await put(dir, 'new.txt', 'mine\n')
  assert.deepEqual(messages(await get(dir)), ['Nothing was brought in. Save your work first: new.txt.'])
  await rename(join(dir, 'new.txt'), join(p.root, 'kept'))
  await ignore(join(dir, 'sub-01'), 'more.txt')
  await put(dir, 'sub-01/more.txt', 'mine\n')
  assert.deepEqual(messages(await get(dir)), ['Not updated: sub-01. It has its own saves or unsaved changes.'])
  assert.equal(await readFile(join(dir, 'sub-01', 'more.txt'), 'utf8'), 'mine\n')
})

test('new subjects the raw data folder does not have come from the server; folders left out stay so', { skip }, async () => {
  const p = await rawProject({
    before: async (p) => {
      datalad(p.raw, 'create', '-c', 'text2git', '-d', '.', 'sub-00')
      datalad(p.raw, 'save', '-d', '.', '-r', '-m', 'zero')
      git(join(p.raw, 'sub-00'), 'remote', 'add', 'origin', await bare(join(p.server, 'sub-00')))
      datalad(p.raw, 'push', '-r', '--to', 'origin')
      await rename(join(p.raw, 'sub-00'), join(p.root, 'sub-00 away'))
      await mkdir(join(p.raw, 'sub-00'))
    }
  })
  const dir = await working(p)
  await moreRaw(p)
  datalad(join(p.raw, 'sub-02'), 'create', '-c', 'text2git', '-d', '.', 'ses-1')
  await put(p.raw, 'sub-02/ses-1/run.txt')
  datalad(p.raw, 'save', '-d', '.', '-r', '-m', 'session')
  await bare(join(p.server, 'sub-02', 'ses-1'))
  git(join(p.raw, 'sub-02', 'ses-1'), 'remote', 'add', 'origin', join(p.server, 'sub-02', 'ses-1'))
  datalad(p.raw, 'push', '-r', '--to', 'origin')
  await rename(join(p.raw, 'sub-02'), join(p.root, 'sub-02 away'))
  await mkdir(join(p.raw, 'sub-02'))
  assert.deepEqual(await get(dir), { ok: true, warnings: [] })
  assert.equal(await readFile(join(dir, 'sub-02', 'ses-1', 'run.txt'), 'utf8'), 'sub-02/ses-1/run.txt\n')
  assert.equal(git(join(dir, 'sub-02'), 'remote', 'get-url', 'origin'), `${p.server}/sub-02`)
  atRecorded(dir, 'sub-02')
  assert.deepEqual(await readdir(join(dir, 'sub-00')), [])
})

test('a session new inside a subject that moved is installed', { skip }, async () => {
  const p = await rawProject({ server: false })
  const dir = await working(p, { adjusted: true })
  datalad(p.sub, 'create', '-c', 'text2git', '-d', '.', 'ses-1')
  await put(p.sub, 'ses-1/run.txt')
  datalad(p.raw, 'save', '-d', '.', '-r', '-m', 'session')
  assert.deepEqual(await get(dir), { ok: true, warnings: [] })
  assert.equal(await readFile(join(dir, 'sub-01', 'ses-1', 'run.txt'), 'utf8'), 'ses-1/run.txt\n')
})

test('a new subject that cannot be downloaded is named, and the next try brings it', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p)
  await moreRaw(p)
  await rename(join(p.raw, 'sub-02'), join(p.root, 'sub-02 away'))
  await mkdir(join(p.raw, 'sub-02'))
  await rename(join(p.server, 'sub-02'), join(p.root, 'server sub-02 away'))
  const result = await get(dir)
  assert.deepEqual([result.ok, messages(result)], [true, ['Not downloaded: sub-02.']])
  await rename(join(p.root, 'server sub-02 away'), join(p.server, 'sub-02'))
  assert.deepEqual(await get(dir), { ok: true, warnings: [] })
  atRecorded(dir, 'sub-02')
})

test('a folder of results where a new subject belongs is never overwritten', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p)
  await put(dir, 'sub-02/mine.txt')
  await moreRaw(p)
  const before = git(dir, 'rev-parse', 'HEAD')
  const result = await get(dir)
  assert.equal(result.ok, false)
  assert.deepEqual(messages(result), ['Nothing was brought in. Save your work first: sub-02/mine.txt.'])
  assert.equal(git(dir, 'rev-parse', 'HEAD'), before)
  assert.equal(await readFile(join(dir, 'sub-02', 'mine.txt'), 'utf8'), 'sub-02/mine.txt\n')
})

test('unsaved work the new raw data would touch stops it; other unsaved work stays', { skip }, async () => {
  for (const adjusted of [false, true]) {
    const p = await rawProject()
    const dir = await working(p, { adjusted })
    await moreRaw(p)
    await put(dir, 'new.txt', 'unsaved\n')
    const before = git(dir, 'rev-parse', 'analysis/a')
    const refused = await get(dir)
    assert.deepEqual([refused.ok, messages(refused)], [false, ['Nothing was brought in. Save your work first: new.txt.']])
    assert.equal(git(dir, 'rev-parse', 'analysis/a'), before)
    await rename(join(dir, 'new.txt'), join(dir, 'other.txt'))
    assert.deepEqual(await get(dir), { ok: true, warnings: [] })
    assert.equal(await readFile(join(dir, 'other.txt'), 'utf8'), 'unsaved\n')
    await arrived(dir)
  }
})

test('only a real analysis folder on its analysis gets new raw data', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p)
  await moreRaw(p)
  const NOT = 'Open an analysis folder first.'
  assert.deepEqual(await get(p.raw), { ok: false, warnings: [{ message: NOT }] })
  assert.deepEqual(await get(join(dir, 'sub-01')), { ok: false, warnings: [{ message: NOT }] })
  git(dir, 'config', 'worldline.ready', 'false')
  assert.deepEqual(await get(dir), { ok: false, warnings: [{ message: NOT }] })
  git(dir, 'config', 'worldline.ready', 'true')
  const before = git(dir, 'rev-parse', 'HEAD')
  const branch = git(dir, 'branch', '--show-current')
  const tip = tipOf(dir)
  git(dir, 'rm', '-q', '.worldline-analysis.json')
  git(dir, 'commit', '-qm', 'mark gone')
  settle(dir)
  assert.equal((await get(dir)).ok, false)
  git(dir, 'reset', '-q', '--hard', before)
  git(dir, 'update-ref', `refs/heads/${branchOf(dir)}`, tip)
  git(dir, 'checkout', '-q', '-b', 'side')
  assert.equal((await get(dir)).ok, false)
  git(dir, 'checkout', '-q', branch)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), before)
  await missing(join(dir, 'new.txt'))
})

test('raw data that holds analysis work is not brought in', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p)
  assert.deepEqual(await startAnalysis(runner, p.raw, { name: 'analysis/b' }), { ok: true, branch: 'analysis/b' })
  // A merge made on git-annex's adjusted branch never reaches main.
  const branch = git(p.raw, 'branch', '--show-current')
  git(p.raw, 'checkout', '-q', 'main')
  git(p.raw, 'merge', '-q', '--no-edit', 'analysis/b')
  git(p.raw, 'push', '-q', 'origin', 'main')
  git(p.raw, 'checkout', '-q', branch)
  const before = git(dir, 'rev-parse', 'HEAD')
  const result = await get(dir)
  assert.equal(result.ok, false)
  assert.match(messages(result)[0], /analysis work/)
  assert.equal(git(dir, 'rev-parse', 'HEAD'), before)
})

test('a subject only behind is moved, as the save message asks', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p, { adjusted: true })
  await moreRaw(p)
  git(dir, 'fetch', '-q', 'origin', 'main')
  git(dir, '-c', 'submodule.recurse=false', 'annex', 'merge', 'refs/remotes/origin/main')
  await put(dir, 'second.txt')
  const refused = await save(dir, 'second')
  assert.equal(refused.userError?.message, "sub-01 is not at the raw data's version yet. Get new raw data first.")
  assert.deepEqual(await get(dir), { ok: true, warnings: [] })
  const saved = await save(dir, 'second')
  assert.equal(saved.ok, true, saved.userError?.message ?? saved.stderr)
})

test('Stop before the merge changes nothing; Stop after it says what is missing, and the next try finishes', { skip }, async () => {
  const stopAt = async (word) => {
    const p = await rawProject()
    const dir = await working(p)
    await moreRaw(p)
    const stop = new AbortController()
    class Stopping extends ProcessRunner {
      async run(command, args, options) {
        const result = await super.run(command, args, options)
        if (args.includes(word)) stop.abort()
        return result
      }
    }
    const result = await getNewRawData(new DataLadAdapter({ runner: new Stopping() }), dir, { signal: stop.signal })
    return { dir, result }
  }
  const early = await stopAt('fetch')
  assert.deepEqual(early.result, { ok: false, warnings: [{ message: 'Stopped. Nothing was brought in.' }] })
  await missing(join(early.dir, 'new.txt'))
  const late = await stopAt('merge')
  assert.deepEqual([late.result.ok, messages(late.result)], [false, ['Stopped. The new raw data came in, but not every subject folder. Choose Get new raw data again.']])
  assert.deepEqual(await get(late.dir), { ok: true, warnings: [] })
  await arrived(late.dir)
})

// A subject the download of which failed is still new, whatever happens in between.
test('a subject not downloaded is still installed or named after merges that were cancelled', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p)
  await moreRaw(p)
  await rename(join(p.raw, 'sub-02'), join(p.root, 'sub-02 away'))
  await mkdir(join(p.raw, 'sub-02'))
  await rename(join(p.server, 'sub-02'), join(p.root, 'server sub-02 away'))
  assert.deepEqual(messages(await get(dir)), ['Not downloaded: sub-02.'])

  // Another merge, not one of raw data (as "Get updates" would leave it), finished and cancelled.
  const otherMerge = (name) => {
    const blob = execFileSync('git', ['-C', dir, 'hash-object', '-w', '--stdin'], { input: `${name}\n`, encoding: 'utf8' }).trim()
    const other = git(dir, 'commit-tree', '-p', 'HEAD~0', '-m', name, git(dir, 'rev-parse', 'HEAD^{tree}'))
    git(dir, 'update-ref', 'refs/heads/other', other)
    git(dir, 'merge', '-q', '--no-ff', '--no-commit', 'other')
    return blob
  }
  otherMerge('one')
  const aborted = await adapter.runCommand('abortMerge', { projectPath: dir })
  assert.deepEqual([aborted.ok, messages(aborted)], [true, []])

  await put(p.raw, 'result.txt', 'raw one\n')
  datalad(p.raw, 'save', '-m', 'collides')
  git(p.raw, 'push', '-q', 'origin', 'main')
  assert.equal((await get(dir)).conflicts, true)
  assert.equal((await adapter.runCommand('abortMerge', { projectPath: dir })).ok, true)

  await rename(join(dir, 'result.txt'), join(dir, 'my-result.txt'))
  assert.equal((await save(dir, 'renamed')).ok, true)
  assert.deepEqual(messages(await get(dir)), ['Not downloaded: sub-02.'])
  await rename(join(p.root, 'server sub-02 away'), join(p.server, 'sub-02'))
  assert.deepEqual(await get(dir), { ok: true, warnings: [] })
  atRecorded(dir, 'sub-02')
})

test('only a merge of raw data asks for Get new raw data after finishing', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p)
  git(dir, 'config', 'worldline.rawfrom', git(dir, 'rev-parse', 'HEAD'))
  const other = git(dir, 'commit-tree', '-p', 'HEAD', '-m', 'other', git(dir, 'rev-parse', 'HEAD^{tree}'))
  git(dir, 'update-ref', 'refs/heads/synced/analysis/a', other)
  git(dir, 'merge', '-q', '--no-ff', '--no-commit', other)
  const finished = await adapter.runCommand('finishMerge', { projectPath: dir })
  assert.deepEqual([finished.ok, messages(finished)], [true, []], finished.userError?.message ?? finished.stderr)
})

// Participants are taken out of the raw data, for one when consent is withdrawn.
const GONE = 'sub-01 is no longer in the raw data. It is still in this folder and is not saved or sent.'
async function removeSubject(p, path = 'sub-01', repo = p.raw) {
  git(repo, 'rm', '-q', '--cached', path)
  git(repo, 'config', '-f', '.gitmodules', '--remove-section', `submodule.${path}`)
  git(repo, 'add', '.gitmodules')
  git(repo, 'commit', '-qm', `without ${path}`)
  settle(repo)
}

for (const adjusted of [false, true]) {
  const how = adjusted ? 'on adjusted branches' : 'on plain branches'
  test(`a subject taken out of the raw data is never saved or sent, ${how}`, { skip: skip || (!adjusted && noPlain) }, async () => {
    const p = await rawProject()
    const dir = await working(p, { adjusted })
    await removeSubject(p)
    git(p.raw, 'push', '-q', 'origin', 'main')
    assert.deepEqual(await get(dir), { ok: true, warnings: [{ message: GONE }] })
    assert.deepEqual(await get(dir), { ok: true, warnings: [{ message: GONE }] }, 'still said the next time')
    await put(dir, 'r2.txt')
    const refusedFor = async (command, request) => {
      const result = await adapter.runCommand(command, { projectPath: dir, message: 'x', ...request })
      assert.equal(result.userError?.code, 'REMOVED_FROM_RAW', `${command} ${JSON.stringify(request)} ${result.userError?.message ?? result.stderr}`)
      assert.match(result.userError.message, /sub-01/)
      assert.match(result.userError.message, /Move it out of this project folder/)
    }
    await refusedFor('save', {})
    await refusedFor('save', { paths: ['sub-01'] })
    await refusedFor('save', { paths: ['sub-01/notes.txt'] })
    await refusedFor('save', { projectPath: join(dir, 'sub-01') })
    await refusedFor('run', { command: 'echo' })
    await refusedFor('nestSubdataset', { relativePath: 'sub-01' })
    await refusedFor('createSubdataset', { relativePath: 'sub-01' })
    assert.equal((await analysisRefusal(runner, 'push', { projectPath: dir })), null)

    // Also a save that names other files waits until the folder is out of the project: the stricter rule wins.
    const saveNamed = () => adapter.runCommand('save', { projectPath: dir, message: 'r2', paths: ['r2.txt'] })
    assert.equal((await saveNamed()).userError?.code, 'REMOVED_FOLDER_STILL_HERE')
    await rename(join(dir, 'sub-01'), join(p.root, 'sub aside'))
    const named = await saveNamed()
    assert.equal(named.ok, true, named.userError?.message ?? named.stderr)
    await rename(join(p.root, 'sub aside'), join(dir, 'sub-01'))
    assert.equal(git(dir, 'ls-files', 'sub-01'), '')
    const sent = await send(dir)
    assert.equal(sent.ok, true, sent.userError?.message ?? sent.stdout + sent.stderr)
    assert.equal(git(p.server, '--git-dir=.', 'ls-tree', 'analysis/a', '--', 'sub-01'), '')
    const inside = await send(join(dir, 'sub-01'))
    assert.equal(inside.userError?.code, 'REMOVED_FROM_RAW', inside.userError?.message ?? inside.stderr)

    // Without its .git the files are ordinary files, and still not to be saved.
    await rename(join(dir, 'sub-01', '.git'), join(p.root, 'sub git'))
    await refusedFor('save', { paths: ['sub-01/notes.txt'] })
    await rename(join(p.root, 'sub git'), join(dir, 'sub-01', '.git'))

    // Saved outside the app: not sent, also not once it was taken out again.
    const before = git(p.server, '--git-dir=.', 'rev-parse', 'analysis/a')
    git(dir, '-c', 'advice.addEmbeddedRepo=false', 'add', 'sub-01')
    git(dir, 'commit', '-qm', 'by hand')
    const refusedSend = async () => {
      const result = await send(dir)
      assert.equal(result.userError?.code, 'REMOVED_FROM_RAW', result.userError?.message ?? result.stderr)
      assert.match(result.userError.message, /^Not sent: sub-01 /)
      assert.equal(git(p.server, '--git-dir=.', 'rev-parse', 'analysis/a'), before)
    }
    await refusedSend()
    git(dir, 'rm', '-q', '--cached', 'sub-01')
    git(dir, 'commit', '-qm', 'out again')
    await refusedSend()
  })
}

test('a folder taken out of a subject is named too', { skip }, async () => {
  const p = await rawProject({
    server: false,
    before: async (p) => {
      datalad(p.sub, 'create', '-c', 'text2git', '-d', '.', 'ses-1')
      await put(p.sub, 'ses-1/run.txt')
      datalad(p.raw, 'save', '-d', '.', '-r', '-m', 'session')
    }
  })
  const dir = await working(p)
  await removeSubject(p, 'ses-1', p.sub)
  datalad(p.raw, 'save', '-d', '.', '-m', 'without the session')
  assert.deepEqual(messages(await get(dir)), ['sub-01/ses-1 is no longer in the raw data. It is still in this folder and is not saved or sent.'])
  const refused = await adapter.runCommand('save', { projectPath: dir, message: 'x', paths: ['sub-01'] })
  assert.equal(refused.ok, false)
})

test('a subject on no branch is moved without touching its own nested folders', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p)
  git(join(dir, 'sub-01'), 'checkout', '-q', '--detach', recordedIn(dir, 'sub-01'))
  await moreRaw(p)
  const calls = []
  class Spy extends ProcessRunner {
    async run(command, args, options) {
      if (args.includes('--detach')) calls.push(args)
      return super.run(command, args, options)
    }
  }
  assert.deepEqual(await getNewRawData(new DataLadAdapter({ runner: new Spy() }), dir), { ok: true, warnings: [] })
  assert.equal(calls.length, 1)
  assert.ok(calls[0].includes('submodule.recurse=false'), calls[0].join(' '))
  assert.equal(git(join(dir, 'sub-01'), 'rev-parse', 'HEAD'), recordedIn(dir, 'sub-01'))
})

// Conflicts are predicted before git-annex merges. Should that ever miss one, files it renamed are not passed over.
test('files git-annex renamed by itself are reported', { skip }, async () => {
  const p = await rawProject()
  const dir = await working(p, { adjusted: true })
  await put(dir, 'clash.dat', Buffer.from([0, 9, 9, 9]))
  assert.equal((await save(dir, 'mine')).ok, true)
  await put(p.raw, 'clash.dat', BINARY)
  datalad(p.raw, 'save', '-m', 'theirs')
  git(p.raw, 'push', '-q', 'origin', 'main')
  datalad(p.raw, 'push', '--to', 'origin')
  class Blind extends ProcessRunner {
    async run(command, args, options) {
      const result = await super.run(command, args, options)
      return args.includes('merge-tree') ? { ...result, failed: false, exitCode: 0 } : result
    }
  }
  const result = await getNewRawData(new DataLadAdapter({ runner: new Blind() }), dir)
  assert.equal(result.ok, false)
  assert.match(messages(result)[0], /renamed files by itself: .*clash\.variant-/)
})
