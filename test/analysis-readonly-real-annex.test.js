// In an analysis folder the raw data is read-only: an analysis only adds files.
import test from './helpers-annex-part.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, appendFile, cp, mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { LABEL_FILE, analysisRefusal, rawViolations, setAnalysisMark, startAnalysis } from '../src/datalad/analysis.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'
import { onlyAdjusted } from './helpers-adjusted.js'

// A CI machine has no git identity, and calls its first branch "master".
const config = join(mkdtempSync(join(tmpdir(), 'dlad-ro-config-')), 'gitconfig')
writeFileSync(config, '[user]\n\tname = Ana\n\temail = ana@example.org\n[init]\n\tdefaultBranch = main\n')
process.env.GIT_CONFIG_GLOBAL = config

const runner = new ProcessRunner()
const has = (command, args) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const noDatalad = !(has('datalad', ['--version']) && has('git', ['annex', 'version'])) && 'git-annex and datalad are needed'
const sh = (cwd) => (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
const readOnly = (...names) => ({
  code: 'RAW_IS_READ_ONLY',
  message: `The raw data is read-only here: ${names.join(', ')}. Change it in the raw data folder.`
})

async function put(dir, name, text = `${name}\n`) {
  await mkdir(dirname(join(dir, name)), { recursive: true })
  await writeFile(join(dir, name), text)
}

function configure(git) {
  git('config', 'user.email', 'ana@example.org')
  git('config', 'user.name', 'Ana')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.autocrlf', 'false')
}

async function init(dir) {
  await mkdir(dir, { recursive: true })
  const git = sh(dir)
  git('init', '-q', '-b', 'main')
  configure(git)
  const commit = async (name, text) => {
    await put(dir, name, text)
    git('add', '--', name)
    git('commit', '-qm', name)
  }
  return { dir, git, commit }
}

function asks(dir) {
  const ask = (commandName, request = {}, at = '') =>
    analysisRefusal(runner, commandName, { projectPath: join(dir, at), message: 'x', command: 'echo x', ...request })
  const passes = async (...args) => assert.equal(await ask(...args), null, JSON.stringify(args))
  const kept = async (names, ...args) => assert.deepEqual(await ask(...args), readOnly(...names), JSON.stringify(args))
  const code = async (expected, ...args) => assert.equal((await ask(...args))?.code, expected, JSON.stringify(args))
  const violations = () => rawViolations(runner, dir, 'main')
  return { ask, passes, kept, code, violations }
}

// Raw data on main (a table, a script folder, a nested subject folder), then the folder is on analysis/a.
async function analysisFolder({ files = [], open = true } = {}) {
  const r = await init(await mkdtemp(join(tmpdir(), 'dlad-ro-')))
  r.git('config', 'worldline.rawbranch', 'main')
  const sub = await init(join(r.dir, 'sub-01'))
  await sub.commit('anat/t1.txt')
  await put(r.dir, 'participants.tsv')
  await put(r.dir, 'code/a.py')
  await put(r.dir, '.gitattributes', '* -text\n')
  await put(r.dir, '.datalad/config', 'x\n')
  await put(r.dir, '.gitmodules', '[submodule "sub-01"]\n\tpath = sub-01\n\turl = ./sub-01\n')
  for (const name of files) await put(r.dir, name)
  r.git('-c', 'advice.addEmbeddedRepo=false', 'add', '--', '.')
  r.git('commit', '-qm', 'raw')
  assert.deepEqual(await startAnalysis(runner, r.dir, { name: 'analysis/a' }), { ok: true, branch: 'analysis/a' })
  if (open) r.git('checkout', '-q', 'analysis/a')
  return { ...r, sub, ...asks(r.dir) }
}

// A new raw save on main while the analysis is checked out afterwards.
async function newRawData(r, change = () => r.commit('newer.txt')) {
  r.git('checkout', '-q', 'main')
  await change()
  r.git('checkout', '-q', 'analysis/a')
}

test('new files are saved, outside the raw nested folders', async () => {
  const r = await analysisFolder()
  assert.deepEqual(await r.violations(), [])
  await r.passes('save')
  for (const name of ['results.txt', 'code/new.py', 'derivatives/out/r.txt']) await put(r.dir, name)
  await r.passes('save')
  await r.passes('run', { outputs: ['results', 'results/*.csv', 'code/new.py'], inputs: ['participants.tsv'] })
  await r.passes('run')
  r.git('add', '--', '.')
  r.git('commit', '-qm', 'results')
  await put(r.dir, 'results.txt', 'changed\n')
  await r.passes('save')
  await r.passes('unlock', { paths: ['results.txt', 'derivatives'] })
  await r.passes('restoreFileFromCommit', { paths: ['results.txt'], commitHash: r.git('rev-parse', 'HEAD') })
  assert.deepEqual(await r.violations(), [])
})

test('a new nested result dataset is saved, and so is what is added in it', async () => {
  const r = await analysisFolder()
  await r.passes('createSubdataset', { relativePath: 'derivatives/fs' })
  const inner = await init(join(r.dir, 'derivatives', 'fs'))
  await inner.commit('a.txt')
  await put(r.dir, '.gitmodules', '[submodule "sub-01"]\n\tpath = sub-01\n\turl = ./sub-01\n[submodule "derivatives/fs"]\n\tpath = derivatives/fs\n\turl = ./derivatives/fs\n')
  await r.passes('save')
  r.git('-c', 'advice.addEmbeddedRepo=false', 'add', '--', '.')
  r.git('commit', '-qm', 'results')
  await put(inner.dir, 'b.txt')
  await r.passes('save')
  await r.passes('save', {}, 'derivatives/fs')
  assert.deepEqual(await r.violations(), [])
})

test('a changed or deleted raw file is not saved, staged or not', async () => {
  const r = await analysisFolder()
  await put(r.dir, 'participants.tsv', 'changed\n')
  await rm(join(r.dir, 'code', 'a.py'))
  await r.kept(['code/a.py', 'participants.tsv'], 'save')
  await r.kept(['participants.tsv'], 'save', { paths: ['participants.tsv'] })
  await r.kept(['code/a.py'], 'save', { paths: ['code'] })
  await put(r.dir, 'results.txt')
  await r.passes('save', { paths: ['results.txt'] })
  r.git('add', '-A', '--', 'participants.tsv', 'code')
  await r.kept(['code/a.py', 'participants.tsv'], 'save')
  assert.deepEqual(await r.violations(), ['code/a.py', 'participants.tsv'])
})

test('at most five raw files are named', async () => {
  const files = ['a', 'b', 'c', 'd', 'e', 'f', 'g'].map((name) => `data/${name}.txt`)
  const r = await analysisFolder({ files })
  await rm(join(r.dir, 'data'), { recursive: true })
  assert.equal((await r.ask('save')).message,
    'The raw data is read-only here: data/a.txt, data/b.txt, data/c.txt, data/d.txt, data/e.txt and 2 more. Change it in the raw data folder.')
})

test('a raw change committed outside the app is still reported, and does not hold up other saves', async () => {
  const r = await analysisFolder()
  await r.commit('participants.tsv', 'changed\n')
  r.git('rm', '-q', '--', 'code/a.py')
  r.git('commit', '-qm', 'delete')
  assert.deepEqual(await r.violations(), ['code/a.py', 'participants.tsv'])
  await put(r.dir, 'results.txt')
  await r.passes('save')
})

test('the bookkeeping files of DataLad are allowed', async () => {
  const r = await analysisFolder()
  for (const name of ['.gitattributes', '.gitmodules', '.datalad/config']) await appendFile(join(r.dir, name), '\n')
  await r.passes('save')
  r.git('commit', '-qam', 'bookkeeping')
  assert.deepEqual(await r.violations(), [])
})

for (const [what, change] of [
  ['a new file', (r) => put(r.sub.dir, 'result.txt')],
  ['a changed file', (r) => put(r.sub.dir, 'anat/t1.txt', 'changed\n')],
  ['a deleted file', (r) => rm(join(r.sub.dir, 'anat', 't1.txt'))],
  ['a save made inside', (r) => r.sub.commit('result.txt')],
  ['a recorded new version', async (r) => {
    await r.sub.commit('result.txt')
    r.git('add', '--', 'sub-01')
  }],
  ['the folder deleted', (r) => rm(r.sub.dir, { recursive: true, force: true })]
]) {
  test(`${what} inside a raw nested folder is not saved`, async () => {
    const r = await analysisFolder()
    await change(r)
    await r.kept(['sub-01'], 'save')
    await put(r.dir, 'results.txt')
    await r.passes('save', { paths: ['results.txt'] })
    assert.deepEqual(await r.violations(), ['sub-01'])
  })
}

test('files in a raw nested folder that is not installed count too', async () => {
  const r = await analysisFolder()
  await rm(r.sub.dir, { recursive: true, force: true })
  await mkdir(r.sub.dir)
  await r.passes('save')
  assert.deepEqual(await r.violations(), [])
  await r.kept(['sub-01'], 'run', {}, 'sub-01')
  await put(r.dir, 'sub-01/result.txt')
  await r.kept(['sub-01'], 'save')
  assert.deepEqual(await r.violations(), ['sub-01'])
})

test('nothing is done from a folder inside a raw nested folder', async () => {
  const r = await analysisFolder()
  await put(r.sub.dir, 'result.txt')
  for (const [commandName, request] of [
    ['save', {}], ['run', {}], ['createSubdataset', { relativePath: 'x' }], ['createBranch', { branchName: 'x' }],
    ['switchBranch', { branchName: 'main' }], ['unlock', { paths: ['anat/t1.txt'] }], ['update', { incoming: [] }]
  ]) {
    await r.kept(['sub-01'], commandName, request, 'sub-01')
    await r.kept(['sub-01'], commandName, request, 'sub-01/anat')
  }
})

test('saves from a folder inside the project count too', async () => {
  const r = await analysisFolder()
  await put(r.dir, 'participants.tsv', 'changed\n')
  await r.kept(['participants.tsv'], 'save', {}, 'code')
  await r.kept(['participants.tsv'], 'save', { paths: ['../participants.tsv'] }, 'code')
  await r.passes('save', { paths: ['a.py'] }, 'code')
})

test('the analysis stays on its branch and takes no merge', async () => {
  const r = await analysisFolder()
  r.git('config', 'worldline.rawfolder', r.dir) // what marks a folder made for one analysis
  const head = r.git('rev-parse', 'main')
  await r.code('ANALYSIS_STAYS', 'switchBranch', { branchName: 'main' })
  await r.code('ANALYSIS_STAYS', 'createBranch', { branchName: 'x' })
  await r.code('ANALYSIS_STAYS', 'createBranchAt', { branchName: 'x', startPoint: head })
  await r.code('ANALYSIS_NO_MERGE', 'merge', { branchName: 'main' })
  const result = await new DataLadAdapter({ runner }).runCommand('switchBranch', { projectPath: r.dir, branchName: 'main' })
  assert.equal(result.userError?.code, 'ANALYSIS_STAYS', result.stderr)
  assert.ok(result.userError.title)
  assert.equal(r.git('branch', '--show-current'), 'analysis/a')
  for (const commandName of ['abortMerge', 'discardChanges', 'get', 'drop']) await r.passes(commandName, { paths: ['participants.tsv'] })
})

test('raw files are not unlocked or restored, raw folders do not become datasets, run may not write them', async () => {
  const r = await analysisFolder()
  // A version of these files that is not the raw data's (restoring the raw data's own version is allowed).
  r.git('checkout', '-q', '-b', 'other-version')
  await r.commit('participants.tsv', 'changed\n')
  await r.commit('code/a.py', 'changed\n')
  const commitHash = r.git('rev-parse', 'HEAD')
  r.git('checkout', '-q', 'analysis/a')
  for (const [name, path] of [['participants.tsv', 'participants.tsv'], ['participants.tsv', 'Participants.TSV'], ['code/a.py', 'code'], ['sub-01', 'sub-01/anat/t1.txt']]) {
    await r.kept([name], 'unlock', { paths: [path] })
    await r.kept([name], 'restoreFileFromCommit', { paths: ['new.txt', path], commitHash })
    await r.kept([name], 'createSubdataset', { relativePath: path })
    await r.kept([name], 'nestSubdataset', { relativePath: path })
    await r.kept([name], 'nestSubdatasets', { relativePaths: ['derivatives', path] })
    await r.kept([name], 'run', { outputs: ['new.txt', path] })
  }
  await r.kept(['code/a.py'], 'run', { outputs: ['a.py'] }, 'code')
  await r.kept(['participants.tsv'], 'run', { outputs: ['*.tsv'] })
  await r.kept(['sub-01'], 'run', { outputs: ['sub-*/result.txt'] })
  await r.kept(['code/a.py'], 'run', { outputs: ['code/**/*.py'] })
  for (const [commandName, request] of [['unlock', { paths: [join(r.dir, 'new')] }], ['run', { outputs: ['../x'] }]]) {
    await r.code('ANALYSIS_UNKNOWN', commandName, request)
  }
})

test('merging new raw data can be finished', async () => {
  const r = await analysisFolder()
  await r.commit('result.txt')
  await newRawData(r, async () => {
    await r.commit('participants.tsv', 'newer\n')
    r.git('rm', '-q', '--', 'code/a.py')
    r.git('commit', '-qm', 'delete')
    await r.sub.commit('anat/t2.txt')
    r.git('add', '--', 'sub-01')
    r.git('commit', '-qm', 'subject')
  })
  r.git('merge', '-q', '--no-ff', '--no-commit', 'main')
  await r.passes('finishMerge')
  await r.code('ANALYSIS_NO_MERGE', 'save')
  await r.code('ANALYSIS_NO_MERGE', 'run')
  r.git('commit', '-qm', 'merged')
  assert.deepEqual(await r.violations(), [])
  await r.passes('save')
})

test('a merge of new raw data that does not keep the raw version is not finished', async () => {
  const r = await analysisFolder()
  await r.commit('result.txt')
  await newRawData(r, () => r.commit('participants.tsv', 'newer\n'))
  r.git('merge', '-q', '--no-ff', '--no-commit', 'main')
  r.git('restore', '--source=HEAD', '--staged', '--worktree', '--', 'participants.tsv')
  await r.kept(['participants.tsv'], 'finishMerge')
  await put(r.dir, 'participants.tsv', 'edited\n')
  r.git('add', '--', 'participants.tsv')
  await r.kept(['participants.tsv'], 'finishMerge')
})

test('a raw file changed by hand during that merge is not committed with it', async () => {
  const r = await analysisFolder()
  await r.commit('result.txt')
  await newRawData(r)
  r.git('merge', '-q', '--no-ff', '--no-commit', 'main')
  await put(r.dir, 'code/a.py', 'edited\n')
  await r.passes('finishMerge') // not staged, so not committed
  r.git('add', '--', 'code/a.py')
  await r.kept(['code/a.py'], 'finishMerge')
})

test('no other merge is finished in an analysis', async () => {
  const r = await analysisFolder()
  r.git('checkout', '-q', '-b', 'side', 'main')
  await r.commit('side.txt')
  r.git('checkout', '-q', 'analysis/a')
  r.git('merge', '-q', '--no-ff', '--no-commit', 'side')
  for (const commandName of ['finishMerge', 'save', 'run']) await r.code('ANALYSIS_NO_MERGE', commandName)
  await r.passes('abortMerge')
})

test('finishing with no merge open commits no raw change', async () => {
  const r = await analysisFolder()
  await put(r.dir, 'participants.tsv', 'changed\n')
  await r.passes('finishMerge')
  r.git('add', '--', 'participants.tsv')
  await r.kept(['participants.tsv'], 'finishMerge')
})

// A branch beside the analysis, standing for what the server has of it.
async function serverSide(r, change) {
  r.git('checkout', '-q', '-b', 'theirs')
  await change()
  r.git('checkout', '-q', 'analysis/a')
  return { incoming: [{ ref: r.git('rev-parse', 'theirs'), name: 'refs/remotes/origin/analysis/a' }] }
}

test('Get updates brings new results and new raw data, but no change to raw files', async () => {
  const r = await analysisFolder()
  await r.passes('update', { incoming: [] })
  await r.passes('update', await serverSide(r, () => r.commit('theirs.txt')))
  r.git('branch', '-qD', 'theirs')
  await newRawData(r, () => r.commit('participants.tsv', 'newer\n'))
  await r.passes('update', { incoming: [{ ref: r.git('rev-parse', 'main'), name: 'refs/heads/main' }] })
  await r.passes('update', await serverSide(r, () => r.git('merge', '-q', '--no-edit', 'main')))
  r.git('branch', '-qD', 'theirs')
  await r.kept(['code/a.py'], 'update', await serverSide(r, () => r.commit('code/a.py', 'changed\n')))
  await r.code('ANALYSIS_UNKNOWN', 'update', { incoming: null })
})

test('a branch that lost its mark refuses to save', async () => {
  for (const unmark of [
    async (r) => {
      r.git('checkout', '-q', 'main')
      assert.deepEqual(await setAnalysisMark(runner, r.dir, { branch: 'analysis/a', on: false }), { ok: true })
      r.git('checkout', '-q', 'analysis/a')
    },
    (r) => {
      r.git('rm', '-q', '--', LABEL_FILE)
      r.git('commit', '-qm', 'unmark')
    }
  ]) {
    const r = await analysisFolder()
    await unmark(r)
    await put(r.dir, 'results.txt')
    for (const commandName of ['save', 'run', 'finishMerge']) {
      const refusal = await r.ask(commandName)
      assert.equal(refusal?.code, 'ANALYSIS_UNKNOWN', commandName)
      assert.match(refusal.message, /no longer marked as an analysis|already holds|cannot tell/i)
    }
    await leftovers(r, 'results.txt')
    await rm(join(r.dir, 'results.txt'))
    await r.passes('switchBranch', { branchName: 'main' })
  }
})

test('without the raw data branch nothing is saved, and violations cannot be told', async () => {
  const r = await analysisFolder()
  r.git('branch', '-qD', 'main')
  await put(r.dir, 'results.txt')
  await r.code('ANALYSIS_UNKNOWN', 'save')
  await assert.rejects(r.violations(), /raw data branch/)
})

test('if git cannot compare, nothing is saved in an analysis', async () => {
  const r = await analysisFolder()
  await put(r.dir, 'results.txt')
  for (const word of ['status', 'ls-tree', 'merge-base']) {
    const failing = { run: (command, args, options) => args.includes(word) ? { failed: true, exitCode: 128, stdout: '', stderr: '' } : runner.run(command, args, options) }
    assert.equal((await analysisRefusal(failing, 'save', { projectPath: r.dir }))?.code, 'ANALYSIS_UNKNOWN', word)
  }
})

test('a folder with nothing saved yet is saved as before', async () => {
  const r = await init(await mkdtemp(join(tmpdir(), 'dlad-ro-new-')))
  await put(r.dir, 'first.txt')
  await asks(r.dir).passes('save')
})

// The analysis folder is a copy of the raw data folder, pointed at a server that has less than that folder had.
test('raw saves that were not sent yet are protected too', async () => {
  const r = await analysisFolder({ open: false })
  const old = r.git('rev-parse', 'main')
  await r.commit('unsent.txt')
  r.git('branch', '-qf', 'analysis/a', 'main') // the analysis starts again, from the newer raw data
  assert.deepEqual(await setAnalysisMark(runner, r.dir, { branch: 'analysis/a', on: true }), { ok: true })
  const base = await mkdtemp(join(tmpdir(), 'dlad-ro-copy-'))
  const copy = join(base, 'copy')
  sh(base)('-c', 'protocol.file.allow=always', 'clone', '-q', r.dir, copy)
  const git = sh(copy)
  configure(git)
  git('config', 'worldline.rawbranch', 'main')
  git('update-ref', 'refs/remotes/origin/main', old)
  git('checkout', '-q', 'analysis/a')
  await put(copy, 'unsent.txt', 'changed\n')
  assert.deepEqual(await asks(copy).ask('save'), readOnly('unsent.txt'))
})

// Real DataLad and git-annex: the table is in git, the big file and the subject's file are in the annex.
let template
async function annexed() {
  template ??= (async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'dlad-ro-annex-')), 'étude one')
    const datalad = (...args) => execFileSync('datalad', args, { cwd: dir, stdio: 'pipe' })
    execFileSync('datalad', ['create', '-c', 'text2git', dir], { stdio: 'pipe' })
    const git = sh(dir)
    configure(git)
    await put(dir, 'participants.tsv', 'participant_id\nsub-01\n')
    await writeFile(join(dir, 'big.dat'), Buffer.from([0, 1, 2, 3, 0, 255]))
    datalad('create', '-d', '.', 'sub-01')
    await writeFile(join(dir, 'sub-01', 'scan.nii'), Buffer.from([0, 9, 8, 7, 0, 6]))
    datalad('save', '-d', '.', '-r', '-m', 'raw')
    git('config', 'worldline.rawbranch', 'main')
    // The whole result, so a refusal says why.
    assert.deepEqual(await startAnalysis(runner, dir, { name: 'analysis/a' }), { ok: true, branch: 'analysis/a' })
    return dir
  })()
  const source = await template
  const dir = join(await mkdtemp(join(tmpdir(), 'dlad-ro-annex-')), 'étude one')
  await cp(source, dir, { recursive: true, verbatimSymlinks: true })
  const git = sh(dir)
  const adapter = new DataLadAdapter({ runner })
  const run = (commandName, request = {}) => adapter.runCommand(commandName, { projectPath: dir, ...request })
  const saved = async (request) => {
    const result = await run('save', { message: 'x', ...request })
    assert.equal(result.ok, true, result.userError?.message ?? result.stderr)
  }
  const refused = async (commandName, request, ...names) => {
    const head = git('rev-parse', 'HEAD')
    const result = await run(commandName, request)
    assert.equal(result.userError?.code, 'RAW_IS_READ_ONLY', result.stdout + result.stderr)
    assert.equal(result.userError.message, readOnly(...names).message)
    assert.equal(git('rev-parse', 'HEAD'), head)
  }
  return { dir, git, run, saved, refused, ...asks(dir) }
}

