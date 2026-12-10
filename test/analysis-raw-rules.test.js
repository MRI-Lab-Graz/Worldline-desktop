// Once a BIDS or PRISM project has an analysis, derivatives/ stays out of its raw data.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { LABEL_FILE, analysisRefusal } from '../src/datalad/analysis.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const runner = new ProcessRunner()
const MESSAGE = 'derivatives/ does not belong in the raw data. Make results in an analysis.'
const has = (command, args) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const noDatalad = !(has('datalad', ['--version']) && has('git', ['annex', 'version'])) && 'git-annex and datalad are needed'

const sh = (cwd) => (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()

async function put(dir, name, text = `${name}\n`) {
  await mkdir(dirname(join(dir, name)), { recursive: true })
  await writeFile(join(dir, name), text)
}

async function init(dir) {
  await mkdir(dir, { recursive: true })
  const git = sh(dir)
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'ana@example.org')
  git('config', 'user.name', 'Ana')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.autocrlf', 'false')
  const commit = async (name, text) => {
    await put(dir, name, text)
    git('add', '--', name)
    git('commit', '-qm', name)
  }
  return { dir, git, commit }
}

const BIDS = '{"BIDSVersion":"1.9.0"}\n'
const PRISM = '{"PRISM":{"Version":"1.0.0"}}\n'

// A project on main with (marker) what makes it BIDS or PRISM and (analysis) one marked analysis branch.
async function project({ marker = 'dataset_description.json', content = BIDS, analysis = true, files = [] } = {}) {
  const r = await init(await mkdtemp(join(tmpdir(), 'dlad-raw-')))
  r.git('config', 'worldline.rawbranch', 'main')
  await r.commit('raw.txt')
  if (marker === 'project.json') await r.commit('dataset_description.json', BIDS)
  if (marker) await r.commit(marker, marker === 'project.json' ? PRISM : content)
  for (const name of files) await r.commit(name)
  if (analysis) {
    r.git('checkout', '-q', '-b', 'analysis/a')
    await r.commit(LABEL_FILE, JSON.stringify({ analysis: 'analysis/a', rawBranch: 'main' }))
    r.git('checkout', '-q', 'main')
  }
  const ask = (commandName, request = {}, at = '') =>
    analysisRefusal(runner, commandName, { projectPath: join(r.dir, at), message: 'x', command: 'echo x', ...request })
  const passes = async (...args) => assert.equal(await ask(...args), null, JSON.stringify(args))
  const kept = async (...args) =>
    assert.deepEqual(await ask(...args), { code: 'DERIVATIVES_IN_RAW', message: MESSAGE }, JSON.stringify(args))
  return { ...r, ask, passes, kept }
}

for (const marker of ['dataset_description.json', 'project.json']) {
  test(`a new file under derivatives/ is not saved (${marker})`, async () => {
    const r = await project({ marker })
    await put(r.dir, 'derivatives/out/r.txt')
    await r.kept('save')
    r.git('add', '--', 'derivatives')
    await r.kept('save')
  })
}

test('a changed file under derivatives/ is not saved, staged or not', async () => {
  const r = await project({ files: ['derivatives/r.txt'] })
  await put(r.dir, 'derivatives/r.txt', 'changed\n')
  await r.kept('save')
  r.git('add', '--', 'derivatives/r.txt')
  await r.kept('save')
})

test('any spelling of derivatives counts', async () => {
  const r = await project()
  await put(r.dir, 'Derivatives/r.txt')
  await r.kept('save')
  await r.kept('save', { paths: ['derivatives'] })
  await r.kept('run', { outputs: ['DERIVATIVES\\r.txt'] })
  await r.kept('run', { outputs: ['./code/../derivatives./r.txt'] })
})

test('removing from derivatives/ is saved', async () => {
  const r = await project({ files: ['derivatives/a.txt', 'derivatives/b.txt'] })
  await rm(join(r.dir, 'derivatives', 'a.txt'))
  await r.passes('save')
  r.git('rm', '-q', '--', 'derivatives/b.txt')
  await r.passes('save')
})

