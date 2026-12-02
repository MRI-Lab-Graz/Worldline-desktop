// Real git and the real runner: marking and starting analyses never touches the open folder.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { access, mkdir, mkdtemp, readFile, readdir, utimes, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LABEL_FILE, analysisInfo, hasAnalysisHistory, setAnalysisMark, startAnalysis } from '../src/datalad/analysis.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

// Only this identity: nothing from the machine running the tests.
const gitConfig = join(mkdtempSync(join(tmpdir(), 'dlad-mark-cfg-')), 'gitconfig')
writeFileSync(gitConfig, '[user]\n\tname = Ana\n\temail = ana@example.org\n')
process.env.GIT_CONFIG_GLOBAL = gitConfig
process.env.GIT_CONFIG_NOSYSTEM = '1'
for (const key of ['GIT_AUTHOR_NAME', 'GIT_AUTHOR_EMAIL', 'GIT_COMMITTER_NAME', 'GIT_COMMITTER_EMAIL', 'EMAIL']) delete process.env[key]

const runner = new ProcessRunner()
const sh = (cwd, command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' }).trim()

async function makeRepo({ rawConfig = 'main' } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-mark-'))
  const git = (...args) => sh(dir, 'git', ...args)
  git('init', '-q', '-b', 'main')
  git('config', 'core.autocrlf', 'false')
  if (rawConfig) git('config', 'worldline.rawbranch', rawConfig)
  const commit = async (name, text) => {
    await writeFile(join(dir, name), text)
    git('add', '--', name)
    git('commit', '-qm', name)
  }
  await commit('raw.txt', 'raw\n')
  return {
    dir,
    git,
    commit,
    start: (name) => startAnalysis(runner, dir, { name }),
    mark: (branch, on = true) => setAnalysisMark(runner, dir, { branch, on }),
    info: () => analysisInfo(runner, dir),
    config: () => { try { return git('config', '--local', '--get', 'worldline.rawbranch') } catch { return null } },
    refs: () => git('for-each-ref', '--format=%(refname) %(objectname)')
  }
}

// Every byte of the open folder, its index and where HEAD points.
async function folder(dir) {
  const files = {}
  for (const entry of await readdir(dir, { recursive: true, withFileTypes: true })) {
    const path = join(entry.parentPath, entry.name)
    if (entry.isFile() && !/[\\/]\.git[\\/]/.test(path)) files[path] = await readFile(path, 'latin1')
  }
  for (const name of ['HEAD', 'index']) files[name] = await readFile(join(dir, '.git', name), 'latin1')
  return files
}

const labelOf = (r, branch) => JSON.parse(r.git('cat-file', 'blob', `${branch}:${LABEL_FILE}`))
const plain = (result) => {
  assert.equal(result.ok, false, 'it went ahead')
  assert.ok(result.reason, 'no reason given')
  assert.doesNotMatch(result.reason, /fatal:|refs\//)
  return result.reason
}

test('a new analysis starts at the raw data and leaves the open folder as it is', async () => {
  const r = await makeRepo()
  r.git('checkout', '-q', '-b', 'feature')
  await r.commit('feature.txt', 'feature\n')
  // Unsaved work and leftovers do not stand in the way.
  await writeFile(join(r.dir, 'feature.txt'), 'changed\n')
  await writeFile(join(r.dir, 'staged.txt'), 'staged\n')
  r.git('add', '--', 'staged.txt')
  await mkdir(join(r.dir, 'results'))
  await writeFile(join(r.dir, 'results', 'a.txt'), 'a\n')

  const before = await folder(r.dir)
  const main = r.git('rev-parse', 'main')
  assert.deepEqual(await r.start('analysis/a'), { ok: true, branch: 'analysis/a' })
  assert.deepEqual(await folder(r.dir), before)

  assert.equal(r.git('rev-parse', 'main'), main)
  assert.equal(r.git('rev-parse', 'analysis/a^'), main)
  assert.equal(r.git('diff', '--name-status', 'main', 'analysis/a'), `A\t${LABEL_FILE}`)
  assert.deepEqual(labelOf(r, 'analysis/a'), { analysis: 'analysis/a', rawBranch: 'main', note: 'Analysis results. Never merge this into main.' })
  assert.equal(r.git('log', '-1', '--format=%an <%ae>', 'analysis/a'), 'Ana <ana@example.org>')
  assert.deepEqual((await r.info()).analyses, ['analysis/a'])
})

test('a branch is marked and unmarked without switching to it', async () => {
  const r = await makeRepo()
  r.git('checkout', '-q', '-b', 'side')
  await r.commit('side.txt', 'side\n')
  r.git('checkout', '-q', 'main')
  await writeFile(join(r.dir, 'raw.txt'), 'unsaved\n') // does not matter: another branch is marked

  const before = await folder(r.dir)
  assert.deepEqual(await r.mark('side'), { ok: true })
  assert.deepEqual(await folder(r.dir), before)
  assert.deepEqual((await r.info()).analyses, ['side'])
  assert.equal(r.git('cat-file', 'blob', 'side:side.txt'), 'side')

  const marked = r.git('rev-parse', 'side')
  assert.deepEqual(await r.mark('side'), { ok: true })
  assert.equal(r.git('rev-parse', 'side'), marked, 'marking twice saved twice')

  assert.deepEqual(await r.mark('side', false), { ok: true })
  assert.deepEqual(await folder(r.dir), before)
  assert.deepEqual((await r.info()).analyses, [])
  assert.equal(r.git('ls-tree', '--name-only', 'side', '--', LABEL_FILE), '')
  assert.equal(await hasAnalysisHistory(runner, r.dir, 'refs/heads/side', 'main'), true)

  const unmarked = r.git('rev-parse', 'side')
  assert.deepEqual(await r.mark('side', false), { ok: true })
  assert.equal(r.git('rev-parse', 'side'), unmarked)
})

test('the raw data branch is never marked, however it is written', async () => {
  const r = await makeRepo()
  r.git('checkout', '-q', '-b', 'side')
  const refs = r.refs()
  for (const [branch, on] of [['main', true], ['Main', true], ['main', false]]) {
    assert.match(plain(await r.mark(branch, on)), /raw data/)
  }
  assert.equal(r.refs(), refs)
})

test('the checked-out branch is not marked, and leftover folders are named and kept', async () => {
  const r = await makeRepo()
  r.git('checkout', '-q', '-b', 'side')
  await writeFile(join(r.dir, 'raw.txt'), 'unsaved\n')
  for (const name of ['results', 'Über Ergebnisse']) {
    await mkdir(join(r.dir, name))
    await writeFile(join(r.dir, name, 'a.txt'), 'a\n')
  }
  const before = await folder(r.dir)
  const refs = r.refs()
  for (const [branch, on] of [['side', true], ['Side', true], ['side', false]]) {
    const reason = plain(await r.mark(branch, on))
    assert.match(reason, /^Switch back to the raw data first\./)
    assert.match(reason, /results/)
    assert.match(reason, /Über Ergebnisse/)
  }
  assert.deepEqual(await folder(r.dir), before)
  assert.equal(r.refs(), refs)
})

test('without leftovers the reason is just to switch back', async () => {
  const r = await makeRepo()
  r.git('checkout', '-q', '-b', 'side')
  assert.equal(plain(await r.mark('side')), 'Switch back to the raw data first.')
})

// Windows: git-annex keeps the folder on "adjusted/<branch>(unlocked)".
test('an adjusted checkout counts as the branch underneath', async () => {
  const r = await makeRepo()
  r.git('branch', 'side')
  r.git('checkout', '-q', '-b', 'adjusted/side(unlocked)')
  const refs = r.refs()
  assert.match(plain(await r.mark('side')), /^Switch back to the raw data first\./)
  assert.equal(r.refs(), refs)
})

test('a branch open in another folder of this project is not marked', async () => {
  const r = await makeRepo()
  r.git('worktree', 'add', '-q', '-b', 'side', join(await mkdtemp(join(tmpdir(), 'dlad-mark-wt-')), 'wt'))
  const refs = r.refs()
  plain(await r.mark('side'))
  assert.equal(r.refs(), refs)
})

test('a name that is already taken is refused, also by another case and on a server', async () => {
  const r = await makeRepo()
  r.git('branch', 'analysis/a')
  r.git('update-ref', 'refs/remotes/origin/analysis/far', 'main')
  r.git('update-ref', 'refs/remotes/backup/other', 'main')
  r.git('branch', 'solo')
  const refs = r.refs()
  for (const name of ['analysis/a', 'Analysis/A', 'analysis/far', 'ANALYSIS/FAR', 'other', 'main', 'Main']) {
    assert.match(plain(await r.start(name)), /already/, name)
  }
  // A folder-like clash, and a prefix in another case: Windows would file both under the first spelling.
  for (const name of ['analysis', 'solo/x', 'Analysis/b']) plain(await r.start(name))
  assert.equal(r.refs(), refs)
  assert.equal((await r.start('analysis/b')).ok, true)
})

test('names git would refuse are refused with a reason', async () => {
  const r = await makeRepo()
  const refs = r.refs()
  for (const name of ['-x', 'a b', 'a..b', 'git-annex', 'HEAD', '', undefined]) {
    plain(await r.start(name))
    plain(await r.mark(name))
  }
  plain(await r.start(`a/${'long/'.repeat(900)}x`)) // the label would be too big to count
  plain(await r.mark('nowhere'))
  assert.equal(r.refs(), refs)
})

test('non-ASCII names work, also for a project opened below the top folder', async () => {
  const r = await makeRepo()
  assert.deepEqual(await r.start('analysis/Über-Studie'), { ok: true, branch: 'analysis/Über-Studie' })
  r.git('branch', 'Prüfung')
  await mkdir(join(r.dir, 'Unter Ordner'))
  const below = join(r.dir, 'Unter Ordner')
  assert.deepEqual(await setAnalysisMark(runner, below, { branch: 'Prüfung', on: true }), { ok: true })
  assert.deepEqual((await r.info()).analyses, ['Prüfung', 'analysis/Über-Studie'])
  assert.equal(labelOf(r, 'Prüfung').analysis, 'Prüfung')
  assert.deepEqual(await setAnalysisMark(runner, below, { branch: 'Prüfung', on: false }), { ok: true })
  assert.deepEqual((await r.info()).analyses, ['analysis/Über-Studie'])
})

test('without a server or a setting the open branch becomes the raw data, and that is noted', async () => {
  const r = await makeRepo({ rawConfig: null })
  assert.equal((await r.start('analysis/a')).ok, true)
  assert.equal(r.config(), 'main')
  assert.equal((await r.info()).kind, 'raw')

  const marked = await makeRepo({ rawConfig: null })
  marked.git('branch', 'side')
  assert.deepEqual(await marked.mark('side'), { ok: true })
  assert.equal(marked.config(), 'main')
})

test('a server default is the raw data and nothing is noted', async () => {
  const r = await makeRepo({ rawConfig: null })
  r.git('update-ref', 'refs/remotes/origin/main', 'main')
  r.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/main')
  r.git('checkout', '-q', '-b', 'side')
  await r.commit('side.txt', 'side\n')
  assert.equal((await r.start('analysis/a')).ok, true)
  assert.equal(r.git('rev-parse', 'analysis/a^'), r.git('rev-parse', 'main'))
  assert.equal(r.config(), null)
})

test('an analysis, or analysis history, never becomes the raw data', async () => {
  const setup = {
    'on an analysis': async (r) => {
      r.git('checkout', '-q', '-b', 'old')
      await r.commit(LABEL_FILE, JSON.stringify({ analysis: 'old', rawBranch: 'main' }))
    },
    'on a branch made from one': async (r) => {
      r.git('checkout', '-q', '-b', 'old')
      await r.commit(LABEL_FILE, JSON.stringify({ analysis: 'old', rawBranch: 'main' }))
      r.git('checkout', '-q', '-b', 'child')
    },
    'on a branch the server marks': async (r) => {
      r.git('checkout', '-q', '-b', 'old')
      await r.commit(LABEL_FILE, JSON.stringify({ analysis: 'old', rawBranch: 'main' }))
      r.git('update-ref', 'refs/remotes/origin/old', 'old')
      r.git('reset', '-q', '--hard', 'main')
    },
    'on no branch': async (r) => r.git('checkout', '-q', '--detach')
  }
  for (const [what, prepare] of Object.entries(setup)) {
    const r = await makeRepo({ rawConfig: null })
    await prepare(r)
    r.git('branch', 'side', 'main')
    const refs = r.refs()
    plain(await r.start('analysis/new'))
    plain(await r.mark('side'))
    assert.equal(r.refs(), refs, what)
    assert.equal(r.config(), null, what)
  }
})

test('an unusable or missing raw data branch refuses', async () => {
  for (const rawConfig of ['-x', 'gone']) {
    const r = await makeRepo({ rawConfig })
    r.git('branch', 'side')
    const refs = r.refs()
    plain(await r.start('analysis/a'))
    plain(await r.mark('side'))
    assert.equal(r.refs(), refs)
  }
})

test('without a name and email nothing is created, and the reason says so', async () => {
  const r = await makeRepo({ rawConfig: null })
  r.git('branch', 'side')
  r.git('config', 'user.useConfigOnly', 'true')
  const refs = r.refs()
  process.env.GIT_CONFIG_GLOBAL = join(r.dir, '.git', 'no-such-config')
  try {
    assert.match(plain(await r.start('analysis/a')), /name and email/)
    assert.match(plain(await r.mark('side')), /name and email/)
  } finally {
    process.env.GIT_CONFIG_GLOBAL = gitConfig
  }
  assert.equal(r.refs(), refs)
  assert.equal(r.config(), null)
})

// A downloaded project: `name` exists only on the server.
async function downloaded() {
  const server = await makeRepo()
  server.git('checkout', '-q', '-b', 'far')
  await server.commit('far.txt', 'far\n')
  server.git('checkout', '-q', 'main')
  const dir = join(await mkdtemp(join(tmpdir(), 'dlad-mark-clone-')), 'copy')
  sh(tmpdir(), 'git', 'clone', '-q', server.dir, dir)
  const git = (...args) => sh(dir, 'git', ...args)
  return { dir, git, mark: (branch, on = true) => setAnalysisMark(runner, dir, { branch, on }), info: () => analysisInfo(runner, dir) }
}

test('a branch that is only on the server gets its local branch first', async () => {
  const r = await downloaded()
  assert.deepEqual(await r.mark('far'), { ok: true })
  assert.equal(r.git('rev-parse', 'far^'), r.git('rev-parse', 'origin/far'))
  assert.equal(r.git('rev-parse', '--abbrev-ref', 'far@{upstream}'), 'origin/far')
  assert.equal(r.git('branch', '--show-current'), 'main')
  assert.deepEqual((await r.info()).analyses, ['far'])
})

test('a mark only the server version has can be switched off', async () => {
  const r = await downloaded()
  await r.mark('far')
  r.git('update-ref', 'refs/remotes/origin/far', 'far') // as if sent
  r.git('branch', '-qf', 'far', 'far^') // this computer is behind
  assert.deepEqual((await r.info()).analyses, ['far'])
  assert.deepEqual(await r.mark('far', false), { ok: true })
  assert.deepEqual((await r.info()).analyses, [])
  assert.equal(r.git('rev-parse', 'far^'), r.git('rev-parse', 'origin/far'))
})

test('a mark the server has beside newer saves here is not reported as switched off', async () => {
  const r = await downloaded()
  await r.mark('far')
  r.git('update-ref', 'refs/remotes/origin/far', 'far')
  const mine = r.git('commit-tree', '-m', 'mine', '-p', 'far^', 'far^^{tree}')
  r.git('update-ref', 'refs/heads/far', mine)
  assert.match(plain(await r.mark('far', false)), /server/)
  assert.equal(r.git('rev-parse', 'far'), mine)
})

test('a branch that changed in the meantime is not overwritten', async () => {
  const r = await makeRepo()
  r.git('branch', 'side')
  let moved
  const racing = {
    run: (command, args, options) => {
      if (args.includes('update-ref')) {
        moved = r.git('commit-tree', '-m', 'meanwhile', '-p', 'side', 'side^{tree}')
        r.git('update-ref', 'refs/heads/side', moved)
      }
      return runner.run(command, args, options)
    }
  }
  plain(await setAnalysisMark(racing, r.dir, { branch: 'side', on: true }))
  assert.equal(r.git('rev-parse', 'side'), moved)
})

// A rebase detaches HEAD and names no worktree for its branch, yet writes the branch when it is continued.
for (const backend of ['--merge', '--apply']) {
  for (const elsewhere of [false, true]) {
    test(`nothing is marked while a ${backend.slice(2)} rebase is unfinished${elsewhere ? ' in another folder' : ''}`, async () => {
      const r = await makeRepo()
      r.git('checkout', '-q', '-b', 'side')
      await r.commit('raw.txt', 'side\n')
      r.git('checkout', '-q', 'main')
      await r.commit('raw.txt', 'main\n')
      let dir = r.dir
      if (elsewhere) {
        dir = join(await mkdtemp(join(tmpdir(), 'dlad-mark-wt-')), 'wt')
        r.git('worktree', 'add', '-q', dir, 'side')
      } else {
        r.git('checkout', '-q', 'side')
      }
      assert.throws(() => sh(dir, 'git', 'rebase', backend, 'main'), /./, 'the rebase did not stop')
      const refs = r.refs()
      for (const on of [true, false]) {
        assert.match(plain(await r.mark('side', on)), /rebase/)
      }
      assert.equal(r.refs(), refs)
      sh(dir, 'git', 'rebase', '--abort')
      if (!elsewhere) r.git('checkout', '-q', 'main')
      else r.git('worktree', 'remove', dir)
      assert.deepEqual(await r.mark('side'), { ok: true })
    })
  }
}

// The runner, with the git calls `fails` picks out failing.
const failingWhen = (fails) => ({
  run: (command, args, options) => fails(args)
    ? Promise.resolve({ failed: true, exitCode: 128, stdout: '', stderr: 'fatal: boom' })
    : runner.run(command, args, options)
})
const movesBranch = (args) => args.includes('update-ref')
const writesNote = (args) => args.includes('worldline.rawbranch') && !args.includes('--get')

test('when the branch cannot be written, nothing at all is changed', async () => {
  const r = await makeRepo({ rawConfig: null })
  r.git('branch', 'side')
  const refs = r.refs()
  assert.match(plain(await setAnalysisMark(failingWhen(movesBranch), r.dir, { branch: 'side', on: true })), /Nothing was changed/)
  const reason = plain(await startAnalysis(failingWhen(movesBranch), r.dir, { name: 'analysis/a' }))
  assert.match(reason, /analysis could not be created.*Nothing was changed/)
  assert.equal(r.refs(), refs)
  assert.equal(r.config(), null)

  const copy = await downloaded()
  const before = copy.git('for-each-ref')
  plain(await setAnalysisMark(failingWhen(movesBranch), copy.dir, { branch: 'far', on: true }))
  assert.equal(copy.git('for-each-ref'), before)
})

test('when only the raw data branch cannot be noted, the reason does not claim that nothing changed', async () => {
  const r = await makeRepo({ rawConfig: null })
  r.git('branch', 'side')
  for (const result of [
    await setAnalysisMark(failingWhen(writesNote), r.dir, { branch: 'side', on: true }),
    await startAnalysis(failingWhen(writesNote), r.dir, { name: 'analysis/a' })
  ]) {
    const reason = plain(result)
    assert.match(reason, /was saved/)
    assert.doesNotMatch(reason, /Nothing was changed/)
  }
})

test('a branch already marked on the server still gets its local branch', async () => {
  const r = await downloaded()
  await r.mark('far')
  r.git('update-ref', 'refs/remotes/origin/far', 'far')
  r.git('branch', '-qD', 'far')
  assert.deepEqual(await r.mark('far'), { ok: true })
  assert.equal(r.git('rev-parse', 'far'), r.git('rev-parse', 'origin/far'))
  assert.equal(r.git('rev-parse', '--abbrev-ref', 'far@{upstream}'), 'origin/far')
})

test('every branch Worldline writes can be found again in the reflog', async () => {
  const r = await makeRepo()
  r.git('branch', 'side')
  await r.mark('side')
  await r.mark('side', false)
  await r.start('analysis/a')
  const log = (branch) => r.git('reflog', 'show', '--format=%gs', branch).split('\n')
  assert.deepEqual(log('side').slice(0, 2), ['Worldline: remove the analysis mark', 'Worldline: mark as analysis'])
  assert.equal(log('analysis/a')[0], 'Worldline: new analysis')
})

const noDatalad = ['git-annex', 'datalad'].some((tool) => {
  try { execFileSync(tool, [tool === 'datalad' ? '--version' : 'version'], { stdio: 'ignore' }); return false } catch { return true }
}) && 'git-annex and datalad are needed'

// A default DataLad dataset annexes every file: the label must stay a plain, readable git file.
for (const adjusted of [false, true]) {
  test(`in a default DataLad dataset${adjusted ? ' on an adjusted branch' : ''} the label is plain JSON and stays so`, { skip: noDatalad }, async () => {
    const dir = join(await mkdtemp(join(tmpdir(), 'dlad-mark-annex-')), 'Über ds')
    sh(tmpdir(), 'datalad', 'create', dir)
    const git = (...args) => sh(dir, 'git', ...args)
    writeFileSync(join(dir, 'data.txt'), 'data\n')
    sh(dir, 'datalad', 'save', '-m', 'data')
    // On Windows git-annex has already adjusted it.
    if (adjusted && !git('branch', '--show-current').startsWith('adjusted/')) git('annex', 'adjust', '--unlock')
    const open = git('branch', '--show-current')
    const raw = open.replace(/^adjusted\/(.+)\([^)]*\)$/, '$1')

    const before = await folder(dir)
    assert.deepEqual(await startAnalysis(runner, dir, { name: 'analysis/a' }), { ok: true, branch: 'analysis/a' })
    assert.deepEqual(await folder(dir), before)
    assert.equal(JSON.parse(git('cat-file', 'blob', `analysis/a:${LABEL_FILE}`)).rawBranch, raw)
    assert.deepEqual((await analysisInfo(runner, dir)).analyses, ['analysis/a'])

    // Opened, touched and saved: git-annex must not take the label over.
    git('checkout', '-q', 'analysis/a')
    const later = new Date(Date.now() + 5000)
    await access(join(dir, LABEL_FILE))
    await utimes(join(dir, LABEL_FILE), later, later)
    sh(dir, 'datalad', 'save', '-m', 'nothing')
    assert.equal(JSON.parse(git('cat-file', 'blob', `HEAD:${LABEL_FILE}`)).analysis, 'analysis/a')
    assert.equal(git('status', '--porcelain'), '')
    assert.equal((await analysisInfo(runner, dir)).kind, 'analysis')
  })
}

// macOS leaves "._name" files on drives that are not its own.
test('a stray file among the other folders of the project does not stand in the way of marking', async () => {
  const r = await makeRepo()
  r.git('branch', 'side')
  await mkdir(join(r.dir, '.git', 'worktrees'), { recursive: true })
  await writeFile(join(r.dir, '.git', 'worktrees', '._side'), 'stray')
  assert.deepEqual(await r.mark('side'), { ok: true })
})