for (const adjusted of [false, true]) {
  const name = adjusted ? 'on an adjusted branch (Windows)' : 'with real DataLad'

  async function opened() {
    const r = await annexed()
    r.git('checkout', '-q', 'analysis/a')
    if (adjusted && !r.git('branch', '--show-current').startsWith('adjusted/')) {
      sh(join(r.dir, 'sub-01'))('annex', 'adjust', '--unlock')
      r.git('annex', 'adjust', '--unlock')
    }
    assert.equal(r.git('branch', '--show-current').startsWith('adjusted/analysis/a('), adjusted)
    return r
  }

  const impossible = noDatalad || (!adjusted && onlyAdjusted() && 'git-annex has no plain branches here')

  test(`${name}: an untouched analysis has no violations, and new results are saved`, { skip: impossible }, async () => {
    const r = await opened()
    assert.deepEqual(await r.violations(), [])
    await put(r.dir, 'results.txt')
    await r.saved()
    execFileSync('datalad', ['create', '-d', '.', 'derivatives'], { cwd: r.dir, stdio: 'pipe' })
    await put(r.dir, 'derivatives/out.txt')
    await r.saved()
    assert.deepEqual(await r.violations(), [])
  })

  test(`${name}: raw files and subject folders are read-only`, { skip: impossible }, async () => {
    const r = await opened()
    await put(r.dir, 'sub-01/result.txt')
    await r.refused('save', { message: 'x' }, 'sub-01')
    assert.deepEqual(await r.violations(), ['sub-01'])
    await rm(join(r.dir, 'sub-01', 'result.txt'))
    await r.refused('unlock', { paths: ['big.dat'] }, 'big.dat')
    await put(r.dir, 'participants.tsv', 'changed\n')
    await r.refused('save', { message: 'x' }, 'participants.tsv')
    assert.deepEqual(await r.violations(), ['participants.tsv'])
    const discarded = await r.run('discardChanges', { paths: ['participants.tsv'] })
    assert.equal(discarded.ok, true, discarded.stderr)
    await rm(join(r.dir, 'big.dat'))
    await r.refused('save', { message: 'x' }, 'big.dat')
  })

  test(`${name}: a save made by hand inside a subject folder is reported`, { skip: impossible }, async () => {
    const r = await opened()
    const sub = sh(join(r.dir, 'sub-01'))
    await put(r.dir, 'sub-01/result.txt', 'r\n')
    sub('add', '--', 'result.txt')
    sub('-c', 'user.email=a@example.org', '-c', 'user.name=A', 'commit', '-qm', 'by hand')
    await r.refused('save', { message: 'x' }, 'sub-01')
    assert.deepEqual(await r.violations(), ['sub-01'])
  })

  test(`${name}: a raw change committed by hand is reported`, { skip: impossible }, async () => {
    const r = await opened()
    await put(r.dir, 'participants.tsv', 'changed\n')
    r.git('commit', '-qm', 'by hand', '--', 'participants.tsv')
    assert.deepEqual(await r.violations(), ['participants.tsv'])
  })
}