test('untouched or unselected derivatives/ do not hold up other saves', async () => {
  const r = await project({ files: ['derivatives/r.txt'] })
  await put(r.dir, 'raw.txt', 'changed\n')
  await put(r.dir, 'derivatives-notes.txt')
  await r.passes('save')
  await put(r.dir, 'derivatives/new.txt')
  r.git('add', '--', 'derivatives/new.txt')
  await r.passes('save', { paths: ['raw.txt', 'derivatives-notes.txt'] })
  for (const paths of [['derivatives/new.txt'], ['derivatives'], ['.'], ['raw.txt', 'derivatives\\new.txt'], [join(r.dir, 'raw.txt')]]) {
    await r.kept('save', { paths })
  }
})

test('saves from a folder inside the project count too', async () => {
  const r = await project({ files: ['code/a.txt', 'derivatives/r.txt'] })
  await put(r.dir, 'derivatives/new.txt')
  await r.kept('save', {}, 'code')
  await r.kept('save', {}, 'derivatives')
  await r.kept('save', { paths: ['new.txt'] }, 'derivatives')
  await r.kept('save', { paths: ['../derivatives/new.txt'] }, 'code')
  await r.passes('save', { paths: ['a.txt'] }, 'code')
  await r.kept('run', { outputs: ['r2.txt'] }, 'derivatives')
  await r.kept('run', {}, 'derivatives')
})

test('a run that says it writes under derivatives/ is not started', async () => {
  const r = await project()
  for (const output of ['derivatives', 'derivatives/', 'derivatives/x/y.txt']) {
    await r.kept('run', { outputs: ['code/log.txt', output] })
  }
  await r.passes('run', { outputs: ['code/derivatives/x.txt', 'derivatives.txt'] })
  await r.passes('run', { inputs: ['derivatives/x.txt'] })
  await r.passes('run')
})

test('derivatives/ is not made into a nested dataset', async () => {
  const r = await project()
  await put(r.dir, 'derivatives/r.txt')
  await r.kept('nestSubdataset', { relativePath: 'derivatives' })
  await r.kept('nestSubdatasets', { relativePaths: ['sub-01', 'Derivatives'] })
  await r.kept('createSubdataset', { relativePath: 'derivatives' })
  await r.kept('createSubdataset', { relativePath: 'derivatives/fs' })
  await r.passes('nestSubdatasets', { relativePaths: ['sub-01', 'sourcedata'] })
  const adapter = new DataLadAdapter({ runner })
  const result = await adapter.runCommand('nestSubdataset', { projectPath: r.dir, relativePath: 'derivatives' })
  assert.equal(result.ok, false)
  assert.equal(result.userError.code, 'DERIVATIVES_IN_RAW')
  assert.equal(result.userError.message, MESSAGE)
  assert.ok(result.userError.title)
})

test('preparing the project leaves derivatives/ out', async () => {
  const r = await project()
  await put(r.dir, 'derivatives/r.txt')
  await put(r.dir, 'sub-01/a.txt')
  const adapter = new DataLadAdapter({ runner })
  assert.deepEqual(await adapter.findUnnestedBidsCandidates(r.dir), ['sub-01'])
  assert.deepEqual(await adapter.findUnnestedBidsCandidates(r.dir, { onlyNew: true }), ['sub-01'])
  r.git('checkout', '-q', 'analysis/a')
  assert.deepEqual(await adapter.findUnnestedBidsCandidates(r.dir), ['sub-01'])
})

for (const [what, options] of [['no analysis', { analysis: false }], ['no BIDS or PRISM file', { marker: null }],
  ['only a project.json', { marker: null, files: ['project.json'] }], ['a description without BIDSVersion', { content: '{"Name":"x"}\n' }]]) {
  test(`with ${what}, derivatives/ is saved as before, and still never offered for nesting`, async () => {
    const r = await project(options)
    await put(r.dir, 'derivatives/r.txt')
    await r.passes('save')
    await r.passes('run', { outputs: ['derivatives/x.txt'] })
    await r.passes('createSubdataset', { relativePath: 'derivatives' })
    await r.passes('nestSubdataset', { relativePath: 'derivatives' })
    assert.deepEqual(await new DataLadAdapter({ runner }).findUnnestedBidsCandidates(r.dir), [])
  })
}

