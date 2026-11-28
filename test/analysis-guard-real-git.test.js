// Real git and the real runner: no command of the app may bring analysis results into the raw data.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { LABEL_FILE, analysisRefusal, hasAnalysisHistory } from '../src/datalad/analysis.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const runner = new ProcessRunner()
const MESSAGE = 'This holds analysis results. They never go into the raw data. Open the analysis instead.'
const label = (analysis, rawBranch = 'main') =>
  JSON.stringify({ analysis, rawBranch, note: `Analysis results. Never merge this into ${rawBranch}.` })

async function makeRepo({ rawConfig = 'main' } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-guard-'))
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'ana@example.org')
  git('config', 'user.name', 'Ana')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.autocrlf', 'false')
  if (rawConfig) git('config', 'worldline.rawbranch', rawConfig)
  const commit = async (name, text) => {
    await writeFile(join(dir, name), text)
    git('add', '--', name)
    git('commit', '-qm', name)
  }
  await commit('raw.txt', 'raw\n')
  git('remote', 'add', 'origin', dir) // without a configured remote git creates no branch from a server one
  const adapter = new DataLadAdapter({ runner })
  const run = (commandName, request = {}) => adapter.runCommand(commandName, { projectPath: dir, ...request })
  return { dir, git, commit, run }
}

// main plus a labelled analysis branch with one result; main stays checked out.
async function withAnalysis(options, name = 'analysis/a') {
  const r = await makeRepo(options)
  r.git('checkout', '-q', '-b', name)
  await r.commit(LABEL_FILE, label(name))
  await r.commit('result.txt', 'result\n')
  r.git('checkout', '-q', 'main')
  return r
}

const missing = (r, name) => assert.rejects(access(join(r.dir, name)), `${name} is here`)
// Where the folder stands: nothing of this may change when a command is refused.
const state = async (r) => ({
  branch: r.git('rev-parse', '--symbolic-full-name', 'HEAD'),
  head: r.git('rev-parse', 'HEAD'),
  branches: r.git('for-each-ref', '--format=%(refname) %(objectname)'),
  status: r.git('status', '--porcelain'),
  raw: await readFile(join(r.dir, 'raw.txt'), 'utf8')
})

async function refused(r, commandName, request, code = 'ANALYSIS_INTO_RAW') {
  const before = await state(r)
  const result = await r.run(commandName, request)
  assert.equal(result.ok, false, `${commandName} ran: ${result.stdout}`)
  assert.equal(result.userError?.code, code, result.stderr)
  assert.ok(result.userError.title)
  if (code === 'ANALYSIS_INTO_RAW') assert.equal(result.userError.message, MESSAGE)
  assert.deepEqual(await state(r), before)
  return result
}

async function allowed(r, commandName, request) {
  const result = await r.run(commandName, request)
  assert.equal(result.ok, true, result.userError?.message ?? result.stderr)
  return result
}

test('a labelled branch is not merged into the raw data', async () => {
  const r = await withAnalysis()
  await refused(r, 'merge', { branchName: 'analysis/a' })
  await missing(r, 'result.txt')
})

test('a renamed analysis branch is not merged', async () => {
  const r = await withAnalysis()
  r.git('branch', '-m', 'analysis/a', 'harmless')
  await refused(r, 'merge', { branchName: 'harmless' })
})

test('a branch made from an analysis is not merged', async () => {
  const r = await withAnalysis()
  r.git('checkout', '-q', '-b', 'child', 'analysis/a')
  await r.commit('more.txt', 'more\n')
  r.git('checkout', '-q', 'main')
  await refused(r, 'merge', { branchName: 'child' })
})

test('a detour over a side branch is not merged', async () => {
  const r = await withAnalysis()
  r.git('checkout', '-q', '-b', 'side', 'main')
  await r.commit('side.txt', 'side\n')
  r.git('merge', '-q', '--no-edit', 'analysis/a')
  r.git('rm', '-q', '--', LABEL_FILE)
  r.git('commit', '-qm', 'tidy')
  r.git('checkout', '-q', 'main')
  r.git('branch', '-qD', 'analysis/a')
  await refused(r, 'merge', { branchName: 'side' })
})