// Windows: every installed subject is on an adjusted branch, so git calls every one of them modified.
async function adjustedSubjects(count) {
  const r = await init(await mkdtemp(join(tmpdir(), 'dlad-ro-many-')))
  r.git('config', 'worldline.rawbranch', 'main')
  const subjects = []
  for (let i = 0; i < count; i += 1) {
    const sub = await init(join(r.dir, `sub-é ${i}`))
    await sub.commit('scan.txt')
    subjects.push(sub)
  }
  r.git('-c', 'advice.addEmbeddedRepo=false', 'add', '--', '.')
  r.git('commit', '-qm', 'raw')
  assert.equal((await startAnalysis(runner, r.dir, { name: 'analysis/a' })).ok, true)
  r.git('checkout', '-q', 'analysis/a')
  for (const sub of subjects) {
    sub.git('checkout', '-q', '-b', 'adjusted/main(unlocked)')
    sub.git('commit', '-q', '--allow-empty', '-m', 'git-annex adjusted branch')
  }
  const processes = async () => {
    let n = 0
    const counting = { run: (...args) => { n += 1; return runner.run(...args) } }
    assert.equal(await analysisRefusal(counting, 'save', { projectPath: r.dir }), null)
    return n
  }
  return { ...r, subjects, processes, ...asks(r.dir) }
}