test('when git cannot say what the project is, nothing is saved', async () => {
  const r = await project()
  await put(r.dir, 'derivatives/r.txt')
  const failing = { run: (command, args, options) => args.includes('ls-tree') && args.includes('project.json') ? Promise.resolve({ failed: true, exitCode: 128, stdout: '', stderr: 'boom' }) : runner.run(command, args, options) }
  assert.equal((await analysisRefusal(failing, 'save', { projectPath: r.dir, message: 'x' }))?.code, 'ANALYSIS_UNKNOWN')
})

test('in an analysis, derivatives/ is where results go', async () => {
  const r = await project()
  r.git('checkout', '-q', 'analysis/a')
  await put(r.dir, 'derivatives/r.txt')
  await r.passes('save')
  await r.passes('run', { outputs: ['derivatives/x.txt'] })
  await r.passes('createSubdataset', { relativePath: 'derivatives/fs' })
})

test('on another branch of the raw data folder the rule holds; if the branch cannot be told, nothing is saved there', async () => {
  const r = await project()
  r.git('checkout', '-q', '-b', 'feature')
  await put(r.dir, 'derivatives/r.txt')
  await r.kept('save')
  r.git('checkout', '-q', '--detach')
  assert.equal((await r.ask('save'))?.code, 'ANALYSIS_UNKNOWN')
  await r.passes('save', { paths: ['raw.txt'] })
})

test('if the changed files cannot be read, nothing is saved while an analysis exists', async () => {
  for (const analysis of [true, false]) {
    const r = await project({ analysis })
    const failing = { run: (command, args, options) => args.includes('status') ? { failed: true, exitCode: 124, stdout: '', stderr: '' } : runner.run(command, args, options) }
    const refusal = await analysisRefusal(failing, 'save', { projectPath: r.dir })
    assert.equal(refusal?.code ?? null, analysis ? 'ANALYSIS_UNKNOWN' : null)
  }
})

// derivatives/ as its own dataset, recorded in the project as a nested one.
async function withNested(at = 'derivatives') {
  const r = await project()
  const inner = await init(join(r.dir, at))
  await inner.commit('a.txt')
  await inner.commit('b.txt')
  const top = at.split('/')[0]
  r.git('-c', 'advice.addEmbeddedRepo=false', 'add', '--', at)
  await r.commit('.gitmodules', `[submodule "${at}"]\n\tpath = ${at}\n\turl = ./${at}\n`)
  assert.ok(r.git('ls-tree', 'HEAD', top))
  return { ...r, inner }
}

for (const at of ['derivatives', 'derivatives/fs']) {
  test(`a nested dataset at ${at}: new and changed results are not saved, removals are`, async () => {
    const r = await withNested(at)
    await put(r.dir, 'raw.txt', 'changed\n')
    await r.passes('save')
    await rm(join(r.inner.dir, 'a.txt'))
    await r.passes('save')
    r.inner.git('commit', '-qam', 'remove')
    await r.passes('save')
    await put(r.inner.dir, 'new.txt')
    await r.kept('save')
    await r.kept('save', { paths: [`${at}/new.txt`] })
    await r.passes('save', { paths: ['raw.txt'] })
    r.inner.git('add', '--', 'new.txt')
    r.inner.git('commit', '-qm', 'new')
    await r.kept('save') // committed inside, not yet recorded by the project
    r.git('add', '--', at)
    await r.kept('save')
  })

  test(`saving inside the nested dataset at ${at} is refused too`, async () => {
    const r = await withNested(at)
    await r.passes('save', {}, at)
    await put(r.inner.dir, 'new.txt')
    await r.kept('save', {}, at)
    await r.kept('run', {}, at)
    await r.kept('createSubdataset', { relativePath: 'x' }, at)
  })
}

test('removing the whole nested derivatives/ dataset is saved', async () => {
  const r = await withNested()
  await rm(r.inner.dir, { recursive: true, force: true })
  await r.passes('save')
})