for (const rawConfig of ['main', null]) {
  test(`removing the label does not clean a branch (raw branch ${rawConfig ?? 'not noted'})`, async () => {
    const r = await withAnalysis({ rawConfig })
    r.git('checkout', '-q', 'analysis/a')
    r.git('rm', '-q', '--', LABEL_FILE)
    r.git('commit', '-qm', 'unmark')
    r.git('checkout', '-q', 'main')
    await refused(r, 'merge', { branchName: 'analysis/a' })
    await refused(r, 'switchBranch', { branchName: 'analysis/a' })
  })
}

test('merge is judged on what git would merge: a tag, a full name, a commit, the server copy', async () => {
  const r = await withAnalysis()
  r.git('tag', '-a', '-m', 'v', 'v1', 'analysis/a')
  r.git('update-ref', 'refs/remotes/origin/analysis/a', 'analysis/a')
  // For merge git prefers the tag over the branch of the same name.
  r.git('branch', 'same', 'main')
  r.git('tag', 'same', 'analysis/a')
  const hash = r.git('rev-parse', 'analysis/a')
  for (const branchName of ['v1', 'refs/heads/analysis/a', 'heads/analysis/a', hash, hash.slice(0, 8), 'origin/analysis/a', 'same']) {
    await refused(r, 'merge', { branchName })
  }
})

test('a branch named like a server branch is judged as the local branch git takes', async () => {
  const r = await withAnalysis()
  r.git('branch', 'origin/fine', 'main')
  r.git('update-ref', 'refs/remotes/origin/fine', 'analysis/a')
  await allowed(r, 'merge', { branchName: 'origin/fine' })
  await allowed(r, 'switchBranch', { branchName: 'origin/fine' })
})

test('an analysis marked only on the server is refused although the local branch has no label yet', async () => {
  const r = await makeRepo()
  r.git('checkout', '-q', '-b', 'later')
  await r.commit('result.txt', 'result\n')
  r.git('checkout', '-q', '-b', 'marked')
  await r.commit(LABEL_FILE, label('later'))
  r.git('update-ref', 'refs/remotes/origin/later', 'HEAD')
  r.git('checkout', '-q', 'main')
  r.git('branch', '-qD', 'marked')
  await refused(r, 'merge', { branchName: 'later' })
  await refused(r, 'switchBranch', { branchName: 'later' })
})

test('finishMerge does not complete a merge started with plain git', async () => {
  const r = await withAnalysis()
  r.git('merge', '-q', '--no-ff', '--no-commit', 'analysis/a')
  await refused(r, 'finishMerge')
  assert.ok(r.git('rev-parse', 'MERGE_HEAD'))
})

test('finishMerge looks at every branch of an octopus merge', async () => {
  const r = await withAnalysis()
  r.git('checkout', '-q', '-b', 'fine', 'main')
  await r.commit('fine.txt', 'fine\n')
  r.git('checkout', '-q', 'main')
  r.git('merge', '-q', '--no-ff', '--no-commit', 'fine', 'analysis/a')
  await refused(r, 'finishMerge')
})

// Saving during an open merge concludes it, so it is the same as finishing it.
test('Save, Run and a new nested folder do not complete such a merge either', async () => {
  const r = await withAnalysis()
  r.git('merge', '-q', '--no-ff', '--no-commit', 'analysis/a')
  await refused(r, 'save', { message: 'x' })
  await refused(r, 'run', { message: 'x', command: 'echo x' })
  await refused(r, 'createSubdataset', { relativePath: 'new' })
})