test('checking adjusted subjects does not start more git processes the more there are', async () => {
  const few = await adjustedSubjects(2)
  const many = await adjustedSubjects(12)
  assert.match(many.git('status', '--porcelain'), /sub-/)
  assert.equal(await many.processes(), await few.processes())
  many.subjects[0].git('pack-refs', '--all')
  assert.equal(await many.processes(), await few.processes())
})

test('adjusted subjects with something new are still found', async () => {
  const r = await adjustedSubjects(3)
  await put(r.subjects[0].dir, 'new.txt')
  r.subjects[1].git('commit', '-q', '--allow-empty', '-m', 'by hand')
  r.subjects[2].git('commit', '-q', '--amend', '--allow-empty', '-m', 'not the adjusted commit')
  assert.deepEqual(await r.violations(), ['sub-é 0', 'sub-é 1', 'sub-é 2'])
})

test('files the computer drops into an empty subject folder do not block saving', async () => {
  const r = await analysisFolder()
  await rm(r.sub.dir, { recursive: true, force: true })
  await mkdir(r.sub.dir)
  for (const name of ['.DS_Store', 'Thumbs.db', 'desktop.ini']) await put(r.dir, `sub-01/${name}`)
  await r.passes('save')
  assert.deepEqual(await r.violations(), [])
  await put(r.dir, 'sub-01/result.txt')
  await r.kept(['sub-01'], 'save')
})