// Windows: the nested dataset is on git-annex's adjusted branch, while the project records the branch underneath.
test('an adjusted nested dataset with nothing new does not hold up saving', async () => {
  const r = await withNested()
  r.inner.git('checkout', '-q', '-b', 'adjusted/main(unlocked)')
  r.inner.git('commit', '-q', '--allow-empty', '-m', 'git-annex adjusted branch')
  assert.match(r.git('status', '--porcelain'), /derivatives/)
  await r.passes('save')
})

test('through the app: Save refuses derivatives/ and saves the rest', { skip: noDatalad }, async () => {
  const r = await project({ files: ['derivatives/r.txt'] })
  const adapter = new DataLadAdapter({ runner })
  const save = (request = {}) => adapter.runCommand('save', { projectPath: r.dir, message: 'x', ...request })
  await put(r.dir, 'raw.txt', 'changed\n')
  await put(r.dir, 'derivatives/new.txt')
  const head = r.git('rev-parse', 'HEAD')
  const refused = await save()
  assert.equal(refused.userError?.code, 'DERIVATIVES_IN_RAW', refused.stderr)
  assert.equal(r.git('rev-parse', 'HEAD'), head)
  r.git('add', '--', 'derivatives/new.txt')
  const part = await save({ paths: ['raw.txt'] })
  assert.equal(part.ok, true, part.userError?.message ?? part.stderr)
  assert.equal(r.git('show', '--name-only', '--format=', 'HEAD'), 'raw.txt') // what was judged is what is committed
  await rm(join(r.dir, 'derivatives'), { recursive: true })
  r.git('reset', '-q')
  const removal = await save()
  assert.equal(removal.ok, true, removal.userError?.message ?? removal.stderr)
  assert.equal(r.git('ls-tree', '-r', '--name-only', 'HEAD', 'derivatives'), '')
})

// A branch "side" off the raw data with whatever `change` commits there; main stays checked out.
async function withSide(change, options) {
  const r = await project(options)
  r.git('checkout', '-q', '-b', 'side')
  await change(r)
  r.git('checkout', '-q', 'main')
  return r
}
const tip = (r, name = 'side') => ({ ref: r.git('rev-parse', name), name: `refs/heads/${name}` })
const refusedByApp = async (r, commandName, request = {}) => {
  const head = r.git('rev-parse', 'HEAD')
  const result = await new DataLadAdapter({ runner }).runCommand(commandName, { projectPath: r.dir, ...request })
  assert.equal(result.userError?.code, 'DERIVATIVES_IN_RAW', result.stdout + result.stderr)
  assert.equal(result.userError.message, MESSAGE)
  assert.equal(r.git('rev-parse', 'HEAD'), head)
}

for (const [what, files, change] of [
  ['adds', [], (r) => r.commit('Derivatives/new.txt')],
  ['changes', ['derivatives/r.txt'], (r) => r.commit('derivatives/r.txt', 'changed\n')]
]) {
  test(`a branch that ${what} something under derivatives/ is not merged into the raw data`, async () => {
    const r = await withSide(change, { files })
    await r.kept('merge', { branchName: 'side' })
    await r.kept('update', { incoming: [tip(r, 'main'), tip(r)] })
    await refusedByApp(r, 'merge', { branchName: 'side' })
    r.git('merge', '-q', '--no-ff', '--no-commit', 'side')
    await r.kept('finishMerge')
    await refusedByApp(r, 'finishMerge')
  })
}

test('a result staged by a merge counts even when it is gone from the folder again', async () => {
  const r = await withSide((r) => r.commit('derivatives/new.txt'))
  r.git('merge', '-q', '--no-ff', '--no-commit', 'side')
  await rm(join(r.dir, 'derivatives'), { recursive: true })
  await r.kept('finishMerge')
})

test('a nested dataset added or moved under derivatives/ is not merged', async () => {
  for (const before of [false, true]) {
    const r = await project()
    const link = async (commit) => {
      r.git('update-index', '--add', '--cacheinfo', `160000,${commit},derivatives/fs`)
      r.git('commit', '-qm', 'link')
    }
    if (before) await link(r.git('rev-parse', 'HEAD~1'))
    r.git('config', 'diff.ignoreSubmodules', 'all') // a setting must not hide it
    r.git('checkout', '-q', '-b', 'side')
    await link(r.git('rev-parse', 'HEAD'))
    r.git('checkout', '-q', 'main')
    await r.kept('merge', { branchName: 'side' })
    await r.kept('update', { incoming: [tip(r)] })
  }
})

