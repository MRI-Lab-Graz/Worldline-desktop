// Real git and the real runner: the closed state is what the last saved project.json says.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closedRefusal, isLockedPath, rawDataClosed } from '../src/datalad/closed-raw.js'
import { analysisInfo, analysisRefusal } from '../src/datalad/analysis.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'
import { createAnalysisActions } from '../src/gui/analysis-actions.js'

const runner = new ProcessRunner()

async function makeRepo(projectJson) {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-closed-'))
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim()
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'ana@example.org')
  git('config', 'user.name', 'Ana')
  git('config', 'commit.gpgsign', 'false')
  git('config', 'core.autocrlf', 'false')
  if (projectJson !== undefined) {
    await writeFile(join(dir, 'project.json'), projectJson)
    git('add', '--', 'project.json')
    git('commit', '-qm', 'project')
  }
  return { dir, git }
}
const status = (value) => JSON.stringify({ RawData: { Status: value } })

const cases = [
  ['closed', status('closed'), true],
  ['open', status('open'), false],
  ['Closed', status('Closed'), false],
  ['no key', '{}', false],
  ['array', '[]', false],
  ['invalid JSON', '{"RawData":', false],
  ['no project.json', undefined, false],
  ['5 MiB file', JSON.stringify({ pad: 'x'.repeat(5 * 1024 * 1024), RawData: { Status: 'closed' } }), false],
]
for (const [name, json, expected] of cases) {
  test(`rawDataClosed is ${expected} for: ${name}`, async () => {
    const { dir } = await makeRepo(json)
    assert.equal(await rawDataClosed(runner, dir), expected)
  })
}

test('rawDataClosed is false in a repository with no commit', async () => {
  const { dir } = await makeRepo()
  assert.equal(await rawDataClosed(runner, dir), false)
})

test('rawDataClosed ignores a working tree that only says closed', async () => {
  const { dir } = await makeRepo(status('open'))
  await writeFile(join(dir, 'project.json'), status('closed'))
  assert.equal(await rawDataClosed(runner, dir), false)
})

test('rawDataClosed is true when HEAD says closed and the working tree says open', async () => {
  const { dir } = await makeRepo(status('closed'))
  await writeFile(join(dir, 'project.json'), status('open'))
  assert.equal(await rawDataClosed(runner, dir), true)
})

test('isLockedPath', () => {
  for (const p of ['rawdata/sub-x', 'rawdata/sub-x/y/z', 'sourcedata/sub-x/a', 'Rawdata/SUB-01/a.tsv', 'rawdata/sub-é 1/a.tsv']) {
    assert.equal(isLockedPath(p), true, p)
  }
  for (const p of ['rawdata/participants.tsv', 'rawdata/dataset_description.json', 'sub-01/x', 'derivatives/sub-01/x', 'rawdata', 'sourcedata/readme']) {
    assert.equal(isLockedPath(p), false, p)
  }
})

// A closed PRISM project: rawdata and every subject in it are nested datasets of their own.
async function makeProject({ projectJson = status('closed'), rawdata = 'rawdata', subject = 'sub-01' } = {}) {
  const top = await makeRepo(projectJson)
  const nest = async (dir, files) => {
    await mkdir(dir, { recursive: true })
    const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim()
    git('init', '-q', '-b', 'main')
    git('config', 'user.email', 'ana@example.org')
    git('config', 'user.name', 'Ana')
    git('config', 'commit.gpgsign', 'false')
    for (const [name, text] of Object.entries(files)) {
      await writeFile(join(dir, name), text)
    }
    git('add', '-A')
    git('commit', '-qm', 'files')
    return git
  }
  const raw = join(top.dir, rawdata)
  await nest(join(raw, subject), { 'a.tsv': 'a\n' })
  await nest(raw, { 'participants.tsv': 'id\n' }) // takes the subject in as a nested dataset
  await mkdir(join(top.dir, 'sourcedata', 'sub-01'), { recursive: true })
  await writeFile(join(top.dir, 'sourcedata', 'sub-01', 'x'), 'x\n')
  await writeFile(join(top.dir, 'CITATION.cff'), 'cff\n')
  top.git('add', '-A')
  top.git('commit', '-qm', 'project')
  return { ...top, raw, sub: join(raw, subject) }
}
const ask = (dir, commandName = 'save', request = {}) => closedRefusal(runner, commandName, { projectPath: dir, message: 'x', ...request })
const isClosed = (refusal, name) => {
  assert.equal(refusal?.code, 'RAW_IS_CLOSED', JSON.stringify(refusal))
  assert.match(refusal.message, /^The raw data is closed\. Reopen it in PRISM Studio to change subject data\./)
  if (name) {
    assert.ok(refusal.message.includes(name), refusal.message)
  }
}

