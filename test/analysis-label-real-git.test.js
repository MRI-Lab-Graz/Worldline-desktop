// Real git and the real runner: which branches are analyses is read from what git itself holds.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { LABEL_FILE, LABEL_MAX_BYTES, analysisInfo, assertAnalysisBranchName, findRawBranch, parseLabel } from '../src/datalad/analysis.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const runner = new ProcessRunner()
const label = (analysis, rawBranch = 'main') =>
  JSON.stringify({ analysis, rawBranch, note: `Analysis results. Never merge this into ${rawBranch}.` })

async function makeRepo({ rawConfig = 'main' } = {}) {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-analysis-'))
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' })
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
  // A branch with a label file; main stays checked out.
  const branch = async (name, text) => {
    git('checkout', '-q', '-b', name, 'main')
    await commit(LABEL_FILE, text)
    git('checkout', '-q', 'main')
  }
  return { dir, git, commit, branch, info: () => analysisInfo(runner, dir) }
}

test('the label file and its size limit', () => {
  assert.equal(LABEL_FILE, '.worldline-analysis.json')
  assert.equal(LABEL_MAX_BYTES, 4096)
})

test('branch names git would refuse, and git-annex own branches, are refused', () => {
  const bad = ['', '-x', '--upload-pack=x', 'a..b', 'a b', 'a~1', 'a^', 'a:b', 'a?', 'a*', 'a[', 'a\\b', 'a\nb', 'a\u0000', 'a\u007f',
    '/a', 'a/', 'a//b', '.a', 'a/.b', 'a.', 'a.lock', 'a.lock/b', 'a@{1}', '@{-1}', '@', 'HEAD', 'head', 'git-annex', 'Git-Annex',
    'adjusted/main(unlocked)', 'synced/main', undefined, null, 5, ['main']]
  for (const name of bad) {
    assert.throws(() => assertAnalysisBranchName(name), /Invalid branch name/, `accepted: ${JSON.stringify(name)}`)
  }
})

test('ordinary and non-ASCII branch names pass, as git itself agrees', () => {
  for (const name of ['main', 'analysis/freesurfer', 'analysis/Über-Studie', 'a.b_c-d', 'x@y', 'adjusted', 'synced']) {
    assertAnalysisBranchName(name)
    execFileSync('git', ['check-ref-format', '--branch', name], { stdio: 'pipe' })
  }
})

test('parseLabel gives the raw branch only for a label naming this branch', () => {
  assert.deepEqual(parseLabel(label('analysis/a'), 'analysis/a'), { rawBranch: 'main' })
  assert.equal(parseLabel(label('analysis/a'), 'analysis/b'), null)
  for (const text of ['', 'not json', 'null', '"x"', '[]', `[${label('analysis/a')}]`,
    '{"analysis":"analysis/a"}', '{"analysis":"analysis/a","rawBranch":1}', '{"analysis":"analysis/a","rawBranch":["main"]}',
    label('analysis/a', '-x'), label('analysis/a', 'git-annex'), label('analysis/a', 'analysis/a'),
    label('analysis/a') + ' '.repeat(LABEL_MAX_BYTES), `{"analysis":"analysis/a","rawBranch":"main","note":"${'ü'.repeat(2100)}"}`]) {
    assert.equal(parseLabel(text, 'analysis/a'), null, `counted: ${text.slice(0, 80)}`)
  }
  assert.equal(parseLabel(label('git-annex'), 'git-annex'), null)
})

test('the raw branch is the server default, else the local setting, else unknown', async () => {
  const none = await makeRepo({ rawConfig: null })
  assert.equal(await findRawBranch(runner, none.dir), null)

  const local = await makeRepo()
  assert.equal(await findRawBranch(runner, local.dir), 'main')

  local.git('update-ref', 'refs/remotes/origin/trunk', 'HEAD')
  local.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/trunk')
  assert.equal(await findRawBranch(runner, local.dir), 'trunk')
})

// A copy made from a Windows folder gets the adjusted branch as its server default.
test('an adjusted server default means the branch underneath', async () => {
  const r = await makeRepo({ rawConfig: null })
  r.git('update-ref', 'refs/remotes/origin/adjusted/main(unlocked)', 'HEAD')
  r.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/adjusted/main(unlocked)')
  assert.equal(await findRawBranch(runner, r.dir), 'main')
})

test('an unusable raw branch setting counts as unknown, without falling back', async () => {
  const bad = await makeRepo({ rawConfig: '-x' })
  assert.equal(await findRawBranch(runner, bad.dir), null)

  const annex = await makeRepo()
  annex.git('update-ref', 'refs/remotes/origin/git-annex', 'HEAD')
  annex.git('symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/git-annex')
  assert.equal(await findRawBranch(runner, annex.dir), null)
})

