// Real git and the real runner: no command of the app may bring analysis results into the raw data.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdir, mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { LABEL_FILE, analysisInfo, analysisRefusal, findRawBranch, hasAnalysisHistory } from '../src/datalad/analysis.js'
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

test('a folder on an analysis branch takes no merge and does not switch', async () => {
  const r = await withAnalysis()
  await r.commit('newer.txt', 'newer\n')
  r.git('checkout', '-q', 'analysis/a')
  await refused(r, 'merge', { branchName: 'main' }, 'ANALYSIS_NO_MERGE')
  await refused(r, 'switchBranch', { branchName: 'main' }, 'ANALYSIS_STAYS')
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
    ['switchBranch', { branchName: 'feature' }],
    ['switchBranch', { branchName: 'analysis/a' }],
    ['switchBranch', { branchName: commitHash }],
    ['switchBranch', { branchName: 'refs/heads/main' }], // that would stay off every branch
    ['createBranchAt', { branchName: 'x', startPoint: commitHash }],
    ['restoreFileFromCommit', { commitHash, paths: ['raw.txt'] }]
  ]) {
    const result = await refused(r, commandName, request, 'ANALYSIS_UNKNOWN')
    assert.match(result.userError.message, /not on any branch\. Switch back to main first\./)
  }
  await allowed(r, 'switchBranch', { branchName: 'main' })
  assert.equal(r.git('rev-parse', '--symbolic-full-name', 'HEAD'), 'refs/heads/main')
})

test('the way back to the raw data stays open when something else cannot be told, also on an adjusted branch', async () => {
  const r = await withAnalysis()
  r.git('branch', 'adjusted/main(unlocked)', 'main')
  r.git('checkout', '-q', '-b', 'analysis/big')
  await r.commit(LABEL_FILE, '/annex/objects/SHA256E-s10--ab.json\n')
  await refused(r, 'switchBranch', { branchName: 'analysis/a' }, 'ANALYSIS_UNKNOWN')
  await allowed(r, 'switchBranch', { branchName: 'adjusted/main(unlocked)' })
  await allowed(r, 'switchBranch', { branchName: 'main' })
})

test('going back to a raw data branch that already holds analysis work stays possible, since it adds nothing', async () => {
  const r = await withAnalysis()
  r.git('branch', 'feature')
  r.git('branch', 'adjusted/main(unlocked)')
  r.git('merge', '-q', '--no-edit', 'analysis/a')
  const hash = r.git('rev-parse', 'HEAD')
  r.git('checkout', '-q', 'feature') // what is checked out is known
  for (const [commandName, request] of [
    ['merge', { branchName: 'main' }],
    ['createBranchAt', { branchName: 'x', startPoint: hash }],
    ['restoreFileFromCommit', { commitHash: hash, paths: ['result.txt'] }],
    ['switchBranch', { branchName: hash }],
    ['switchBranch', { branchName: 'refs/heads/main' }]
  ]) {
    await refused(r, commandName, request, 'ANALYSIS_UNKNOWN')
  }
  await allowed(r, 'switchBranch', { branchName: 'main' })
  r.git('checkout', '-q', '--detach', 'feature') // and also when it is not
  await allowed(r, 'switchBranch', { branchName: 'main' })
  r.git('checkout', '-q', 'feature')
  await allowed(r, 'switchBranch', { branchName: 'adjusted/main(unlocked)' })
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
  assert.equal(refusal?.code, 'ANALYSIS_UNKNOWN')
})

// 1. The raw branch's name is no free pass: what git-annex would copy from its adjusted form into it is judged.
for (const from of ['other', 'analysis/a']) {
  test(`an adjusted raw branch that holds analysis work is not switched to (from ${from})`, async () => {
    const r = await withAnalysis()
    r.git('branch', 'other')
    r.git('checkout', '-q', '-b', 'adjusted/main(unlocked)', 'analysis/a')
    r.git('checkout', '-q', from)
    await refused(r, 'switchBranch', { branchName: 'adjusted/main(unlocked)' })
    if (from === 'other') await allowed(r, 'switchBranch', { branchName: 'main' })
    else await refused(r, 'switchBranch', { branchName: 'main' }, 'ANALYSIS_STAYS')
  })
}