test('the raw data folder does not switch to an analysis or its history', async () => {
  const r = await withAnalysis()
  r.git('branch', 'child', 'analysis/a')
  r.git('tag', 'v1', 'analysis/a')
  r.git('update-ref', 'refs/remotes/origin/far', 'analysis/a')
  r.git('update-ref', 'refs/remotes/origin/analysis/a', 'analysis/a')
  const hash = r.git('rev-parse', 'analysis/a')
  // "far" is only on the server: checkout would make a local branch from it.
  for (const branchName of ['analysis/a', 'child', 'v1', hash, 'origin/analysis/a', 'far', 'refs/heads/analysis/a', 'main...analysis/a']) {
    const code = branchName.includes('...') ? 'ANALYSIS_UNKNOWN' : 'ANALYSIS_INTO_RAW'
    await refused(r, 'switchBranch', { branchName }, code)
  }
  await missing(r, 'result.txt')
})

test('"the branch before" is judged as the branch it stands for', async () => {
  const r = await withAnalysis()
  r.git('checkout', '-q', 'analysis/a')
  r.git('checkout', '-q', 'main')
  await refused(r, 'switchBranch', { branchName: '@{-1}' })
})

test('a new branch is not started at a save point of an analysis', async () => {
  const r = await withAnalysis()
  await refused(r, 'createBranchAt', { branchName: 'restore/x', startPoint: r.git('rev-parse', 'analysis/a') })
  await allowed(r, 'createBranchAt', { branchName: 'restore/y', startPoint: r.git('rev-parse', 'main') })
})

test('a file is not restored from a save point with analysis history', async () => {
  const r = await withAnalysis()
  r.git('checkout', '-q', 'analysis/a')
  await r.commit('raw.txt', 'changed by analysis\n')
  r.git('checkout', '-q', 'main')
  const commitHash = r.git('rev-parse', 'analysis/a')
  await refused(r, 'restoreFileFromCommit', { commitHash, paths: ['raw.txt'] })
  await refused(r, 'restoreFileFromCommit', { commitHash: commitHash.slice(0, 8), paths: ['result.txt'] })
  await missing(r, 'result.txt')
})

test('on an ordinary branch of the raw data folder the same rules hold', async () => {
  const r = await withAnalysis()
  r.git('checkout', '-q', '-b', 'feature')
  await refused(r, 'merge', { branchName: 'analysis/a' })
  await refused(r, 'switchBranch', { branchName: 'analysis/a' })
  await refused(r, 'restoreFileFromCommit', { commitHash: r.git('rev-parse', 'analysis/a'), paths: ['result.txt'] })
})

test('a project folder opened below the top of the repository is guarded too', async () => {
  const r = await withAnalysis()
  await mkdir(join(r.dir, 'inner'))
  const refusal = await analysisRefusal(runner, 'merge', { projectPath: join(r.dir, 'inner'), branchName: 'analysis/a' })
  assert.equal(refusal?.code, 'ANALYSIS_INTO_RAW')
})

test('with analyses present, ordinary work in the raw data folder goes on', async () => {
  const r = await withAnalysis()
  r.git('checkout', '-q', '-b', 'feature')
  await r.commit('feature.txt', 'feature\n')
  r.git('checkout', '-q', 'main')
  await allowed(r, 'switchBranch', { branchName: 'feature' })
  await allowed(r, 'switchBranch', { branchName: 'main' })
  await allowed(r, 'restoreFileFromCommit', { commitHash: r.git('rev-parse', 'feature'), paths: ['feature.txt'] })
  r.git('clean', '-qf')
  await allowed(r, 'merge', { branchName: 'feature' })
  await r.commit('later.txt', 'later\n')
  r.git('checkout', '-q', '-b', 'other', 'HEAD~1')
  await r.commit('other.txt', 'other\n')
  r.git('checkout', '-q', 'main')
  r.git('merge', '-q', '--no-ff', '--no-commit', 'other')
  await allowed(r, 'finishMerge')
})

test('in an analysis the raw data can be merged in, and switching back works', async () => {
  const r = await withAnalysis()
  await r.commit('newer.txt', 'newer\n')
  r.git('checkout', '-q', 'analysis/a')
  await allowed(r, 'merge', { branchName: 'main' })
  await allowed(r, 'switchBranch', { branchName: 'main' })
  await missing(r, 'result.txt')
})