test('closedRefusal: a changed subject file deep in nested datasets is refused and named', async () => {
  const p = await makeProject()
  await writeFile(join(p.sub, 'a.tsv'), 'changed\n')
  isClosed(await ask(p.dir), 'rawdata/sub-01/a.tsv')
})

test('closedRefusal: a new subject is refused', async () => {
  const p = await makeProject()
  await mkdir(join(p.raw, 'sub-99'))
  await writeFile(join(p.raw, 'sub-99', 'a.tsv'), 'new\n')
  isClosed(await ask(p.dir), 'rawdata/sub-99/a.tsv')
})

test('closedRefusal: a changed sourcedata subject file is refused', async () => {
  const p = await makeProject()
  await writeFile(join(p.dir, 'sourcedata', 'sub-01', 'x'), 'changed\n')
  isClosed(await ask(p.dir), 'sourcedata/sub-01/x')
})

test('closedRefusal: metadata stays editable', async () => {
  const p = await makeProject()
  await writeFile(join(p.raw, 'participants.tsv'), 'id\nsub-01\n')
  await writeFile(join(p.dir, 'CITATION.cff'), 'changed\n')
  await writeFile(join(p.dir, 'project.json'), status('open'))
  assert.equal(await ask(p.dir), null)
  assert.equal(await ask(p.dir, 'save', { paths: ['project.json', 'rawdata\\participants.tsv'] }), null)
})

test('closedRefusal: a command run inside a subject folder is refused', async () => {
  const p = await makeProject()
  isClosed(await ask(p.sub))
  isClosed(await ask(join(p.raw), 'addIgnorePatterns', { paths: ['sub-01/.gitignore'] }))
})

test('closedRefusal: named paths are judged, Windows separators too', async () => {
  const p = await makeProject()
  isClosed(await ask(p.dir, 'createSubdataset', { relativePath: 'rawdata\\sub-02' }), 'rawdata/sub-02')
  isClosed(await ask(p.raw, 'nestSubdatasets', { relativePaths: ['sub-03'] }), 'rawdata/sub-03')
  isClosed(await ask(p.dir, 'unlock', { paths: ['rawdata/sub-01/a.tsv'] }), 'rawdata/sub-01/a.tsv')
  isClosed(await ask(p.dir, 'run', { outputs: ['Rawdata/SUB-01./out.tsv'] }))
  assert.equal(await ask(p.dir, 'createSubdataset', { relativePath: 'derivatives\\fmriprep' }), null)
})

test('closedRefusal: a named path that cannot be placed is not let through', async () => {
  const p = await makeProject()
  assert.notEqual(await ask(p.dir, 'unlock', { paths: ['../elsewhere/x'] }), null)
  assert.notEqual(await ask(p.dir, 'unlock', { paths: [join(p.sub, 'a.tsv')] }), null)
})

test('closedRefusal: an open project, or one with no commit, is not judged', async () => {
  const p = await makeProject({ projectJson: status('open') })
  await writeFile(join(p.sub, 'a.tsv'), 'changed\n')
  assert.equal(await ask(p.dir), null)
  const empty = await makeRepo()
  await mkdir(join(empty.dir, 'rawdata', 'sub-01'), { recursive: true })
  await writeFile(join(empty.dir, 'rawdata', 'sub-01', 'a.tsv'), 'a\n')
  assert.equal(await ask(empty.dir), null)
})

