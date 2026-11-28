// Each analysis opens in a folder of its own, made from the raw data folder. Real DataLad, bare "server" repositories.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFile, mkdir, mkdtemp, readFile, readdir, readlink, rename, symlink, writeFile } from 'node:fs/promises'
import { writeFileSync, mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { analysisFolderName, createAnalysisFolder, planAnalysisFolder } from '../src/datalad/analysis-folder.js'
import { analysisInfo, analysisRefusal, startAnalysis } from '../src/datalad/analysis.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'
import { findExecVectors } from '../src/gui/folder-trust.js'

const config = join(mkdtempSync(join(tmpdir(), 'dlad-folder-config-')), 'gitconfig')
writeFileSync(config, '[user]\n\tname = Ana\n\temail = ana@example.org\n[init]\n\tdefaultBranch = main\n[core]\n\tautocrlf = false\n')
process.env.GIT_CONFIG_GLOBAL = config

const has = (command, args) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = !(has('datalad', ['--version']) && has('git', ['annex', 'version'])) && 'git-annex and datalad are needed'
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
  assert.equal(git(dir, 'status', '--porcelain'), '')
  await put(dir, 'result.txt')
  const saved = await adapter.runCommand('save', { projectPath: dir, message: 'a result' })
  assert.equal(saved.ok, true, saved.stderr)
  assert.equal(git(dir, 'status', '--porcelain'), '')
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
  assert.match(git(dir, 'submodule', 'status'), /^ ?[0-9a-f]{40} sub-01/)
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
  datalad(first, 'save', '-d', '.', '-r', '-m', 'results')
  if (url) {
    git(first, 'config', '-f', '.gitmodules', 'submodule.derivatives/fs.url', url(p))
    git(first, 'commit', '-qm', 'url', '--', '.gitmodules')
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
  assert.equal(git(dir, 'status', '--porcelain'), '')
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
    const reason = `An unfinished folder is in the way: ${p.folder}.`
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