test('a project without an analysis is unaffected, also with no branch checked out', async () => {
  const r = await makeRepo({ rawConfig: null })
  r.git('checkout', '-q', '-b', 'feature')
  await r.commit('feature.txt', 'feature\n')
  r.git('update-ref', 'refs/remotes/origin/far', 'feature')
  r.git('checkout', '-q', 'main')
  await allowed(r, 'switchBranch', { branchName: 'far' })
  await allowed(r, 'switchBranch', { branchName: r.git('rev-parse', 'main') })
  await allowed(r, 'switchBranch', { branchName: 'main' })
  await allowed(r, 'restoreFileFromCommit', { commitHash: r.git('rev-parse', 'feature'), paths: ['feature.txt'] })
  r.git('clean', '-qf')
  await allowed(r, 'merge', { branchName: 'feature' })
  const gone = await r.run('switchBranch', { branchName: 'no-such-branch' })
  assert.equal(gone.userError?.code, 'UNKNOWN') // git's own answer, not the guard's
})

test('when the folder cannot be told apart, merge, switch and restore are refused with the reason', async () => {
  const r = await withAnalysis()
  r.git('branch', 'feature')
  const commitHash = r.git('rev-parse', 'main')
  r.git('checkout', '-q', '--detach')
  for (const [commandName, request] of [
    ['merge', { branchName: 'feature' }],
    ['finishMerge', {}],
    ['switchBranch', { branchName: 'main' }],
    ['createBranchAt', { branchName: 'x', startPoint: commitHash }],
    ['restoreFileFromCommit', { commitHash, paths: ['raw.txt'] }]
  ]) {
    const result = await refused(r, commandName, request, 'ANALYSIS_UNKNOWN')
    assert.match(result.userError.message, /not on any branch/)
  }
})

test('an unreadable label refuses even though no analysis is listed', async () => {
  const r = await makeRepo()
  r.git('checkout', '-q', '-b', 'analysis/a')
  await r.commit(LABEL_FILE, '/annex/objects/SHA256E-s10--ab.json\n')
  r.git('checkout', '-q', 'main')
  r.git('branch', 'feature')
  await refused(r, 'merge', { branchName: 'feature' }, 'ANALYSIS_UNKNOWN')
})

test('history git cannot read counts as analysis history', async () => {
  const r = await makeRepo()
  assert.equal(await hasAnalysisHistory(runner, r.dir, 'refs/heads/main', 'main'), false)
  assert.equal(await hasAnalysisHistory(runner, r.dir, 'refs/heads/no-such', 'main'), true)
  const failing = { run: (command, args, options) => args.includes('log') ? Promise.resolve({ failed: true, exitCode: 128, stdout: '', stderr: 'boom' }) : runner.run(command, args, options) }
  r.git('branch', 'feature')
  const refusal = await analysisRefusal(failing, 'merge', { projectPath: r.dir, branchName: 'feature' })
  assert.equal(refusal?.code, 'ANALYSIS_INTO_RAW')
})

// A "server" that is somebody's folder with an analysis checked out gives that analysis as its default branch.
test('an analysis named as the raw data branch does not hide its own history', async () => {
  const r = await withAnalysis({ rawConfig: null })
  r.git('update-ref', 'refs/remotes/origin/analysis/a', 'analysis/a')
  r.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/analysis/a')
  await refused(r, 'merge', { branchName: 'analysis/a' })
  await refused(r, 'switchBranch', { branchName: 'analysis/a' })
  r.git('branch', 'feature')
  await allowed(r, 'switchBranch', { branchName: 'feature' })
})

test('commands that bring nothing in are not asked about', async () => {
  const silent = { run: () => assert.fail('git was run') }
  for (const commandName of ['abortMerge', 'get', 'createBranch', 'discardChanges', 'cloneInstall']) {
    assert.equal(await analysisRefusal(silent, commandName, { projectPath: '/nowhere' }), null)
  }
})