// New raw data moved the version the project records for sub-01; the folder itself was not moved along.
async function subjectBehind(adjusted) {
  const r = await analysisFolder()
  await newRawData(r, async () => {
    await r.sub.commit('anat/t2.txt')
    r.git('add', '--', 'sub-01')
    r.git('commit', '-qm', 'subject')
  })
  r.git('merge', '-q', '--no-edit', 'main')
  r.sub.git('checkout', '-q', '-b', 'old', 'HEAD~1')
  if (adjusted) {
    r.sub.git('checkout', '-q', '-b', 'adjusted/old(unlocked)')
    r.sub.git('commit', '-q', '--allow-empty', '-m', 'git-annex adjusted branch')
  }
  return r
}
const behind = (message) => ({ code: 'RAW_NOT_CURRENT', message })
const BEHIND = "sub-01 is not at the raw data's version yet. Get new raw data first."

for (const adjusted of [false, true]) {
  test(`a subject folder that is only behind is said to need updates (${adjusted ? 'adjusted' : 'plain'})`, async () => {
    const r = await subjectBehind(adjusted)
    await put(r.dir, 'results.txt')
    assert.deepEqual(await r.ask('save'), behind(BEHIND))
    await r.passes('save', { paths: ['results.txt'] })
    assert.deepEqual(await r.violations(), ['sub-01'])
    await put(r.dir, 'participants.tsv', 'changed\n')
    await r.kept(['participants.tsv'], 'save') // a real change is named first
    r.git('checkout', '-q', '--', 'participants.tsv')
    await put(r.sub.dir, 'new.txt')
    await r.kept(['sub-01'], 'save') // and so is anything new inside it
  })
}