test('removals under derivatives/ and the raw data’s own changes do not stop a merge', async () => {
  const r = await withSide(async (r) => {
    r.git('rm', '-q', '--', 'derivatives/old.txt')
    r.git('commit', '-qm', 'remove')
    await r.commit('side.txt')
  }, { files: ['derivatives/old.txt'] })
  await r.commit('derivatives/own.txt') // only on the raw data, e.g. from before the analysis
  await r.passes('merge', { branchName: 'side' })
  await r.passes('update', { incoming: [tip(r)] })
  r.git('merge', '-q', '--no-ff', '--no-commit', 'side')
  await r.passes('finishMerge')
})

for (const [what, options] of [['no analysis', { analysis: false }], ['no BIDS or PRISM file', { marker: null }],
  ['only a project.json', { marker: null, files: ['project.json'] }], ['a description without BIDSVersion', { content: '{"Name":"x"}\n' }]]) {
  test(`with ${what}, derivatives/ is merged as before`, async () => {
    const r = await withSide((r) => r.commit('derivatives/new.txt'), options)
    await r.passes('merge', { branchName: 'side' })
    await r.passes('update', { incoming: [tip(r)] })
    r.git('merge', '-q', '--no-ff', '--no-commit', 'side')
    await r.passes('finishMerge')
  })
}

test('what cannot be compared is not merged while an analysis exists', async () => {
  for (const analysis of [true, false]) {
    const r = await withSide((r) => r.commit('side.txt'), { analysis })
    const failing = { run: (command, args, options) => args.includes('diff') ? { failed: true, exitCode: 128, stdout: '', stderr: '' } : runner.run(command, args, options) }
    for (const [commandName, request] of [['merge', { branchName: 'side' }], ['update', { incoming: [tip(r)] }], ['finishMerge', {}]]) {
      const refusal = await analysisRefusal(failing, commandName, { projectPath: r.dir, ...request })
      assert.equal(refusal?.code ?? null, analysis ? 'ANALYSIS_UNKNOWN' : null, commandName)
    }
  }
})

test('through the app: Get updates does not bring derivatives/ into the raw data', { skip: noDatalad }, async () => {
  const r = await project()
  const base = await mkdtemp(join(tmpdir(), 'dlad-raw-server-'))
  const server = join(base, 'server')
  sh(base)('clone', '-q', '--bare', r.dir, server)
  r.git('remote', 'add', 'origin', server)
  r.git('fetch', '-q', 'origin')
  r.git('branch', '-q', '--set-upstream-to=origin/main', 'main')
  sh(base)('clone', '-q', server, 'colleague')
  const other = sh(join(base, 'colleague'))
  other('config', 'user.email', 'bo@example.org')
  other('config', 'user.name', 'Bo')
  await put(join(base, 'colleague'), 'derivatives/theirs.txt')
  other('add', '--', 'derivatives')
  other('commit', '-qm', 'results')
  other('push', '-q', 'origin', 'main')
  await refusedByApp(r, 'update')
})

test('a selection spelled the way Windows would still read it counts', async () => {
  const r = await project()
  await put(r.dir, 'derivatives/new.txt')
  r.git('add', '--', 'derivatives')
  for (const path of ['derivatives./new.txt', 'Derivatives /new.txt', 'derivatives/new.txt. ', 'derivatives...']) {
    await r.kept('save', { paths: [path] })
  }
  await r.passes('save', { paths: ['./raw.txt'] })
})

test('derivatives is not offered for nesting while a branch cannot be read', async () => {
  const r = await project({ analysis: false })
  r.git('checkout', '-q', '-b', 'big')
  await r.commit(LABEL_FILE, '/annex/objects/SHA256E-s10--ab.json\n')
  r.git('checkout', '-q', 'main')
  await put(r.dir, 'derivatives/r.txt')
  await put(r.dir, 'sub-01/a.txt')
  assert.deepEqual(await new DataLadAdapter({ runner }).findUnnestedBidsCandidates(r.dir), ['sub-01'])
})