// 2. A "server" that is somebody's folder with an analysis checked out gives that analysis as its default branch.
async function analysisAsDefault() {
  const r = await withAnalysis({ rawConfig: null })
  r.git('update-ref', 'refs/remotes/origin/analysis/a', 'analysis/a')
  r.git('update-ref', 'refs/remotes/origin/main', 'main')
  r.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/analysis/a')
  return r
}

test('a server default that is an analysis is never taken for the raw data; its label says which branch is', async () => {
  const r = await analysisAsDefault()
  assert.equal(await findRawBranch(runner, r.dir), 'main')
  await refused(r, 'merge', { branchName: 'analysis/a' })
  await refused(r, 'switchBranch', { branchName: 'analysis/a' })
  r.git('checkout', '-q', 'analysis/a')
  await refused(r, 'switchBranch', { branchName: 'main' }, 'ANALYSIS_STAYS') // recognised as an analysis folder
})

for (const [what, spoil] of [
  ['is not here', (r) => r.git('branch', '-qm', 'main', 'elsewhere')],
  ['is itself an analysis', async (r) => {
    await r.commit(LABEL_FILE, label('main', 'trunk'))
  }]
]) {
  test(`when the branch that label names ${what}, nothing can be told`, async () => {
    const r = await analysisAsDefault()
    r.git('branch', 'feature')
    await spoil(r)
    assert.equal(await findRawBranch(runner, r.dir), null)
    const info = await analysisInfo(runner, r.dir)
    assert.equal(info.kind, 'unknown', JSON.stringify(info))
    await refused(r, 'merge', { branchName: 'feature' }, 'ANALYSIS_UNKNOWN')
    await refused(r, 'switchBranch', { branchName: 'analysis/a' }, 'ANALYSIS_UNKNOWN')
  })
}

// 3. A switch drops the open merge but keeps its files, which the next Save would put on the new branch.
const SWITCHES = (r) => [
  ['switchBranch', { branchName: 'main' }],
  ['createBranch', { branchName: 'new' }],
  ['createBranchAt', { branchName: 'new', startPoint: r.git('rev-parse', 'main') }]
]

for (const [what, rawConfig, start] of [
  ['merge', 'main', (r) => r.git('merge', '-q', '--no-ff', '--no-commit', 'analysis/a')],
  ['merge of work whose label was removed again', 'main', (r) => {
    r.git('checkout', '-q', 'analysis/a')
    r.git('rm', '-q', '--', LABEL_FILE)
    r.git('commit', '-qm', 'unmark')
    r.git('checkout', '-q', 'other')
    const hash = r.git('rev-parse', 'analysis/a')
    r.git('branch', '-qD', 'analysis/a') // only the open merge still holds it
    r.git('merge', '-q', '--no-ff', '--no-commit', hash)
  }],
  ['cherry-pick', 'main', async (r) => {
    r.git('cherry-pick', '-n', 'analysis/a')
    await writeFile(join(r.dir, '.git', 'CHERRY_PICK_HEAD'), `${r.git('rev-parse', 'analysis/a')}\n`)
  }],
  ['revert', 'main', (r) => writeFile(join(r.dir, '.git', 'REVERT_HEAD'), `${r.git('rev-parse', 'analysis/a')}\n`)]
]) {
  test(`no branch is changed or started while a ${what} is open`, async () => {
    const r = await withAnalysis({ rawConfig })
    r.git('checkout', '-q', '-b', 'other')
    await r.commit('other.txt', 'other\n')
    await start(r)
    for (const [commandName, request] of SWITCHES(r)) {
      const result = await refused(r, commandName, request, 'ANALYSIS_UNKNOWN')
      assert.match(result.userError.message, /merge, cherry-pick or revert is unfinished/)
    }
  })
}