test('closedRefusal: only the saved project.json counts', async () => {
  const open = await makeProject({ projectJson: status('open') })
  await writeFile(join(open.dir, 'project.json'), status('closed'))
  await writeFile(join(open.sub, 'a.tsv'), 'changed\n')
  assert.equal(await ask(open.dir), null)
  const closed = await makeProject()
  await writeFile(join(closed.dir, 'project.json'), status('open'))
  await writeFile(join(closed.sub, 'a.tsv'), 'changed\n')
  isClosed(await ask(closed.dir), 'rawdata/sub-01/a.tsv')
})

test('closedRefusal: any case, and non-ASCII names with spaces', async () => {
  const upper = await makeProject({ rawdata: 'Rawdata', subject: 'SUB-01' })
  await writeFile(join(upper.sub, 'a.tsv'), 'changed\n')
  isClosed(await ask(upper.dir), 'Rawdata/SUB-01/a.tsv')
  const accent = await makeProject({ subject: 'sub-é 1' })
  await writeFile(join(accent.sub, 'a.tsv'), 'changed\n')
  isClosed(await ask(accent.dir), 'rawdata/sub-é 1/a.tsv')
})

test('closedRefusal: a commit made by hand inside a subject is refused', async () => {
  const p = await makeProject()
  await writeFile(join(p.sub, 'a.tsv'), 'changed\n')
  execFileSync('git', ['-C', p.sub, 'commit', '-qam', 'by hand'], { stdio: 'pipe' })
  isClosed(await ask(p.dir), 'rawdata/sub-01/a.tsv')
})

test('closedRefusal: commands that write nothing are not judged here', async () => {
  const p = await makeProject()
  await writeFile(join(p.sub, 'a.tsv'), 'changed\n')
  assert.equal(await ask(p.dir, 'discardChanges', { paths: ['rawdata/sub-01/a.tsv'] }), null)
  assert.equal(await ask(p.dir, 'status'), null)
})

test('analysisRefusal asks closedRefusal first', async () => {
  const p = await makeProject()
  await writeFile(join(p.sub, 'a.tsv'), 'changed\n')
  isClosed(await analysisRefusal(runner, 'save', { projectPath: p.dir, message: 'x' }), 'rawdata/sub-01/a.tsv')
})

test('closed-raw.js and analysis.js load in either order', () => {
  for (const [first, second] of [['closed-raw', 'analysis'], ['analysis', 'closed-raw']]) {
    const url = (name) => new URL(`../src/datalad/${name}.js`, import.meta.url).href
    const out = execFileSync(process.execPath, ['--input-type=module', '-e',
      `const a = await import(${JSON.stringify(url(first))}); const b = await import(${JSON.stringify(url(second))});` +
      'const m = { ...a, ...b }; console.log(typeof m.closedRefusal, typeof m.analysisRefusal)'], { encoding: 'utf8' })
    assert.equal(out.trim(), 'function function', first)
  }
})

test('closedRefusal: subjects on an adjusted branch with nothing new are not changes (Windows)', async () => {
  const p = await makeProject()
  for (const dir of [p.sub, p.raw]) {
    execFileSync('git', ['-C', dir, 'checkout', '-q', '-b', 'adjusted/main(unlocked)'], { stdio: 'pipe' })
    execFileSync('git', ['-C', dir, 'commit', '-q', '--allow-empty', '-m', 'git-annex adjusted branch'], { stdio: 'pipe' })
  }
  await writeFile(join(p.raw, 'participants.tsv'), 'id\nsub-01\n')
  assert.equal(await ask(p.dir), null)
  await writeFile(join(p.sub, 'a.tsv'), 'changed\n')
  isClosed(await ask(p.dir), 'rawdata/sub-01/a.tsv')
})

test('closedRefusal: a subject folder taken away is refused', async () => {
  const p = await makeProject()
  await rm(p.sub, { recursive: true, force: true })
  isClosed(await ask(p.dir), 'rawdata/sub-01')
})