test('a project without an analysis is just raw data, on any branch or none', async () => {
  const r = await makeRepo({ rawConfig: null })
  r.git('branch', 'feature')
  assert.deepEqual(await r.info(), {
    rawBranch: null, current: 'main', kind: 'raw', analyses: [], closed: false,
    branches: [{ name: 'feature', kind: 'other' }, { name: 'main', kind: 'other' }]
  })
  r.git('checkout', '-q', '--detach')
  const detached = await r.info()
  assert.equal(detached.kind, 'raw')
  assert.deepEqual(detached.analyses, [])
})

test('a branch with a valid label is an analysis', async () => {
  const r = await makeRepo()
  await r.branch('analysis/a', label('analysis/a'))
  r.git('branch', 'feature')
  r.git('branch', 'git-annex')
  r.git('branch', 'synced/main')
  assert.deepEqual(await r.info(), {
    rawBranch: 'main', current: 'main', kind: 'raw', analyses: ['analysis/a'], closed: false,
    branches: [{ name: 'analysis/a', kind: 'analysis' }, { name: 'feature', kind: 'other' }, { name: 'main', kind: 'raw' }]
  })
  r.git('checkout', '-q', 'analysis/a')
  assert.equal((await r.info()).kind, 'analysis')
  r.git('checkout', '-q', 'feature')
  assert.equal((await r.info()).kind, 'other')
})

test('labels that are copied, oversize, malformed or name another raw branch count for nothing', async () => {
  const r = await makeRepo()
  await r.branch('copied', label('analysis/a'))
  await r.branch('big', label('big') + ' '.repeat(LABEL_MAX_BYTES))
  await r.branch('huge', 'x'.repeat(200_000))
  await r.branch('text', 'not json')
  await r.branch('array', '[]')
  await r.branch('number', '{"analysis":"number","rawBranch":1}')
  await r.branch('elsewhere', label('elsewhere', 'other'))
  const info = await r.info()
  assert.deepEqual(info.analyses, [])
  assert.equal(info.kind, 'raw')
  assert.equal(info.reason, undefined)
})

test('a labelled branch that is only on the server is listed', async () => {
  const r = await makeRepo()
  await r.branch('analysis/far', label('analysis/far'))
  r.git('update-ref', 'refs/remotes/origin/analysis/far', 'analysis/far')
  r.git('branch', '-qD', 'analysis/far')
  assert.deepEqual((await r.info()).analyses, ['analysis/far'])
})

test('a mark from the server counts until it is removed on top of the server version', async () => {
  const r = await makeRepo()
  await r.branch('a', label('a'))
  r.git('update-ref', 'refs/remotes/origin/a', 'a')

  // Local branch behind the server's mark: still an analysis.
  r.git('branch', '-qf', 'a', 'main')
  assert.deepEqual((await r.info()).analyses, ['a'])

  // The mark removed locally, on top of what the server has, and not sent yet: off.
  r.git('branch', '-qf', 'a', 'refs/remotes/origin/a')
  r.git('checkout', '-q', 'a')
  r.git('rm', '-q', '--', LABEL_FILE)
  r.git('commit', '-qm', 'unmark')
  assert.deepEqual((await r.info()).analyses, [])
})

test('an adjusted branch reports the branch underneath', async () => {
  const r = await makeRepo()
  await r.branch('analysis/a', label('analysis/a'))
  r.git('checkout', '-q', '-b', 'adjusted/main(unlocked)')
  const info = await r.info()
  assert.equal(info.current, 'main')
  assert.equal(info.kind, 'raw')
})

test('a detached checkout with an analysis present is unknown, with a reason', async () => {
  const r = await makeRepo()
  await r.branch('analysis/a', label('analysis/a'))
  r.git('checkout', '-q', '--detach')
  const info = await r.info()
  assert.equal(info.kind, 'unknown')
  assert.equal(info.current, null)
  assert.ok(info.reason)
  assert.deepEqual(info.analyses, ['analysis/a'])
})

test('a labelled branch with no known raw branch is unknown, with a reason', async () => {
  const r = await makeRepo({ rawConfig: null })
  await r.branch('analysis/a', label('analysis/a'))
  const info = await r.info()
  assert.equal(info.kind, 'unknown')
  assert.equal(info.rawBranch, null)
  assert.ok(info.reason)
  assert.deepEqual(info.analyses, ['analysis/a'])
})

test('a folder git cannot read is unknown, never plain raw data', async () => {
  const info = await analysisInfo(runner, await mkdtemp(join(tmpdir(), 'dlad-plain-')))
  assert.equal(info.kind, 'unknown')
  assert.ok(info.reason)
})

test('a label git cannot read is unknown, never ignored', async () => {
  const r = await makeRepo()
  await r.branch('analysis/a', label('analysis/a'))
  const failing = { run: (command, args, options) => args.includes('cat-file') ? Promise.resolve({ failed: true, exitCode: 128, stdout: '', stderr: 'boom' }) : runner.run(command, args, options) }
  const info = await analysisInfo(failing, r.dir)
  assert.equal(info.kind, 'unknown')
  assert.ok(info.reason)
})