test('an open merge whose history cannot be read blocks the switch', async () => {
  const r = await makeRepo()
  r.git('checkout', '-q', '-b', 'feature')
  await r.commit('feature.txt', 'feature\n')
  r.git('checkout', '-q', 'main')
  r.git('merge', '-q', '--no-ff', '--no-commit', 'feature')
  const failing = { run: (command, args, options) => args.includes('--all') ? Promise.resolve({ failed: true, exitCode: 128, stdout: '', stderr: 'boom' }) : runner.run(command, args, options) }
  const refusal = await analysisRefusal(failing, 'switchBranch', { projectPath: r.dir, branchName: 'feature' })
  assert.equal(refusal?.code, 'ANALYSIS_UNKNOWN')
})

test('cancelling that merge opens the way again', async () => {
  const r = await withAnalysis()
  r.git('checkout', '-q', '-b', 'other')
  r.git('merge', '-q', '--no-ff', '--no-commit', 'analysis/a')
  await allowed(r, 'abortMerge')
  await allowed(r, 'switchBranch', { branchName: 'main' })
  await allowed(r, 'createBranch', { branchName: 'new' })
})

test('an open merge in a project without any analysis is left to git, as is a new branch with nothing open', async () => {
  const plain = await makeRepo()
  plain.git('checkout', '-q', '-b', 'feature')
  await plain.commit('feature.txt', 'feature\n')
  plain.git('checkout', '-q', 'main')
  plain.git('merge', '-q', '--no-ff', '--no-commit', 'feature')
  for (const [commandName, request] of SWITCHES(plain)) {
    assert.equal(await analysisRefusal(runner, commandName, { projectPath: plain.dir, ...request }), null, commandName)
  }
  const unclear = await withAnalysis()
  unclear.git('checkout', '-q', '--detach')
  await allowed(unclear, 'createBranch', { branchName: 'new' })
})

// Someone merged an analysis outside the app: leaving the raw branch's history out would now let everything through.
test('once the raw data holds analysis work, nothing more is brought in and the reason is said', async () => {
  const r = await withAnalysis()
  r.git('merge', '-q', '--no-edit', 'analysis/a')
  r.git('checkout', '-q', 'analysis/a')
  await r.commit('result2.txt', 'two\n')
  const hash = r.git('rev-parse', 'HEAD')
  r.git('branch', 'child')
  r.git('checkout', '-q', 'main')
  for (const [commandName, request] of [
    ['merge', { branchName: hash }],
    ['merge', { branchName: 'child' }],
    ['switchBranch', { branchName: 'child' }],
    ['restoreFileFromCommit', { commitHash: hash, paths: ['result2.txt'] }]
  ]) {
    const result = await refused(r, commandName, request, 'ANALYSIS_UNKNOWN')
    assert.match(result.userError.message, /The raw data already holds analysis work/)
  }
  assert.equal(await hasAnalysisHistory(runner, r.dir, 'refs/heads/main', 'main'), true)
})

test('the raw data’s own history is read once per command, however much is brought in', async () => {
  const r = await withAnalysis()
  for (const name of ['one', 'two']) {
    r.git('checkout', '-q', '-b', name, 'main')
    await r.commit(`${name}.txt`, `${name}\n`)
  }
  r.git('checkout', '-q', 'main')
  r.git('merge', '-q', '--no-ff', '--no-commit', 'one', 'two')
  let logs = 0
  const counting = { run: (command, args, options) => { if (args.includes('log')) logs += 1; return runner.run(command, args, options) } }
  assert.equal(await analysisRefusal(counting, 'finishMerge', { projectPath: r.dir }), null)
  assert.equal(logs, 3) // the raw branch once, then each of the two
})