// Fix round 1: a named path above sub-*, or one that is a pattern, reaches subject data too.
test('closedRefusal: restoreFileFromCommit of a folder above subjects, or of a pattern, is refused', async () => {
  const p = await makeProject()
  const restore = (paths, at = p.dir) => ask(at, 'restoreFileFromCommit', { commitHash: 'HEAD', paths })
  for (const paths of [['sourcedata'], ['.'], ['*a.tsv'], ['Rawdata.'], [':(icase)rawdata/sub-01'], ['rawdata/sub-0?/a.tsv'], ['raw*']]) {
    assert.notEqual(await restore(paths), null, JSON.stringify(paths))
  }
  assert.notEqual(await restore(['.'], p.raw), null)
  for (const paths of [['rawdata/participants.tsv'], ['CITATION.cff'], ['rawdata/dataset_description.json'], ['derivatives/*.csv']]) {
    assert.equal(await restore(paths), null, JSON.stringify(paths))
  }
})

test('closedRefusal: unlock of the whole folder is refused', async () => {
  const p = await makeProject()
  assert.notEqual(await ask(p.dir, 'unlock', { paths: ['.'] }), null)
  assert.equal(await ask(p.dir, 'unlock', { paths: ['CITATION.cff'] }), null)
})

test('closedRefusal: nesting a folder that holds subjects is refused', async () => {
  const p = await makeProject()
  assert.notEqual(await ask(p.dir, 'nestSubdataset', { relativePath: 'sourcedata' }), null)
  assert.notEqual(await ask(p.dir, 'nestSubdatasets', { relativePaths: ['code', 'rawdata'] }), null)
  assert.equal(await ask(p.dir, 'nestSubdatasets', { relativePaths: ['code'] }), null)
})

test('closedRefusal: a run in a closed project must name its outputs', async () => {
  const p = await makeProject()
  isClosed(await ask(p.dir, 'run', { command: 'echo x' }))
  assert.equal(await ask(p.dir, 'run', { command: 'echo x', outputs: ['derivatives/out.txt'] }), null)
})

test('closedRefusal: saving only named files counts only their changes, so reopening stays possible', async () => {
  const p = await makeProject()
  await writeFile(join(p.sub, 'a.tsv'), 'changed\n')
  await writeFile(join(p.dir, 'project.json'), status('open'))
  assert.equal(await ask(p.dir, 'save', { paths: ['project.json'] }), null)
  isClosed(await ask(p.dir), 'rawdata/sub-01/a.tsv')
  isClosed(await ask(p.dir, 'save', { paths: ['rawdata/sub-01/a.tsv'] }), 'rawdata/sub-01/a.tsv')
  isClosed(await ask(p.raw, 'save', { paths: ['sub-01\\a.tsv'] }), 'rawdata/sub-01/a.tsv')
})

// Fix round 2: saving a file inside a nested dataset also records that dataset's new commits.
test('closedRefusal: saving a named file in rawdata still sees subject commits rawdata has not recorded in the project', async () => {
  const p = await makeProject()
  await writeFile(join(p.sub, 'a.tsv'), 'changed\n')
  execFileSync('git', ['-C', p.sub, 'commit', '-qam', 'by hand'], { stdio: 'pipe' })
  execFileSync('git', ['-C', p.raw, 'add', 'sub-01'], { stdio: 'pipe' })
  execFileSync('git', ['-C', p.raw, 'commit', '-qm', 'by hand'], { stdio: 'pipe' })
  await writeFile(join(p.raw, 'participants.tsv'), 'id\nsub-01\n')
  isClosed(await ask(p.dir))
  isClosed(await ask(p.dir, 'save', { paths: ['rawdata/participants.tsv'] }), 'rawdata/sub-01')
  isClosed(await ask(p.dir, 'save', { paths: ['rawdata/dataset_description.json'] }), 'rawdata/sub-01')
  assert.equal(await ask(p.dir, 'save', { paths: ['project.json'] }), null)
})

test('closedRefusal: reopening still saves project.json beside an unsaved subject change', async () => {
  const p = await makeProject()
  await writeFile(join(p.sub, 'a.tsv'), 'changed\n')
  await writeFile(join(p.dir, 'project.json'), status('open'))
  assert.equal(await ask(p.dir, 'save', { paths: ['project.json', 'CITATION.cff'] }), null)
})