// A single-branch or shallow download: the raw data branch is named but not here.
test('a raw branch that is not here is unknown, with a reason', async () => {
  const r = await makeRepo()
  await r.branch('analysis/a', label('analysis/a'))
  r.git('checkout', '-q', 'analysis/a')
  r.git('branch', '-qD', 'main')
  const info = await r.info()
  assert.equal(info.kind, 'unknown')
  assert.ok(info.reason)
})

// git-annex can store the label as a big file: the tree then holds a symlink, or a pointer where there are none
// (Windows). The label is there but cannot be read, so the answer is "cannot tell", never "not an analysis".
// The entry is written straight into the index, which needs no symlink support from the file system.
async function annexedLabelRepo(mode, content) {
  const r = await makeRepo()
  r.git('checkout', '-q', '-b', 'analysis/a')
  await writeFile(join(r.dir, 'blob'), content)
  const hash = r.git('hash-object', '-w', '--', 'blob').trim()
  r.git('update-index', '--add', '--cacheinfo', `${mode},${hash},${LABEL_FILE}`)
  r.git('commit', '-qm', 'label')
  r.git('checkout', '-qf', 'main')
  return r
}

for (const [what, mode, content] of [
  ['a symlink', '120000', '.git/annex/objects/xx/yy/SHA256E-s10--ab.json/SHA256E-s10--ab.json'],
  ['an annex pointer', '100644', '/annex/objects/SHA256E-s10--ab.json\n']
]) {
  test(`a label stored as ${what} is unknown, never ignored`, async () => {
    const info = await (await annexedLabelRepo(mode, content)).info()
    assert.equal(info.kind, 'unknown')
    assert.ok(info.reason)
  })
}

const noDatalad = ['git-annex', 'datalad'].some((tool) => {
  try { execFileSync(tool, [tool === 'datalad' ? '--version' : 'version'], { stdio: 'ignore' }); return false } catch { return true }
}) && 'git-annex and datalad are needed'

test('a label saved by DataLad with default settings is unknown, never ignored', { skip: noDatalad }, async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'dlad-analysis-annex-')), 'ds')
  const env = { ...process.env, GIT_AUTHOR_NAME: 'Ana', GIT_AUTHOR_EMAIL: 'ana@example.org', GIT_COMMITTER_NAME: 'Ana', GIT_COMMITTER_EMAIL: 'ana@example.org' }
  const sh = (cwd, command, ...args) => execFileSync(command, args, { cwd, env, encoding: 'utf8', stdio: 'pipe' }).trim()
  sh(tmpdir(), 'datalad', 'create', dir)
  // On Windows the checkout is git-annex's adjusted branch; the project's branch is the one underneath.
  const raw = sh(dir, 'git', 'branch', '--show-current').replace(/^adjusted\/(.+)\([^)]*\)$/, '$1')
  sh(dir, 'git', 'config', 'worldline.rawbranch', raw)
  sh(dir, 'git', 'checkout', '-q', '-b', 'analysis/a')
  await writeFile(join(dir, LABEL_FILE), label('analysis/a', raw))
  sh(dir, 'datalad', 'save', '-m', 'label')
  const info = await analysisInfo(runner, dir)
  assert.equal(info.kind, 'unknown', JSON.stringify(info))
  assert.ok(info.reason)
})

// Windows starts processes slowly: the number of git calls must not grow with the number of branches.
test('many branches cost no more git calls than a few', async () => {
  const r = await makeRepo()
  await r.branch('analysis/a', label('analysis/a'))
  await r.branch('analysis/Über', label('analysis/Über'))
  for (let i = 0; i < 30; i += 1) r.git('branch', `feature-${i}`)
  let calls = 0
  const counting = { run: (command, args, options) => { calls += 1; return runner.run(command, args, options) } }
  const info = await analysisInfo(counting, r.dir)
  assert.deepEqual(info.analyses, ['analysis/a', 'analysis/Über'])
  assert.ok(calls <= 8, `${calls} git calls`)
})

// A label is read by its size in bytes: text beyond ASCII must not shift what follows it.
test('labels with non-ASCII text are all read', async () => {
  const r = await makeRepo()
  for (const name of ['ü-1', 'ü-2', 'ü-3']) {
    await r.branch(name, JSON.stringify({ analysis: name, rawBranch: 'main', note: `Nie in „main“ übernehmen – ${name} 🙂` }))
  }
  assert.deepEqual((await r.info()).analyses, ['ü-1', 'ü-2', 'ü-3'])
})

// folder-trust.js uses analysis.js, so analysis.js must not lead back to it.
test('the analysis module has no import path back to the trust check or the adapter', async () => {
  const seen = new Set()
  const walk = async (url) => {
    if (seen.has(url.href)) return
    seen.add(url.href)
    for (const [, target] of (await readFile(url, 'utf8')).matchAll(/^(?:import|export)\s[^'"]*?\bfrom\s+['"](\.[^'"]+)['"]/gm)) {
      await walk(new URL(target, url))
    }
  }
  await walk(new URL('../src/datalad/analysis.js', import.meta.url))
  assert.deepEqual([...seen].filter((href) => /\/(folder-trust|adapter)\.js$/.test(href)), [])
})