for (const [head, what] of [['CHERRY_PICK_HEAD', 'cherry-pick'], ['REVERT_HEAD', 'revert']]) {
  test(`an unfinished ${what} is not concluded while an analysis exists`, async () => {
    const r = await withAnalysis()
    await r.commit('raw.txt', 'second\n')
    await writeFile(join(r.dir, '.git', head), `${r.git('rev-parse', 'analysis/a')}\n`)
    for (const [commandName, request] of [
      ['save', { message: 'x' }], ['run', { message: 'x', command: 'echo x' }], ['finishMerge', {}], ['createSubdataset', { relativePath: 'new' }]
    ]) {
      const result = await refused(r, commandName, request, 'ANALYSIS_UNKNOWN')
      assert.match(result.userError.message, /cherry-pick or revert/)
    }
    // Also when the folder is on the analysis itself.
    r.git('checkout', '-q', 'analysis/a')
    await writeFile(join(r.dir, '.git', head), `${r.git('rev-parse', 'main')}\n`)
    assert.equal((await analysisRefusal(runner, 'save', { projectPath: r.dir }))?.code, 'ANALYSIS_UNKNOWN')
  })

  test(`an unfinished ${what} in a project without an analysis is left to git`, async () => {
    const r = await makeRepo()
    await writeFile(join(r.dir, '.git', head), `${r.git('rev-parse', 'HEAD')}\n`)
    for (const commandName of ['save', 'run', 'finishMerge', 'createSubdataset']) {
      assert.equal(await analysisRefusal(runner, commandName, { projectPath: r.dir }), null)
    }
  })
}

test('names given to git cannot be read as options', async () => {
  const r = await withAnalysis()
  r.git('branch', 'feature')
  const calls = []
  const recording = { run: (command, args, options) => { calls.push(args); return runner.run(command, args, options) } }
  assert.equal(await analysisRefusal(recording, 'merge', { projectPath: r.dir, branchName: 'feature' }), null)
  assert.equal(await analysisRefusal(recording, 'switchBranch', { projectPath: r.dir, branchName: 'main~0' }), null)
  const named = calls.filter((args) => (args.includes('rev-parse') && !args.includes('--git-path') && !args.includes('--show-toplevel')) || args.includes('log'))
  assert.ok(named.length >= 4)
  for (const args of named) {
    const end = args.indexOf('--end-of-options')
    assert.ok(end > 0, args.join(' '))
    assert.ok(!args.slice(0, end).some((arg) => /feature|main/.test(arg) && arg !== r.dir), args.join(' '))
  }
})

test('commands that bring nothing in are not asked about', async () => {
  const silent = { run: () => assert.fail('git was run') }
  for (const commandName of ['abortMerge', 'get', 'discardChanges', 'cloneInstall']) {
    assert.equal(await analysisRefusal(silent, commandName, { projectPath: '/nowhere' }), null)
  }
})

const has = (command, args) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const noDatalad = !has('datalad', ['--version']) && 'datalad is needed'
const noAnnex = (noDatalad || !has('git', ['annex', 'version'])) && 'git-annex and datalad are needed'