test('closedRefusal: a named path with a colon (Windows drive-relative, stream, pathspec magic) is not let through', async () => {
  const p = await makeProject()
  for (const commandName of ['save', 'restoreFileFromCommit', 'unlock']) {
    const refusal = await ask(p.dir, commandName, { commitHash: 'HEAD', paths: ['C:rawdata\\sub-01\\a.tsv'] })
    assert.equal(refusal?.code, 'RAW_CLOSED_UNKNOWN', `${commandName}: ${JSON.stringify(refusal)}`)
    assert.equal(await ask(p.dir, commandName, { commitHash: 'HEAD', paths: ['rawdata/participants.tsv'] }), null, commandName)
  }
})

// Task 3: what Update and Merge bring in. A teammate's commits, as fetched: on branch "theirs"; main stays where it was.
async function teammate(p, change) {
  const repos = [p.sub, p.raw, p.dir]
  const before = repos.map((dir) => execFileSync('git', ['-C', dir, 'rev-parse', 'HEAD'], { encoding: 'utf8' }).trim())
  await change()
  for (const dir of repos) {
    execFileSync('git', ['-C', dir, 'add', '-A'], { stdio: 'pipe' })
    if (execFileSync('git', ['-C', dir, 'status', '--porcelain'], { encoding: 'utf8' }).trim()) {
      execFileSync('git', ['-C', dir, 'commit', '-q', '-m', 'teammate'], { stdio: 'pipe' })
    }
  }
  const ref = p.git('rev-parse', 'HEAD')
  p.git('branch', 'theirs')
  repos.forEach((dir, i) => execFileSync('git', ['-C', dir, 'reset', '-q', '--hard', before[i]], { stdio: 'pipe' }))
  return ref
}
const update = (p, ref) => ask(p.dir, 'update', { incoming: [{ ref, name: 'refs/remotes/origin/main' }] })
const merge = (p) => ask(p.dir, 'merge', { branchName: 'theirs' })

test('closedRefusal: Update and Merge refuse a teammate\'s change to a subject file', async () => {
  const p = await makeProject()
  const ref = await teammate(p, () => writeFile(join(p.sub, 'a.tsv'), 'changed\n'))
  isClosed(await update(p, ref), 'rawdata/sub-01')
  isClosed(await merge(p), 'rawdata/sub-01')
})

test('closedRefusal: Update and Merge refuse a teammate\'s change to sourcedata or a new subject', async () => {
  const p = await makeProject()
  const ref = await teammate(p, () => writeFile(join(p.dir, 'sourcedata', 'sub-01', 'x'), 'changed\n'))
  isClosed(await update(p, ref), 'sourcedata/sub-01/x')
  isClosed(await merge(p), 'sourcedata/sub-01/x')
  const q = await makeProject()
  const added = await teammate(q, async () => {
    await mkdir(join(q.raw, 'SUB-02'))
    await writeFile(join(q.raw, 'SUB-02', 'a.tsv'), 'new\n')
  })
  isClosed(await update(q, added), 'rawdata/SUB-02/a.tsv')
})

test('closedRefusal: a teammate\'s participants.tsv, project.json or CITATION.cff comes in', async () => {
  const p = await makeProject()
  const ref = await teammate(p, async () => {
    await writeFile(join(p.raw, 'participants.tsv'), 'id\nsub-01\n')
    await writeFile(join(p.dir, 'CITATION.cff'), 'changed\n')
  })
  assert.equal(await update(p, ref), null)
  assert.equal(await merge(p), null)
})

test('closedRefusal: a teammate reopening the raw data comes in (the way out)', async () => {
  const p = await makeProject()
  const ref = await teammate(p, () => writeFile(join(p.dir, 'project.json'), status('open')))
  assert.equal(await update(p, ref), null)
  assert.equal(await merge(p), null)
  // Reopening does not carry a subject change in with it: that waits until the raw data here is reopened.
  const q = await makeProject()
  const both = await teammate(q, async () => {
    await writeFile(join(q.dir, 'project.json'), status('open'))
    await writeFile(join(q.sub, 'a.tsv'), 'changed\n')
  })
  isClosed(await update(q, both), 'rawdata/sub-01')
})

test('closedRefusal: an open project lets a teammate\'s subject change in', async () => {
  const p = await makeProject({ projectJson: status('open') })
  const ref = await teammate(p, () => writeFile(join(p.sub, 'a.tsv'), 'changed\n'))
  assert.equal(await update(p, ref), null)
})