test('a subject folder with a save of its own is not merely behind', async () => {
  const r = await subjectBehind(false)
  await r.sub.commit('own.txt')
  await r.kept(['sub-01'], 'save')
})

test('ignore patterns are not written into raw files or raw subject folders', async () => {
  const r = await analysisFolder({ files: ['code/.gitignore'] })
  await mkdir(join(r.dir, 'results'))
  const adapter = new DataLadAdapter({ runner })
  for (const [at, name] of [['code', 'code/.gitignore'], ['sub-01', 'sub-01']]) {
    await assert.rejects(adapter.addIgnorePatterns(r.dir, ['results', at], ['*.bak']),
      (error) => error.code === 'RAW_IS_READ_ONLY' && error.message === readOnly(name).message)
  }
  await assert.rejects(access(join(r.dir, 'results', '.gitignore'))) // nothing was written for the others either
  assert.equal(r.git('status', '--porcelain', '--ignore-submodules=none'), '')
  await adapter.addIgnorePatterns(r.dir, ['.', 'results'], ['*.bak'])
  assert.equal(await readFile(join(r.dir, 'results', '.gitignore'), 'utf8'), '*.bak\n')
  r.git('checkout', '-q', 'main')
  await adapter.addIgnorePatterns(r.dir, ['code', 'sub-01'], ['*.bak']) // the raw data folder is not held up
})

// A raw data folder that ended up on an analysis branch (by a terminal, a download, a mark that arrived later).
const back = { branchName: 'main' }
const leftovers = async (r, ...names) => {
  const refusal = await r.ask('switchBranch', back)
  assert.equal(refusal?.code, 'ANALYSIS_LEFTOVERS', JSON.stringify(refusal))
  assert.ok(refusal.message.includes(`: ${names.join(', ')}.`), refusal.message)
}

test('the raw data folder on an analysis branch can go back when nothing would stay behind', async () => {
  const r = await analysisFolder()
  await r.commit('results/table.txt')
  await r.passes('switchBranch', back)
  await r.code('ANALYSIS_STAYS', 'switchBranch', { branchName: 'analysis/a' })
  await r.code('ANALYSIS_STAYS', 'createBranch', { branchName: 'x' })
  await r.code('ANALYSIS_STAYS', 'createBranchAt', { branchName: 'x', startPoint: r.git('rev-parse', 'main') })
  await put(r.dir, 'participants.tsv', 'changed\n')
  await r.kept(['participants.tsv'], 'save') // saving stays as strict as before
  await leftovers(r, 'participants.tsv')
  r.git('checkout', '-q', '--', 'participants.tsv')
  await put(r.dir, 'new.txt')
  await put(r.sub.dir, 'inside.txt')
  await leftovers(r, 'new.txt', 'sub-01')
})

test('a nested result folder that would stay in the raw data folder stops the way back', async () => {
  const r = await analysisFolder()
  const inner = await init(join(r.dir, 'derivatives', 'fs'))
  await inner.commit('a.txt')
  r.git('-c', 'advice.addEmbeddedRepo=false', 'add', '--', 'derivatives/fs')
  r.git('commit', '-qm', 'results')
  await leftovers(r, 'derivatives/fs')
  await rm(inner.dir, { recursive: true, force: true })
  await mkdir(inner.dir) // not installed: nothing stays
  await r.passes('switchBranch', back)
})

test('a raw subject folder the analysis saved something in stops the way back', async () => {
  const r = await analysisFolder()
  await r.sub.commit('result.txt')
  r.git('commit', '-qam', 'by hand')
  await leftovers(r, 'sub-01')
})

test('results hidden by an ignore list of the analysis stop the way back', async () => {
  const r = await analysisFolder()
  await r.commit('results/.gitignore', '*.big\n')
  await put(r.dir, 'results/x.big')
  await leftovers(r, 'results/x.big')
})

test('adjusted subject folders alone do not stop the way back', async () => {
  const r = await adjustedSubjects(2)
  await r.passes('switchBranch', back)
})

test('a folder made for one analysis stays on it, clean or not', async () => {
  const r = await analysisFolder()
  r.git('config', 'worldline.rawfolder', r.dir)
  await r.code('ANALYSIS_STAYS', 'switchBranch', back)
})

// A conflicted "Get updates": what is being merged is this analysis's own copy on the server (or git-annex's synced one).
async function mergingOwnCopy(r, ref, change) {
  r.git('checkout', '-q', '-b', 'theirs')
  await change()
  r.git('update-ref', ref, 'theirs')
  r.git('checkout', '-q', 'analysis/a')
  r.git('branch', '-qD', 'theirs')
  r.git('merge', '-q', '--no-ff', '--no-commit', ref)
}

for (const ref of ['refs/remotes/origin/analysis/a', 'refs/remotes/origin/synced/analysis/a', 'refs/heads/synced/analysis/a']) {
  test(`a merge of the analysis's own copy can be finished (${ref})`, async () => {
    const r = await analysisFolder()
    await newRawData(r, () => r.commit('participants.tsv', 'newer\n'))
    // Their side already has the new raw data; this one does not.
    await mergingOwnCopy(r, ref, async () => {
      r.git('merge', '-q', '--no-edit', 'main')
      await r.commit('theirs.txt')
    })
    await r.passes('finishMerge')
    r.git('restore', '--source=HEAD', '--staged', '--worktree', '--', 'participants.tsv')
    await r.kept(['participants.tsv'], 'finishMerge') // the older raw version is not good enough
  })
}