// A bare server holding main and analysis/a, the person's folder (`r`) and a colleague who uses plain git.
async function withServer({ annex = false } = {}) {
  const r = await withAnalysis()
  const base = await mkdtemp(join(tmpdir(), 'dlad-guard-server-'))
  const server = join(base, 'server')
  const at = (cwd) => (...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()
  at(base)('clone', '-q', '--bare', r.dir, server)
  r.git('remote', 'set-url', 'origin', server)
  if (annex) r.git('annex', 'init', '-q')
  r.git('fetch', '-q', 'origin')
  const other = join(base, 'colleague')
  at(base)('clone', '-q', server, other)
  const colleague = at(other)
  colleague('config', 'user.email', 'bo@example.org')
  colleague('config', 'user.name', 'Bo')
  colleague('config', 'commit.gpgsign', 'false')
  const send = async (branch, name, text = `${name}\n`) => {
    colleague('checkout', '-q', branch)
    await writeFile(join(other, name), text)
    colleague('add', '--', name)
    colleague('commit', '-qm', name)
    colleague('push', '-q', 'origin', branch)
  }
  // The colleague merges the analysis outside the app and sends the result as `branch`.
  const pollute = (branch = 'main') => {
    colleague('checkout', '-q', 'main')
    colleague('merge', '-q', '--no-edit', 'origin/analysis/a')
    colleague('push', '-q', 'origin', `main:${branch}`)
  }
  return { ...r, server, colleague, send, pollute }
}

// On Windows `git annex init` has already done this.
const adjust = (r) => { if (!r.git('branch', '--show-current').startsWith('adjusted/')) r.git('annex', 'adjust', '--unlock') }

async function updateRefused(r, code = 'ANALYSIS_INTO_RAW') {
  const where = () => [r.git('rev-parse', '--symbolic-full-name', 'HEAD'), r.git('rev-parse', 'HEAD'), r.git('for-each-ref', 'refs/heads'), r.git('status', '--porcelain')]
  const before = where()
  const result = await r.run('update')
  assert.equal(result.ok, false, `update ran: ${result.stdout}`)
  assert.equal(result.userError?.code, code, result.stdout + result.stderr)
  assert.deepEqual(where(), before)
  await missing(r, 'result.txt')
}

test('Get updates does not bring merged analysis results into the raw data', { skip: noDatalad }, async () => {
  const r = await withServer()
  r.pollute() // not fetched here yet: the check has to fetch first
  await updateRefused(r)
  // And the way is not open afterwards either.
  r.git('checkout', '-q', 'analysis/a')
  await r.commit('result2.txt', 'two\n')
  r.git('checkout', '-q', 'main')
  await refused(r, 'merge', { branchName: 'analysis/a' })
  await refused(r, 'merge', { branchName: r.git('rev-parse', 'analysis/a') })
})

test('Get updates on an ordinary branch does not bring analysis results either', { skip: noDatalad }, async () => {
  const r = await withServer()
  r.colleague('push', '-q', 'origin', 'main:feature')
  r.git('fetch', '-q', 'origin')
  r.git('checkout', '-q', 'feature')
  r.pollute('feature')
  await updateRefused(r)
})

test('Get updates merges exactly the commit that was checked', { skip: noDatalad }, async () => {
  const r = await withServer()
  await r.send('main', 'good.txt')
  r.colleague('checkout', '-q', '-b', 'bad', 'origin/analysis/a')
  r.colleague('push', '-q', 'origin', 'bad')
  r.git('fetch', '-q', 'origin')
  const bad = r.git('rev-parse', 'origin/bad')
  // Something else moves the server's branch after the check and before the merge.
  const moving = {
    run: (command, args, options) => {
      if (args.includes('merge') && !args.includes('merge-base')) r.git('update-ref', 'refs/remotes/origin/main', bad)
      return runner.run(command, args, options)
    }
  }
  const result = await new DataLadAdapter({ runner: moving }).runCommand('update', { projectPath: r.dir })
  assert.equal(result.ok, true, result.stdout + result.stderr)
  assert.equal(await readFile(join(r.dir, 'good.txt'), 'utf8'), 'good.txt\n')
  await missing(r, 'result.txt')
})

test('Get updates still brings ordinary changes, merges them with own saves and reports conflicts', { skip: noDatalad }, async () => {
  const r = await withServer()
  await r.send('main', 'theirs.txt')
  await allowed(r, 'update')
  assert.equal(await readFile(join(r.dir, 'theirs.txt'), 'utf8'), 'theirs.txt\n')

  await r.commit('mine.txt', 'mine\n')
  await r.send('main', 'more.txt')
  await allowed(r, 'update')
  assert.equal(await readFile(join(r.dir, 'more.txt'), 'utf8'), 'more.txt\n')
  assert.equal(r.git('log', '-1', '--format=%s'), 'Merge remote-tracking branch \'origin/main\'')

  await allowed(r, 'update') // nothing new

  await r.commit('raw.txt', 'mine\n')
  await r.send('main', 'raw.txt', 'theirs\n')
  const result = await r.run('update')
  assert.equal(result.ok, false)
  assert.equal(result.userError.code, 'MERGE_CONFLICT', result.stdout + result.stderr)
  assert.ok(r.git('rev-parse', 'MERGE_HEAD'))
})

test('Get updates without a server does nothing; for a branch the server lacks it says so', { skip: noDatalad }, async () => {
  const alone = await makeRepo()
  alone.git('remote', 'remove', 'origin')
  await allowed(alone, 'update')

  const r = await withServer()
  r.git('checkout', '-q', '-b', 'only-here')
  const result = await r.run('update')
  assert.equal(result.ok, false)
  assert.match(result.stderr, /Could not determine update target/)
})

test('Stop between fetching and merging is reported as stopped, and nothing is merged', { skip: noDatalad }, async () => {
  const r = await withServer()
  await r.send('main', 'theirs.txt')
  const stop = new AbortController()
  const stopping = {
    run: (command, args, options) => {
      if (args.includes('--get-regexp')) stop.abort()
      return runner.run(command, args, options)
    }
  }
  const head = r.git('rev-parse', 'HEAD')
  const result = await new DataLadAdapter({ runner: stopping }).runCommand('update', { projectPath: r.dir }, { signal: stop.signal })
  assert.equal(result.userError?.code, 'CANCELLED', result.stderr)
  assert.equal(r.git('rev-parse', 'HEAD'), head)
})

test('Get updates says so when, with several servers, the branch names no branch to take from', { skip: noDatalad }, async () => {
  const r = await withServer()
  await r.send('main', 'theirs.txt')
  r.git('remote', 'add', 'second', r.server)
  r.git('config', 'branch.main.remote', 'origin')
  const head = r.git('rev-parse', 'HEAD')
  const result = await r.run('update')
  assert.equal(result.ok, false, 'reported as received although nothing was merged')
  assert.match(result.stderr, /Could not determine update target/)
  assert.equal(r.git('rev-parse', 'HEAD'), head)

  r.git('config', 'branch.main.merge', 'refs/heads/main')
  await allowed(r, 'update')
  assert.equal(await readFile(join(r.dir, 'theirs.txt'), 'utf8'), 'theirs.txt\n')
})

// `datalad update --merge` runs `git annex merge`, which takes "synced/<branch>" of this folder too: kept as it was.
test('Get updates takes saves waiting in the synced branch of this folder, as DataLad does', { skip: noAnnex }, async () => {
  const results = []
  for (const how of ['datalad', 'app']) {
    const r = await withServer({ annex: true })
    const branch = r.git('branch', '--show-current')
    r.git('checkout', '-q', '-b', 'waiting', 'main')
    await r.commit('waiting.txt', 'waiting\n')
    r.git('checkout', '-q', branch)
    r.git('branch', 'synced/main', 'waiting')
    if (how === 'app') await allowed(r, 'update')
    else execFileSync('datalad', ['-C', r.dir, 'update', '--merge'], { stdio: 'pipe' })
    results.push(r.git('ls-tree', '--name-only', 'main').includes('waiting.txt'))
  }
  assert.deepEqual(results, [true, true])
})

test('Get updates in an analysis brings that analysis', { skip: noDatalad }, async () => {
  const r = await withServer()
  r.git('checkout', '-q', 'analysis/a')
  await r.send('analysis/a', 'newer.txt')
  await allowed(r, 'update')
  assert.equal(await readFile(join(r.dir, 'newer.txt'), 'utf8'), 'newer.txt\n')
})

test('analysis work waiting on an adjusted raw branch does not reach the raw data or the server', { skip: noAnnex }, async () => {
  const r = await withServer({ annex: true })
  adjust(r)
  r.git('cherry-pick', 'analysis/a~1', 'analysis/a')
  r.git('checkout', '-qf', '-b', 'other', 'main')
  const result = await r.run('switchBranch', { branchName: 'adjusted/main(unlocked)' })
  assert.equal(result.userError?.code, 'ANALYSIS_INTO_RAW', result.stderr)
  assert.equal(r.git('branch', '--show-current'), 'other')
  assert.ok(!r.git('ls-tree', '--name-only', 'main').includes('result.txt'))
})

test('Get updates is refused when the folder is on no branch', { skip: noDatalad }, async () => {
  const r = await withServer()
  r.git('checkout', '-q', '--detach')
  await updateRefused(r, 'ANALYSIS_UNKNOWN')
})

// git-annex also merges "synced/<branch>", where others' saves land when they use git-annex to send.
test('Get updates judges the synced branch git-annex would merge too', { skip: noAnnex }, async () => {
  const r = await withServer({ annex: true })
  r.git('branch', 'synced/main', 'analysis/a')
  await updateRefused(r)
})

for (const where of ['the branch', 'the synced branch']) {
  test(`Get updates on an adjusted branch does not bring results from ${where} of the server`, { skip: noAnnex }, async () => {
    const r = await withServer({ annex: true })
    adjust(r)
    r.pollute(where === 'the branch' ? 'main' : 'synced/main')
    await updateRefused(r)
  })
}

test('Get updates on an adjusted branch keeps own saves and brings ordinary changes from both server branches', { skip: noAnnex }, async () => {
  const r = await withServer({ annex: true })
  adjust(r)
  await r.commit('mine.txt', 'mine\n')
  r.colleague('push', '-q', 'origin', 'main:synced/main')
  r.colleague('checkout', '-q', '-b', 'synced/main')
  await r.send('synced/main', 'synced.txt')
  await r.send('main', 'theirs.txt')
  await allowed(r, 'update')
  for (const name of ['mine.txt', 'theirs.txt', 'synced.txt']) {
    assert.equal(r.git('show', `main:${name}`).trim().length > 0, true, name)
    await access(join(r.dir, name))
  }
  assert.equal(r.git('branch', '--show-current'), 'adjusted/main(unlocked)')
})

// Windows and macOS keep "Main" and "main" in one file, so git-annex would copy this into the raw data.
test('an adjusted form of the raw data spelled in another case, with analysis commits, is not switched to', async () => {
  const r = await withAnalysis()
  r.git('branch', 'adjusted/Main(unlocked)', 'analysis/a')
  r.git('checkout', '-q', 'analysis/a')
  await refused(r, 'switchBranch', { branchName: 'adjusted/Main(unlocked)' })
})

// git-annex copies commits of an adjusted branch into the branch underneath.
for (const adjusted of ['adjusted/main(unlocked)', 'adjusted/Main(unlocked)']) {
  test(`no Save or Run while ${adjusted} already holds analysis work the raw data does not`, async () => {
    const r = await withAnalysis()
    r.git('branch', adjusted, 'analysis/a')
    r.git('checkout', '-q', adjusted)
    await writeFile(join(r.dir, 'more.txt'), 'more\n')
    await refused(r, 'save', { message: 'x' })
    await refused(r, 'run', { message: 'x', command: 'echo x' })
  })
}

test('Save and Run are not held up on an adjusted branch that adds no analysis work', async () => {
  const r = await withAnalysis()
  r.git('checkout', '-q', '-b', 'adjusted/main(unlocked)')
  await r.commit('adjusted.txt', 'adjusted\n')
  for (const commandName of ['save', 'run']) {
    assert.equal(await analysisRefusal(runner, commandName, { projectPath: r.dir, message: 'x', command: 'echo x' }), null)
  }
})

// "This holds analysis results" must not be said when git simply could not look.
test('on an adjusted branch, a history that cannot be read is reported as such', async () => {
  const r = await makeRepo()
  r.git('checkout', '-q', '-b', 'adjusted/main(unlocked)')
  const failing = { run: (command, args, options) => args.includes('log') ? { failed: true, exitCode: 124, stdout: '', stderr: '' } : runner.run(command, args, options) }
  const refusal = await analysisRefusal(failing, 'save', { projectPath: r.dir })
  assert.equal(refusal?.code, 'ANALYSIS_UNKNOWN')
})