test('closedRefusal: what would come in that cannot be read is refused', async () => {
  const p = await makeProject()
  // rawdata moves to a commit this computer does not have (Update does not fetch nested folders).
  p.git('update-index', '--cacheinfo', `160000,${'1'.repeat(40)},rawdata`)
  p.git('commit', '-qm', 'unknown rawdata')
  const ref = p.git('rev-parse', 'HEAD')
  p.git('reset', '-q', '--hard', 'HEAD~1')
  for (const refusal of [await update(p, ref), await ask(p.dir, 'update', {}), await ask(p.dir, 'merge', { branchName: 'FETCH_HEAD' })]) {
    assert.equal(refusal?.code, 'RAW_CLOSED_UNKNOWN', JSON.stringify(refusal))
    // The way out is said: reopening lets updates in.
    assert.match(refusal.message, /Reopen(ing)? the raw data in PRISM Studio/, refusal.message)
    assert.match(refusal.message, /updates/, refusal.message)
  }
})

test('closedRefusal: finishing a merge that brings in a subject change is refused', async () => {
  const p = await makeProject()
  await teammate(p, () => writeFile(join(p.sub, 'a.tsv'), 'changed\n'))
  p.git('merge', '-q', '--no-commit', '--no-ff', 'theirs')
  isClosed(await ask(p.dir, 'finishMerge'), 'rawdata/sub-01')
})

test('closedRefusal: a teammate taking away the folder that holds the subjects is refused', async () => {
  const p = await makeProject()
  p.git('rm', '-q', '--cached', 'rawdata')
  p.git('commit', '-qm', 'rawdata gone')
  const ref = p.git('rev-parse', 'HEAD')
  p.git('reset', '-q', 'HEAD~1')
  isClosed(await update(p, ref), 'rawdata')
})

test('closedRefusal: finishing a merge with a conflict on rawdata is refused', async () => {
  const p = await makeProject()
  await teammate(p, () => writeFile(join(p.raw, 'participants.tsv'), 'id\nsub-theirs\n'))
  await writeFile(join(p.raw, 'participants.tsv'), 'id\nsub-ours\n')
  execFileSync('git', ['-C', p.raw, 'commit', '-qam', 'ours'], { stdio: 'pipe' })
  p.git('commit', '-qam', 'ours')
  assert.throws(() => p.git('merge', '-q', '--no-commit', 'theirs')) // the two rawdata versions conflict
  isClosed(await ask(p.dir, 'finishMerge'), 'rawdata')
  // Taken away here, moved by the teammate: HEAD has nothing there. "rawdata." is rawdata on Windows, where git
  // itself refuses to store that name, so only the other systems can build this case.
  if (process.platform === 'win32') return
  const q = await makeProject()
  const gitlink = (sha) => {
    q.git('update-index', '--add', '--cacheinfo', `160000,${sha},rawdata.`)
    q.git('commit', '-qm', 'rawdata.')
  }
  gitlink('1'.repeat(40))
  q.git('checkout', '-q', '-b', 'theirs')
  gitlink('2'.repeat(40))
  q.git('checkout', '-q', 'main')
  q.git('rm', '-q', '--cached', 'rawdata.')
  q.git('commit', '-qm', 'gone')
  assert.throws(() => q.git('merge', '-q', '--no-commit', 'theirs'))
  isClosed(await ask(q.dir, 'finishMerge'), 'rawdata.')
})

test('the banner info says closed for closed raw data, and false otherwise or when it cannot read; analysisInfo itself does not look', async () => {
  const actions = createAnalysisActions({ adapter: { runner }, lib: { analysisInfo } })
  for (const [json, closed] of [[status('closed'), true], [status('open'), false], [undefined, false]]) {
    const { dir } = await makeRepo(json)
    try {
      const info = await actions.info(dir)
      assert.equal(info.closed, closed)
      assert.equal(info.kind, 'raw')
      assert.equal('closed' in (await analysisInfo(runner, dir)), false) // the guards do not pay for it
    } finally {
      await rm(dir, { recursive: true, force: true })
    }
  }
  assert.equal((await actions.info(join(tmpdir(), 'dlad-no-such-folder'))).closed, false)
})