test('a merge of the own copy that changes raw data is not finished', async () => {
  for (const [name, change] of [
    ['code/a.py', (r) => r.commit('code/a.py', 'changed\n')],
    ['sub-01', async (r) => {
      await r.sub.commit('result.txt')
      r.git('commit', '-qam', 'subject')
    }]
  ]) {
    const r = await analysisFolder()
    await r.commit('mine.txt')
    await mergingOwnCopy(r, 'refs/remotes/origin/analysis/a', () => change(r))
    await r.kept([name], 'finishMerge')
  }
})

test('a merge of another analysis is not finished', async () => {
  const r = await analysisFolder()
  await r.commit('mine.txt')
  await mergingOwnCopy(r, 'refs/remotes/origin/analysis/b', () => r.commit('theirs.txt'))
  await r.code('ANALYSIS_NO_MERGE', 'finishMerge')
})

// Windows: the index of the adjusted branch holds pointer files where the raw data has links into the annex.
// Imitated here from a plain branch, which Windows itself does not have.
const noImitation = noDatalad || (onlyAdjusted() && 'git-annex has no plain branches here')
async function adjustedAnalysis() {
  const r = await annexed()
  const pointer = (commit, path) => {
    const key = r.git('cat-file', 'blob', `${commit}:${path}`).split('/').at(-1)
    return execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: r.dir, input: `/annex/objects/${key}\n`, encoding: 'utf8' }).trim()
  }
  const stage = (oid, path) => r.git('update-index', '--add', '--cacheinfo', `100644,${oid},${path}`)
  const adjustAnalysis = () => {
    r.git('checkout', '-q', 'analysis/a')
    r.git('annex', 'adjust', '--unlock')
    assert.match(r.git('branch', '--show-current'), /^adjusted\/analysis\/a\(/)
  }
  return { ...r, pointer, stage, adjustAnalysis }
}

test('on an adjusted branch (Windows) a correct merge of new raw data can be finished', { skip: noImitation }, async () => {
  const r = await adjustedAnalysis()
  const old = r.git('rev-parse', 'main')
  execFileSync('datalad', ['unlock', 'big.dat'], { cwd: r.dir, stdio: 'pipe' })
  await writeFile(join(r.dir, 'big.dat'), Buffer.from([0, 5, 5, 5, 0, 5]))
  execFileSync('datalad', ['save', '-m', 'newer'], { cwd: r.dir, stdio: 'pipe' })
  r.adjustAnalysis()
  try { r.git('merge', '-q', '--no-ff', '--no-commit', 'main') } catch { /* the unlocked file conflicts */ }
  r.stage(r.pointer('main', 'big.dat'), 'big.dat')
  await r.passes('finishMerge')
  // Text that merely mentions the key is not git-annex's pointer to it.
  const key = r.git('cat-file', 'blob', 'main:big.dat').split('/').at(-1)
  for (const text of [`notes\n/annex/objects/${key}\n`, `see .git/annex/objects/aa/bb/${key}/${key}\n`]) {
    r.stage(execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: r.dir, input: text, encoding: 'utf8' }).trim(), 'big.dat')
    await r.kept(['big.dat'], 'finishMerge')
  }
  r.stage(r.pointer(old, 'big.dat'), 'big.dat')
  await r.kept(['big.dat'], 'finishMerge')
})

test('on an adjusted branch (Windows) a merge of the own copy can be finished', { skip: noImitation }, async () => {
  const r = await adjustedAnalysis()
  r.git('checkout', '-q', '-b', 'theirs', 'analysis/a')
  await put(r.dir, 'theirs.txt')
  r.git('add', '--', 'theirs.txt')
  r.git('commit', '-qm', 'theirs')
  r.git('update-ref', 'refs/remotes/origin/analysis/a', 'theirs')
  r.adjustAnalysis()
  r.git('merge', '-q', '--no-ff', '--no-commit', 'refs/remotes/origin/analysis/a')
  await r.passes('finishMerge')
  const other = execFileSync('git', ['hash-object', '-w', '--stdin'], { cwd: r.dir, input: '/annex/objects/MD5E-s6--0000.dat\n', encoding: 'utf8' }).trim()
  r.stage(other, 'big.dat')
  await r.kept(['big.dat'], 'finishMerge')
})

// "Create project" on a folder that is already there turns it into a repository of its own.
test('a folder inside a project with analyses is not turned into a project of its own', async () => {
  const r = await analysisFolder()
  await put(r.dir, 'results/deep/r.txt')
  const inside = async (path) => assert.equal(
    (await analysisRefusal(runner, 'createProject', { targetPath: join(r.dir, path) }))?.code, 'INSIDE_PROJECT_WITH_ANALYSES', path)
  for (const branch of ['analysis/a', 'main']) {
    if (branch === 'main') r.git('checkout', '-qf', 'main')
    for (const path of ['code', 'sub-01', 'sub-01/anat']) await inside(path)
  }
  const result = await new DataLadAdapter({ runner }).runCommand('createProject', { targetPath: join(r.dir, 'code'), force: true })
  assert.equal(result.userError?.code, 'INSIDE_PROJECT_WITH_ANALYSES', result.stderr)
  await assert.rejects(access(join(r.dir, 'code', '.git')))
  // The project itself, a folder that is not there yet, and a project without analyses stay as they were.
  for (const targetPath of [r.dir, join(r.dir, 'new'), join(tmpdir(), 'dlad-ro-nowhere')]) {
    assert.equal(await analysisRefusal(runner, 'createProject', { targetPath }), null, targetPath)
  }
  const plain = await init(await mkdtemp(join(tmpdir(), 'dlad-ro-plain-')))
  await plain.commit('code/a.py')
  assert.equal(await analysisRefusal(runner, 'createProject', { targetPath: join(plain.dir, 'code') }), null)
})

// A subject folder with a dataset inside it (ses-1). Its own settings can hide changes from git.
async function nestedSubject(adjusted, gitmodules = '') {
  const r = await init(await mkdtemp(join(tmpdir(), 'dlad-ro-deep-')))
  r.git('config', 'worldline.rawbranch', 'main')
  const sub = await init(join(r.dir, 'sub-01'))
  await sub.commit('scan.txt')
  const ses = await init(join(sub.dir, 'ses-1'))
  await ses.commit('x.txt')
  const run = await init(join(ses.dir, 'run-1'))
  await run.commit('y.txt')
  const link = (repo, name, more = '') => put(repo.dir, '.gitmodules', `[submodule "${name}"]\n\tpath = ${name}\n\turl = ./${name}\n${more}`)
  for (const [repo, name, more] of [[ses, 'run-1'], [sub, 'ses-1', gitmodules], [r, 'sub-01']]) {
    await link(repo, name, more)
    repo.git('-c', 'advice.addEmbeddedRepo=false', 'add', '--', '.')
    repo.git('commit', '-qm', name)
  }
  assert.equal((await startAnalysis(runner, r.dir, { name: 'analysis/a' })).ok, true)
  r.git('checkout', '-q', 'analysis/a')
  if (adjusted) {
    sub.git('checkout', '-q', '-b', 'adjusted/main(unlocked)')
    sub.git('commit', '-q', '--allow-empty', '-m', 'git-annex adjusted branch')
  }
  return { ...r, sub, ses, run, ...asks(r.dir) }
}

const HIDING = [
  ['an ignore entry for a nested dataset in .gitmodules', (r) => put(r.ses.dir, 'x.txt', 'changed\n'), '\tignore = all\n'],
  ['an ignore entry for a nested dataset in its settings', async (r) => {
    r.sub.git('config', 'submodule.ses-1.ignore', 'all')
    await put(r.ses.dir, 'x.txt', 'changed\n')
  }],
  ['status.showUntrackedFiles=no', async (r) => {
    r.sub.git('config', 'status.showUntrackedFiles', 'no')
    await put(r.sub.dir, 'new.txt')
  }],
  ['status.showUntrackedFiles=no one level down', async (r) => {
    r.ses.git('config', 'status.showUntrackedFiles', 'no')
    await put(r.ses.dir, 'new.txt')
  }],
  ['diff.ignoreSubmodules=all', async (r) => {
    r.sub.git('config', 'diff.ignoreSubmodules', 'all')
    await put(r.ses.dir, 'new.txt')
  }],
  ['an ignore entry two levels down', async (r) => {
    r.ses.git('config', 'submodule.run-1.ignore', 'all')
    await put(r.run.dir, 'y.txt', 'changed\n')
  }]
]

for (const adjusted of [false, true]) {
  test(`a subject with a dataset inside and nothing new is saved (${adjusted ? 'adjusted' : 'plain'})`, async () => {
    const r = await nestedSubject(adjusted, '\tignore = all\n')
    await r.passes('switchBranch', { branchName: 'main' })
    await put(r.dir, 'results.txt')
    await r.passes('save')
    assert.deepEqual(await r.violations(), [])
  })

  for (const [what, hide, gitmodules] of HIDING) {
    test(`a change hidden by ${what} is found (${adjusted ? 'adjusted' : 'plain'})`, async () => {
      const r = await nestedSubject(adjusted, gitmodules)
      await hide(r)
      assert.equal((await r.ask('save'))?.code, 'RAW_IS_READ_ONLY')
      assert.deepEqual(await r.violations(), ['sub-01'])
      assert.equal((await r.ask('switchBranch', { branchName: 'main' }))?.code, 'ANALYSIS_LEFTOVERS')
    })
  }
}

test('going back from a branch that lost its mark also checks what would stay behind', async () => {
  for (const unmark of [
    async (r) => {
      r.git('checkout', '-q', 'main')
      assert.deepEqual(await setAnalysisMark(runner, r.dir, { branch: 'analysis/a', on: false }), { ok: true })
      r.git('checkout', '-q', 'analysis/a')
    },
    (r) => {
      r.git('rm', '-q', '--', LABEL_FILE)
      r.git('commit', '-qm', 'unmark')
    },
    (r) => {
      r.git('rm', '-q', '--', LABEL_FILE)
      r.git('commit', '-qm', 'unmark')
      r.git('checkout', '-q', '--detach')
    }
  ]) {
    const r = await analysisFolder()
    const inner = await init(join(r.dir, 'derivatives', 'fs'))
    await inner.commit('a.txt')
    r.git('-c', 'advice.addEmbeddedRepo=false', 'add', '--', 'derivatives/fs')
    r.git('commit', '-qm', 'results')
    await unmark(r)
    await leftovers(r, 'derivatives/fs')
    await rm(inner.dir, { recursive: true, force: true })
    await mkdir(inner.dir)
    await r.passes('switchBranch', back)
  }
})

test('what the raw data ignores anyway does not stop the way back', async () => {
  const r = await analysisFolder({ files: [] })
  r.git('checkout', '-q', 'main')
  await r.commit('.gitignore', '__pycache__/\n*.log\n')
  r.git('checkout', '-q', 'analysis/a')
  r.git('merge', '-q', '--no-edit', 'main')
  await r.commit('results/.gitignore', '*.big\n')
  await put(r.dir, 'code/__pycache__/a.pyc')
  await put(r.dir, 'results/run.log')
  await put(r.dir, '.git/info/exclude', 'scratch/\n')
  await put(r.dir, 'scratch/x.txt')
  await r.passes('switchBranch', back)
  await put(r.dir, 'results/é x.big')
  await leftovers(r, 'results/é x.big')
})
