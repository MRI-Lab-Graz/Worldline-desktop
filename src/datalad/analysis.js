// Raw data and analyses, kept apart. Labels and branch names come from downloaded repositories: untrusted.
// Anything that cannot be told for sure is reported as 'unknown', never as plain raw data.
import { lstat, mkdtemp, readFile, readdir, readlink, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, delimiter, dirname, isAbsolute, join, posix, resolve } from 'node:path'
import { IGNORED_FILE_NAMES } from '../gui/watch-ignore.js'
import { ADJUSTED_BRANCH_PATTERN } from './branch-pattern.js'
import { closedRefusal, rawDataClosed } from './closed-raw.js'
import { studyOf } from './prism-gate.js'

export const LABEL_FILE = '.worldline-analysis.json'
export const LABEL_MAX_BYTES = 4096
const GIT_TIMEOUT_MS = 15000
const WRITE_TIMEOUT_MS = 120000 // writing a large project's file list on a slow disk

// The rules of `git check-ref-format --branch`, checked here so that no name reaches git unjudged.
const BAD_REF_SYNTAX = /^[-/]|[\u0000- \u007f~^:?*[\\]|\.\.|@\{|\/\/|(^|\/)\.|\.lock(\/|$)|[/.]$/
// Names git and git-annex use themselves. Any case: Windows keeps "Git-Annex" and "git-annex" in one file.
const RESERVED = /^(@|head|git-annex|(adjusted|synced)\/.*)$/i

export function assertAnalysisBranchName(name) {
  if (typeof name !== 'string' || !name || BAD_REF_SYNTAX.test(name) || RESERVED.test(name)) {
    throw new Error(`Invalid branch name: ${JSON.stringify(name)}`)
  }
}

export function isAnalysisBranchName(name) {
  try {
    assertAnalysisBranchName(name)
    return true
  } catch {
    return false
  }
}

// A label counts only on the branch it names, so a copy that ends up elsewhere marks nothing.
export function parseLabel(text, branch) {
  if (Buffer.byteLength(text) > LABEL_MAX_BYTES) {
    return null
  }
  let label
  try {
    label = JSON.parse(text)
  } catch {
    return null
  }
  const { analysis, rawBranch } = label ?? {}
  const valid = analysis === branch && isAnalysisBranchName(branch) && isAnalysisBranchName(rawBranch) && rawBranch !== branch
  return valid ? { rawBranch } : null
}

const gitIn = (runner, repo) => (...args) => runner.run('git', ['-C', repo, ...args], { timeoutMs: GIT_TIMEOUT_MS })
export const baseBranch = (name) => ADJUSTED_BRANCH_PATTERN.exec(name)?.[1] ?? name
const isLocalBranch = async (git, name) => !(await git('show-ref', '--verify', '-q', `refs/heads/${name}`)).failed

// What a branch's own label says, here or on the server: {rawBranch} if it is an analysis, {} if that cannot be
// told, null if it carries no label of its own.
async function ownLabel(runner, repo, name) {
  const refs = [`refs/heads/${name}`, `refs/remotes/origin/${name}`]
  const listed = await gitIn(runner, repo)('for-each-ref', '--format=%(refname) %(tree)', ...refs)
  if (listed.failed) {
    return {}
  }
  const trees = listed.stdout.split(/\r?\n/).map((line) => line.split(' ')).filter(([ref]) => refs.includes(ref)).map(([, tree]) => tree)
  const texts = [...(await readLabels(runner, repo, trees)).values()]
  if (texts.includes(null)) {
    return {}
  }
  return texts.map((text) => text === undefined ? null : parseLabel(text, name)).find(Boolean) ?? null
}

// The server's default branch; without one, what was noted when the first analysis was made. A default branch that
// is an analysis (a server that is somebody's folder) is never the raw data: its label says which branch is, and
// that one counts only if it is here and is no analysis itself.
export async function findRawBranch(runner, repo) {
  const git = gitIn(runner, repo)
  const server = await git('symbolic-ref', '-q', 'refs/remotes/origin/HEAD')
  let name
  if (server.failed) {
    const noted = await git('config', '--local', '--get', 'worldline.rawbranch')
    name = noted.failed ? null : noted.stdout.replace(/\r?\n$/, '')
  } else {
    const target = /^refs\/remotes\/origin\/(.+)$/.exec(server.stdout.trim())?.[1]
    name = target && baseBranch(target) // a copy of a Windows folder has an adjusted default
    const claim = isAnalysisBranchName(name) ? await ownLabel(runner, repo, name) : null
    if (claim) {
      name = claim.rawBranch && await isLocalBranch(git, claim.rawBranch) && !(await ownLabel(runner, repo, claim.rawBranch))
        ? claim.rawBranch
        : null
    }
  }
  return isAnalysisBranchName(name) ? name : null
}

// Both object formats know their empty tree without storing it.
const EMPTY_TREE = {
  40: '4b825dc642cb6eb9a060e54bf8d69288fbee4904',
  64: '6ef19b41225c5369f1c104d45d8d85efa9b057b53b14b4b9b939dd74decc5321'
}

// What each tree holds under the label's name: undefined (no label), null (cannot tell) or its text. Three git
// calls however many branches there are: Windows starts processes slowly.
async function readLabels(runner, repo, trees) {
  const git = (args, input) =>
    runner.run('git', ['-C', repo, ...args], { timeoutMs: GIT_TIMEOUT_MS, input, encoding: 'latin1' })
  const lines = (values) => values.map((value) => `${value}\n`).join('')
  const labels = new Map(trees.map((tree) => [tree, null]))
  const asked = [...labels.keys()].filter((tree) => EMPTY_TREE[tree.length])
  if (asked.length === 0) {
    return labels
  }
  const diff = await git(['--no-literal-pathspecs', 'diff-tree', '--stdin', '--', `:(top,literal)${LABEL_FILE}`],
    lines(asked.map((tree) => `${EMPTY_TREE[tree.length]} ${tree}`)))
  if (diff.failed) {
    return labels
  }
  const blobs = new Map() // tree -> the label's blob
  let tree
  for (const line of diff.stdout.split(/\r?\n/)) {
    const header = /^[0-9a-f]+ ([0-9a-f]+)$/.exec(line)
    if (header) {
      tree = header[1]
      labels.set(tree, undefined) // a tree git cannot read gets no header and stays "cannot tell"
      continue
    }
    const [, mode, blob] = /^:\d+ (\d+) [0-9a-f]+ ([0-9a-f]+) /.exec(line) ?? []
    // git-annex can store the label as a big file (a symlink, or a pointer where there are none): there is a label
    // but git cannot show what it says. Anything but a file or a symlink is no label.
    if (mode === '120000') {
      labels.set(tree, null)
    } else if (mode?.startsWith('100')) {
      labels.set(tree, null)
      blobs.set(tree, blob)
    }
  }
  if (blobs.size === 0) {
    return labels
  }
  // Sizes first, so that nothing large is ever read.
  const check = await git(['cat-file', '--batch-check'], lines([...new Set(blobs.values())]))
  const sizes = new Map([...(check.failed ? '' : check.stdout).matchAll(/^([0-9a-f]+) blob (\d+)\r?$/gm)].map((m) => [m[1], Number(m[2])]))
  const small = [...sizes.keys()].filter((blob) => sizes.get(blob) <= LABEL_MAX_BYTES)
  const shown = small.length > 0 ? await git(['cat-file', '--batch'], lines(small)) : null
  const texts = new Map()
  let at = 0
  for (const blob of shown && !shown.failed ? small : []) {
    const header = `${blob} blob ${sizes.get(blob)}\n`
    if (!shown.stdout.startsWith(header, at)) {
      break
    }
    at += header.length
    const text = Buffer.from(shown.stdout.slice(at, at + sizes.get(blob)), 'latin1').toString('utf8')
    texts.set(blob, text.startsWith('/annex/objects/') ? null : text)
    at += sizes.get(blob) + 1
  }
  for (const [name, blob] of blobs) {
    labels.set(name, sizes.get(blob) > LABEL_MAX_BYTES ? undefined : texts.get(blob) ?? null)
  }
  return labels
}

// true or false: is this a label for `name`; null: cannot tell.
function isLabelFor(text, name, rawBranch) {
  if (text === null) {
    return null
  }
  const label = text === undefined ? null : parseLabel(text, name)
  return Boolean(label) && (rawBranch === null || label.rawBranch === rawBranch)
}

// A mark counts if the local or the server version has it, except when the local branch is on top of the
// server version and no longer has it: that is a mark switched off here and not sent yet.
async function isAnalysis(git, name, { local, server }, rawBranch, textOf) {
  const here = local ? isLabelFor(textOf(local), name, rawBranch) : false
  const there = server ? isLabelFor(textOf(server), name, rawBranch) : false
  if (here === null || there === null) {
    return null
  }
  if (here || !there || !local) {
    return here || there
  }
  return (await git('merge-base', '--is-ancestor', server, local)).failed
}

async function readInfo(runner, repo) {
  const git = gitIn(runner, repo)
  const rawBranch = await findRawBranch(runner, repo)
  const listed = await git('for-each-ref', '--format=%(refname) %(tree)', 'refs/heads', 'refs/remotes/origin')
  const head = await git('symbolic-ref', '-q', 'HEAD') // exit 1: detached
  if (listed.failed || (head.failed && head.exitCode !== 1)) {
    return { rawBranch, current: null, kind: 'unknown', analyses: [], branches: [], reason: 'The branches of this folder could not be read.' }
  }
  const current = head.failed ? null : baseBranch(head.stdout.trim().replace(/^refs\/heads\//, ''))

  const refs = new Map()
  const trees = new Map()
  for (const line of listed.stdout.split(/\r?\n/)) {
    const [ref, tree = ''] = line.split(' ')
    const [, remote, name] = /^refs\/(heads|remotes\/origin)\/(.+)$/.exec(ref) ?? []
    if (isAnalysisBranchName(name)) { // leaves out HEAD, git-annex, adjusted/* and synced/*
      refs.set(name, { ...refs.get(name), [remote === 'heads' ? 'local' : 'server']: ref })
      trees.set(ref, tree)
    }
  }
  const labels = await readLabels(runner, repo, [...trees.values()])
  const textOf = (ref) => labels.get(trees.get(ref))

  const analyses = []
  const branches = []
  let unreadable = false
  for (const name of [...refs.keys()].sort()) {
    const marked = await isAnalysis(git, name, refs.get(name), rawBranch, textOf)
    unreadable ||= marked === null
    if (marked) {
      analyses.push(name)
    }
    branches.push({ name, kind: marked ? 'analysis' : name === rawBranch ? 'raw' : 'other' })
  }

  const unknown = (reason) => ({ rawBranch, current, kind: 'unknown', analyses, branches, reason })
  if (unreadable) {
    return unknown('An analysis label could not be read.')
  }
  if (analyses.length === 0) {
    return { rawBranch, current, kind: 'raw', analyses, branches }
  }
  if (!refs.has(rawBranch)) {
    return unknown('The raw data branch of this project cannot be found.')
  }
  if (current === null) {
    return unknown(`This folder is not on any branch. Switch back to ${rawBranch} first.`)
  }
  const kind = current === rawBranch ? 'raw' : analyses.includes(current) ? 'analysis' : 'other'
  return { rawBranch, current, kind, analyses, branches }
}

// What the banner and the branches list show. `closed` only for them: the guards below read the info without it.
export async function analysisInfo(runner, repo) {
  const info = await readInfo(runner, repo)
  return { ...info, closed: await rawDataClosed(runner, repo).catch(() => false) }
}

// The ref that stands for the raw data.
async function rawRef(git, rawBranch) {
  for (const name of rawBranch ? [`refs/heads/${rawBranch}`, `refs/remotes/origin/${rawBranch}`] : []) {
    if (!(await git('rev-parse', '--verify', '-q', '--end-of-options', name)).failed) {
      return name
    }
  }
  return null
}

// Did any commit in this range touch a label? null: cannot tell.
async function labelInLog(git, ...revisions) {
  // ':(top)' so that a project opened below the top of its repository still sees the label.
  const log = await git('--no-literal-pathspecs', 'log', '--full-history', '-1', '--format=%H', '--end-of-options', ...revisions,
    '--', `:(top,literal)${LABEL_FILE}`)
  return log.failed ? null : log.stdout.trim() !== ''
}

// A git failure counts as yes.
const touchesLabel = async (git, ...revisions) => (await labelInLog(git, ...revisions)) !== false

// What `ref` adds to the raw data.
const beyond = (ref, raw) => [ref, ...(raw ? [`^${raw}`] : [])]
const addsLabel = (git, ref, raw) => touchesLabel(git, ...beyond(ref, raw))

// Would merging `ref` bring in work of an analysis? A git failure counts as yes.
export const bringsAnalysisWork = (runner, repo, ref) => touchesLabel(gitIn(runner, repo), ref, '^HEAD')

// "Get new raw data" notes two things in the analysis folder's own settings: rawfrom (where it stood, until every
// subject folder has followed) and readjust (a conflict is merged off git-annex's adjusted branch, Windows).
export async function readjust(runner, repo) {
  const git = (...args) => runner.run('git', ['-C', repo, ...args])
  if ((await git('config', '--local', '--get', 'worldline.readjust')).failed) {
    return true
  }
  // --force: the old adjusted branch is replaced. Nothing was only on it when the folder left it.
  if ((await git('annex', 'adjust', '--unlock', '--force')).failed) {
    return false
  }
  await git('config', '--local', '--unset', 'worldline.readjust')
  return true
}

// Is the open merge one of raw data? Asked before it is finished.
export async function mergesRawData(runner, repo) {
  const git = (...args) => runner.run('git', ['-C', repo, ...args])
  const note = async (key) => {
    const found = await git('config', '--local', '--get', `worldline.${key}`)
    return found.failed ? '' : found.stdout.trim()
  }
  const raw = await note('rawbranch')
  return Boolean(raw && await note('rawfolder')) && !(await git('merge-base', '--is-ancestor', 'MERGE_HEAD', `refs/remotes/origin/${raw}`)).failed
}

// The history guard: results never reach the raw data, whatever the branch is called now and whether it is
// still marked. History is what counts: a commit outside the raw branch that touched a label. And once the raw
// branch holds one itself (merged outside the app), leaving its history out would let everything through.
export async function hasAnalysisHistory(runner, repo, ref, rawBranch) {
  const git = gitIn(runner, repo)
  const raw = await rawRef(git, rawBranch)
  return (raw !== null && await touchesLabel(git, raw)) || addsLabel(git, ref, raw)
}

const INTO_RAW = { code: 'ANALYSIS_INTO_RAW', message: 'This holds analysis results. They never go into the raw data. Open the analysis instead.' }
const cannotTell = (reason) => ({
  code: 'ANALYSIS_UNKNOWN',
  message: `Worldline cannot tell whether this would put analysis results into the raw data, so nothing was changed. ${reason}`
})

// Saving while a merge is open concludes it, so these are asked about then.
const CONCLUDES_MERGE = new Set(['save', 'run', 'createSubdataset'])
// A switch drops an open merge but keeps its files, which the next Save would put on the other branch.
const LEAVES_BRANCH = new Set(['switchBranch', 'createBranch', 'createBranchAt'])
const GUARDED = new Set(['merge', 'finishMerge', 'update', 'restoreFileFromCommit', ...LEAVES_BRANCH, ...CONCLUDES_MERGE])

// What is unfinished here. heads: every commit an open merge brings in (several for an octopus). picks: the commit
// of a cherry-pick or revert that waits to be committed. null: cannot tell.
async function unfinished(git, repo) {
  const names = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']
  const where = await git('rev-parse', ...names.flatMap((name) => ['--git-path', name]))
  if (where.failed) {
    return { heads: null, picks: null }
  }
  const [merge, ...picks] = await Promise.all(where.stdout.split(/\r?\n/).slice(0, names.length).map(async (path) => {
    try {
      return await readFile(resolve(repo, path), 'utf8')
    } catch (error) {
      return error.code === 'ENOENT' ? '' : null
    }
  }))
  const commits = (text) => text.split(/\r?\n/).filter(Boolean)
  return {
    heads: merge === null ? null : commits(merge).map((ref) => ({ ref })),
    picks: picks.includes(null) ? null : picks.flatMap(commits)
  }
}

// Whether what is open could carry analysis work along: there is an analysis, or a label anywhere in the history
// of this folder or of what is being brought in.
async function analysisInvolved(git, info, { heads, picks }) {
  if (info.kind === 'unknown' || info.analyses.length > 0 || !heads || !picks) {
    return true
  }
  if (await touchesLabel(git, ...heads.map(({ ref }) => ref), ...picks)) {
    return true
  }
  const anywhere = await git('--no-literal-pathspecs', 'log', '--full-history', '--all', '-1', '--format=%H', '--', `:(top,literal)${LABEL_FILE}`)
  return anywhere.failed || anywhere.stdout.trim() !== ''
}

// What git will act on for a name the app was given, as [{ref, name?}]; [] if git will find nothing, null: cannot tell.
async function targets(git, name, { checkout }) {
  // FETCH_HEAD can stand for several commits, "a...b" for a third one: neither is judged by looking one up.
  if (name === 'FETCH_HEAD' || name.startsWith('-') || name.includes('...')) {
    return null
  }
  // checkout takes the local branch of that name before anything else; merge and restore do not.
  if (checkout && await isLocalBranch(git, name)) {
    return [{ ref: `refs/heads/${name}`, name: `refs/heads/${name}` }]
  }
  const found = await git('rev-parse', '--verify', '-q', '--end-of-options', name)
  if (!found.failed) {
    const full = await git('rev-parse', '--verify', '-q', '--symbolic-full-name', '--end-of-options', name)
    return full.failed ? null : [{ ref: found.stdout.trim(), name: full.stdout.trim() }]
  }
  if (found.exitCode !== 1) {
    return null
  }
  if (!checkout) {
    return []
  }
  // Nothing of that name here: checkout makes a branch from the server's one.
  const remotes = await git('for-each-ref', '--format=%(refname)', 'refs/remotes')
  return remotes.failed
    ? null
    : remotes.stdout.split(/\r?\n/).filter((ref) => ref.endsWith(`/${name}`)).map((ref) => ({ ref, name: ref }))
}

// The raw data branch itself, or git-annex's adjusted form of it.
async function isRawData(git, branchName, rawBranch) {
  return Boolean(rawBranch) && sameName(baseBranch(branchName.toLowerCase()), rawBranch) && isLocalBranch(git, branchName)
}

// Standing on git-annex's adjusted form of the raw data: whatever it holds beyond the raw branch is copied into it
// by the next save, so analysis work waiting there stops every command that commits.
async function waitingOnAdjusted(runner, repo) {
  const git = gitIn(runner, repo)
  const head = await git('symbolic-ref', '-q', 'HEAD')
  if (head.failed) {
    // exit 1: no branch checked out; 128: not a repository, so nothing can be committed
    return head.exitCode === 1 || head.exitCode === 128 ? null : cannotTell('The branches of this folder could not be read.')
  }
  const ref = head.stdout.trim()
  const base = ADJUSTED_BRANCH_PATTERN.exec(ref.replace(/^refs\/heads\//, '').toLowerCase())?.[1]
  const raw = base && await findRawBranch(runner, repo)
  if (!raw || !sameName(base, raw)) {
    return null
  }
  const found = await labelInLog(git, ...beyond(ref, await rawRef(git, raw)))
  if (found === null) {
    return cannotTell('The history of this branch could not be read.')
  }
  return found ? INTO_RAW : null
}

// BIDS and PRISM projects with an analysis keep derivatives/ out of the raw data.

const DERIVATIVES = { code: 'DERIVATIVES_IN_RAW', message: 'derivatives/ does not belong in the raw data. Make results in an analysis.' }
const MAX_NESTED_DEPTH = 8
// Throws when git cannot say: every caller refuses then.
const isDatasetProject = async (runner, repo) => (await studyOf({ runner, projectPath: repo })).kind !== null
// How Windows reads a path: any case, and without the dots and spaces that end a name ('.' and '..' stay).
export const fold = (path) => path.split('/').map((name) => name.replace(/(?<=[^. ])[. ]+$/, '')).join('/').toLowerCase()
export const inDerivatives = (path) => fold(path).split('/')[0] === 'derivatives'
const slashed = (path) => path.replaceAll('\\', '/')

// Is derivatives/ to be left out when this project is prepared or nested?
export async function keepsDerivativesOut(runner, repo) {
  if (!(await isDatasetProject(runner, repo))) {
    return false
  }
  const info = await readInfo(runner, repo)
  return info.kind === 'unknown' || (info.analyses.length > 0 && info.kind !== 'analysis')
}

// The repository `folder` is in, then every repository around that one, each with where the first one lies inside it.
// prefix: where `folder` lies in the first. No levels: not in a repository. null: cannot tell.
export async function repositoriesAround(runner, folder) {
  const look = (dir) => runner.run('git', ['-C', dir, 'rev-parse', '--show-toplevel', '--show-prefix'], { timeoutMs: GIT_TIMEOUT_MS })
  const levels = []
  let prefix = ''
  let inner = ''
  for (let dir = folder; ;) {
    const found = await look(dir)
    if (found.failed) {
      return found.exitCode === 128 ? { levels, prefix } : null
    }
    const [root = '', below = ''] = found.stdout.split(/\r?\n/)
    if (!root) {
      return { levels, prefix }
    }
    if (levels.length === 0) {
      prefix = below
    } else {
      inner = posix.join(below, basename(levels.at(-1).root), inner)
    }
    levels.push({ root, inner })
    if (dirname(root) === root) {
      return { levels, prefix }
    }
    dir = dirname(root)
  }
}

// A nested folder's own settings must not hide anything. `-c` also reaches the `git status` git runs inside it.
const HIDE_NOTHING = ['-c', 'status.showUntrackedFiles=all', '-c', 'diff.ignoreSubmodules=none']

// What `git status` lists, nested datasets included. null: cannot tell.
export async function statusEntries(runner, repo, pathspec) {
  const status = await runner.run('git', [...HIDE_NOTHING, '--no-literal-pathspecs', '-C', repo, 'status', '--porcelain=v2', '-z', '--no-renames',
    '--untracked-files=all', '--ignore-submodules=none', ...(pathspec ? ['--', pathspec] : [])], { timeoutMs: WRITE_TIMEOUT_MS })
  if (status.failed) {
    return null
  }
  return status.stdout.split('\0').filter(Boolean).map((entry) => {
    const fields = entry.split(' ')
    if (fields[0] === '?') {
      return { untracked: true, path: entry.slice(2).replace(/\/$/, '') }
    }
    // "1 XY sub mHead mIndex mTree hHead hIndex path", or "u XY sub m1 m2 m3 mTree h1 h2 h3 path" for a conflict
    const plain = fields[0] === '1'
    return {
      path: fields.slice(plain ? 8 : 10).join(' '),
      flags: fields[2], // of a nested dataset: S, then commit changed, content changed, untracked files
      mode: fields[plain ? 5 : 6],
      // A nested dataset that was there before and still is.
      nested: plain && fields[3] === '160000' && fields[5] === '160000',
      staged: !plain || fields[1][0] !== '.',
      head: plain ? fields[6] : null,
      recorded: plain ? fields[7] : null // what the index holds
    }
  })
}

// Does choosing `chosen` take in `path`, or lie inside it?
const overlaps = (chosen, path) => {
  const [a, b] = [fold(chosen), fold(path)]
  return a === '.' || a === b || b.startsWith(`${a}/`) || a.startsWith(`${b}/`)
}
const isSelected = (selected, path) => !selected || selected.some((chosen) => overlaps(chosen, path))

// Whether saving `selected` (paths from the top of `repo`; null: everything) adds or changes a file among those git
// lists for `pathspec`. Removals do not count. null: cannot tell.
async function savesChanges(runner, repo, selected, pathspec, depth = 0) {
  const entries = await statusEntries(runner, repo, pathspec)
  if (!entries) {
    return null
  }
  for (const { untracked, path, mode, nested, head } of entries) {
    if (mode === '000000' || !isSelected(selected, path)) {
      continue
    }
    if (untracked) {
      return true
    }
    // A nested dataset that was there before counts by what is new inside it.
    const inside = nested ? await nestedChanges(runner, join(repo, path), head, depth + 1) : true
    if (inside !== false) {
      return inside
    }
  }
  return false
}

// The same for a whole nested dataset, against the commit the project has recorded for it.
async function nestedChanges(runner, dir, recorded, depth) {
  if (depth > MAX_NESTED_DEPTH || !(await lstat(join(dir, '.git')).catch(() => null))) {
    return null
  }
  const git = gitIn(runner, dir)
  const head = await git('symbolic-ref', '-q', 'HEAD')
  // Windows: the project records the branch underneath git-annex's adjusted one.
  // ponytail: a commit made on the adjusted branch by hand and not yet copied down is not seen; Send checks again.
  const base = ADJUSTED_BRANCH_PATTERN.exec(head.stdout.trim().replace(/^refs\/heads\//, ''))?.[1]
  const added = await git('diff', '--name-only', '--no-renames', '--diff-filter=d', '--ignore-submodules=none',
    '--end-of-options', recorded, base ? `refs/heads/${base}` : 'HEAD', '--')
  if (added.failed) {
    return null
  }
  return added.stdout.trim() !== '' ? true : savesChanges(runner, dir, null, null, depth)
}

// The same for a merge: whether any of these diffs adds or changes a file. diffs: null if what comes in is unknown.
async function mergeChanges(runner, repo, diffs, pathspec) {
  for (const diff of diffs ?? [null]) {
    const found = diff && await runner.run('git', ['--no-literal-pathspecs', '-C', repo, 'diff', '--name-only', '--no-renames',
      '--diff-filter=d', '--ignore-submodules=none', ...diff, '--', ...(pathspec ? [pathspec] : [])], { timeoutMs: WRITE_TIMEOUT_MS })
    if (!found || found.failed) {
      return null
    }
    if (found.stdout.trim() !== '') {
      return true
    }
  }
  return false
}

// What a merge would add: for an open one the index, which is what gets committed; else what each incoming side
// changed since it left this branch (this branch's own changes do not count).
export async function mergeDiffs(runner, commandName, request) {
  if (commandName === 'finishMerge') {
    return [['--cached', '--end-of-options', 'HEAD']]
  }
  const incoming = commandName === 'merge'
    ? await targets(gitIn(runner, request.projectPath), request.branchName, { checkout: false })
    : request.incoming
  return Array.isArray(incoming) ? incoming.map(({ ref }) => ['--end-of-options', `HEAD...${ref}`]) : null
}

const MERGES = new Set(['merge', 'finishMerge', 'update'])

// What a command would put under derivatives/, judged in every repository it happens in or inside of.
async function derivativesRefusal(runner, commandName, request) {
  const named = {
    run: () => ['.', ...(request.outputs ?? [])], // '.': it commits whatever it changes where it runs
    createSubdataset: () => [request.relativePath],
    nestSubdataset: () => [request.relativePath],
    nestSubdatasets: () => request.relativePaths
  }[commandName]?.()
  const merging = MERGES.has(commandName)
  if (!named && !merging && commandName !== 'save') {
    return null
  }
  const around = await repositoriesAround(runner, request.projectPath)
  if (!around) {
    return cannotTell('The folder could not be read.')
  }
  const { levels, prefix } = around
  const fromTop = (path) => posix.join(prefix, slashed(path))
  const given = request.paths ?? []
  // An absolute path or one leading out cannot be placed: then everything is judged.
  const selected = given.length > 0 ? place(prefix, given) : null

  for (const { root, inner } of levels) {
    const dataset = await isDatasetProject(runner, root).catch(() => null)
    if (dataset === null) {
      return cannotTell('It could not be read whether this is a BIDS or PRISM project.')
    }
    if (!dataset) {
      continue
    }
    // In the folder's own repository only derivatives/ matters; in one lying under derivatives/, everything does.
    const pathspec = inner === '' ? ':(top,icase)derivatives' : null
    let adds = false
    if (named) {
      adds = named.some((path) => inDerivatives(posix.join(inner, fromTop(path))))
    } else if (inner === '' || inDerivatives(inner)) {
      adds = merging
        ? await mergeChanges(runner, levels[0].root, await mergeDiffs(runner, commandName, request), pathspec)
        : await savesChanges(runner, levels[0].root, selected, pathspec)
    }
    if (adds === false) {
      continue
    }
    const info = await readInfo(runner, root)
    if (info.kind === 'unknown') {
      return cannotTell(info.reason)
    }
    if (info.kind !== 'analysis' && info.analyses.length > 0) {
      return adds ? DERIVATIVES : cannotTell('The changed files could not be read.')
    }
  }
  return null
}

// In an analysis folder the raw data is read-only: an analysis only adds files. Nested folders that come with the
// raw data have their own history, so a result saved inside one would be sent into the raw data.

// Paths given from `prefix`, as paths from the top; null if one of them cannot be placed (absolute, or leading out).
export function place(prefix, paths) {
  const placed = paths.map((path) => posix.join(prefix, slashed(path)).replace(/\/$/, ''))
  return paths.some(isAbsolute) || placed.some((path) => path.split('/')[0] === '..') ? null : placed
}

// What DataLad and the app write themselves.
const isBookkeeping = (path) => path === '.gitmodules' || path === '.gitattributes' || path === LABEL_FILE || path.startsWith('.datalad/')

async function must(runner, repo, ...args) {
  const result = await runner.run('git', ['-C', repo, ...args], { timeoutMs: WRITE_TIMEOUT_MS })
  if (result.failed) {
    throw new Error('Git could not compare this folder with the raw data.')
  }
  return result.stdout
}

const names = async (runner, repo, ...args) =>
  (await must(runner, repo, 'diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=none', ...args, '--')).split('\0').filter(Boolean)

// The raw data's refs here: what was last fetched, and what this folder has itself (it may hold saves not sent yet).
async function rawRefs(runner, repo, rawBranch) {
  const found = []
  for (const ref of rawBranch ? [`refs/remotes/origin/${rawBranch}`, `refs/heads/${rawBranch}`] : []) {
    if (!(await gitIn(runner, repo)('rev-parse', '--verify', '-q', '--end-of-options', ref)).failed) {
      found.push(ref)
    }
  }
  if (found.length === 0) {
    throw new Error('The raw data branch of this project cannot be found.')
  }
  return found
}

// The newest raw data that `ref` already holds.
const rawBase = async (runner, repo, ref, refs) => (await must(runner, repo, 'merge-base', ref, ...refs)).trim()

// Every file and nested folder of a commit, by the way Windows would read its name: {path, nested}.
async function addRawFiles(files, runner, repo, commit) {
  const listed = await must(runner, repo, 'ls-tree', '-r', '-z', '--full-tree', commit)
  for (const entry of listed.split('\0').filter(Boolean)) {
    const tab = entry.indexOf('\t')
    const path = entry.slice(tab + 1)
    if (!isBookkeeping(path)) {
      files.set(fold(path), { path, nested: entry.startsWith('160000 ') })
    }
  }
  return files
}

// The raw file or nested folder that `path` is, or lies in.
function rawAt(files, path) {
  const parts = fold(path).split('/')
  for (let length = parts.length; length > 0; length -= 1) {
    const found = files.get(parts.slice(0, length).join('/'))
    if (found) {
      return found.path
    }
  }
  return null
}

// The raw files that choosing `chosen` reaches: what it is or lies in, and everything below it.
function rawUnder(files, chosen) {
  const at = rawAt(files, chosen)
  return at ? [at] : [...files.values()].map(({ path }) => path).filter((path) => overlaps(chosen, path))
}

// The same for a declared output with wildcards, folder by folder.
function rawMatching(files, pattern) {
  if (!/[*?[]/.test(pattern)) {
    return rawUnder(files, pattern)
  }
  const parts = fold(pattern).split('/').map((part) => part === '**' ? null : new RegExp(`^${part.replace(/\[[^\]]*\]/g, '?')
    .replace(/[.+^${}()|\\[\]]/g, '\\$&').replaceAll('*', '.*').replaceAll('?', '.')}$`))
  return [...files].filter(([name]) => {
    const found = name.split('/')
    for (let i = 0; i < Math.min(parts.length, found.length); i += 1) {
      if (parts[i] === null) {
        return true
      }
      if (!parts[i].test(found[i])) {
        return false
      }
    }
    return true
  }).map(([, { path }]) => path)
}

// Is a nested folder exactly as the commit recorded for it, with nothing added or changed inside, at any depth?
// Anything that cannot be told counts as changed.
async function leftAlone(runner, dir, recorded, depth = 0) {
  if (depth > MAX_NESTED_DEPTH || !(await lstat(dir).catch(() => null))?.isDirectory()) {
    return false
  }
  if (!(await lstat(join(dir, '.git')).catch(() => null))) {
    return isEmptyFolder(dir) // not installed
  }
  const head = await gitIn(runner, dir)('rev-parse', '--verify', '-q', 'HEAD')
  if (head.failed || (head.stdout.trim() !== recorded && !(await isAdjustedCommitOn(runner, dir, recorded)))) {
    return false
  }
  const entries = await statusEntries(runner, dir)
  // Anything listed but a nested folder is a change; the nested ones are looked into below, listed or not.
  return Boolean(entries) && entries.every(({ nested, staged }) => nested && !staged) && innerUntouched(runner, dir, depth)
}

// Every dataset nested in `dir`, looked at one by one: `ignore` in a .gitmodules or in the settings hides it from git.
async function innerUntouched(runner, dir, depth = 0) {
  const listed = await runner.run('git', ['-C', dir, 'ls-files', '-s', '-z'], { timeoutMs: WRITE_TIMEOUT_MS })
  if (listed.failed) {
    return false
  }
  for (const [, recorded, path] of listed.stdout.matchAll(/(?<=^|\0)160000 ([0-9a-f]+) \d\t([^\0]+)/g)) {
    if (!(await leftAlone(runner, join(dir, path), recorded, depth + 1))) {
      return false
    }
  }
  return true
}

// Does this nested folder name datasets of its own? Only then can an `ignore` entry hide one.
// ponytail: a dataset nested without any .gitmodules is only looked into when git lists its folder.
const holdsDatasets = async (dir) => Boolean(await lstat(join(dir, '.gitmodules')).catch(() => null))

// Empty apart from the files macOS and Windows drop everywhere.
export const isEmptyFolder = (dir) => readdir(dir).then((found) => found.every((name) => IGNORED_FILE_NAMES.has(name)), () => false)

// Windows: a nested dataset sits on an adjusted branch, one commit of git-annex's own above the version recorded for
// it. Plumbing only: `git log` could run programs named in the dataset's settings.
export async function isAdjustedCommitOn(runner, folder, recorded) {
  const git = (...args) => runner.run('git', ['-C', folder, ...args])
  const branch = await git('symbolic-ref', '-q', '--short', 'HEAD')
  if (branch.failed || !ADJUSTED_BRANCH_PATTERN.test(branch.stdout.trim())) {
    return false
  }
  const commit = await git('cat-file', 'commit', 'HEAD')
  return !commit.failed && isAdjustedCommit(commit.stdout, recorded)
}

// git-annex's own commit with `recorded` as its only parent.
function isAdjustedCommit(text, recorded) {
  const [headers, ...message] = text.split('\n\n')
  const parents = headers.split('\n').filter((line) => line.startsWith('parent '))
  return message.join('\n\n').trim() === 'git-annex adjusted branch' &&
    parents.length === 1 && parents[0] === `parent ${recorded}`
}

// The commit an adjusted branch is on, read from the nested folder's own files: {oid, objects}, else null.
async function adjustedHead(dir) {
  try {
    let gitDir = join(dir, '.git')
    if ((await lstat(gitDir)).isFile()) {
      gitDir = resolve(dir, /^gitdir: (.+?)\r?\n?$/.exec(await readFile(gitDir, 'utf8'))[1])
    }
    const [, ref, branch] = /^ref: (refs\/heads\/(.+?))\r?\n?$/.exec(await readFile(join(gitDir, 'HEAD'), 'utf8'))
    if (!ADJUSTED_BRANCH_PATTERN.test(branch) || ref.includes('..')) {
      return null
    }
    const oid = await readFile(join(gitDir, ref), 'utf8').then((text) => text.trim(), async () =>
      (await readFile(join(gitDir, 'packed-refs'), 'utf8')).split(/\r?\n/).find((line) => line.endsWith(` ${ref}`))?.split(' ')[0])
    return /^[0-9a-f]{40,64}$/.test(oid) ? { oid, objects: join(gitDir, 'objects') } : null
  } catch {
    return null
  }
}

const COMMITS_PER_CALL = 50 // Windows limits an environment variable to 32767 characters

// Which of these nested folders ([{path, recorded}]) are on git-annex's adjusted commit of the recorded version, all
// read in one git call per 50: Windows starts processes slowly. One missing here is checked on its own.
async function adjustedOnly(runner, top, subjects) {
  const heads = (await Promise.all(subjects.map(async (subject) => ({ ...subject, ...(await adjustedHead(join(top, subject.path))) }))))
    .filter(({ oid }) => oid)
  const found = new Set()
  for (let start = 0; start < heads.length; start += COMMITS_PER_CALL) {
    const some = heads.slice(start, start + COMMITS_PER_CALL)
    const shown = await runner.run('git', ['-C', top, 'cat-file', '--batch'], {
      timeoutMs: WRITE_TIMEOUT_MS,
      encoding: 'latin1',
      input: some.map(({ oid }) => `${oid}\n`).join(''),
      env: { GIT_ALTERNATE_OBJECT_DIRECTORIES: some.map(({ objects }) => objects).join(delimiter) }
    })
    let at = 0
    for (const { path, oid, recorded } of shown.failed ? [] : some) {
      const end = shown.stdout.indexOf('\n', at)
      const [name, type, size] = shown.stdout.slice(at, end).split(' ')
      if (end < 0 || name !== oid) {
        break
      }
      at = end + 1
      if (size !== undefined) {
        if (type === 'commit' && isAdjustedCommit(shown.stdout.slice(at, at + Number(size)), recorded)) {
          found.add(path)
        }
        at += Number(size) + 1
      }
    }
  }
  return found
}

// Is what a nested folder has checked out simply a version the raw data recorded earlier?
async function isBehind(runner, top, base, path) {
  const git = gitIn(runner, join(top, path))
  const head = await git('rev-parse', '--verify', '-q', 'HEAD')
  const commit = await git('cat-file', 'commit', 'HEAD')
  if (head.failed || commit.failed) {
    return false
  }
  const parent = /^parent ([0-9a-f]+)$/m.exec(commit.stdout.split('\n\n')[0])?.[1]
  const version = isAdjustedCommit(commit.stdout, parent) ? parent : head.stdout.trim()
  const history = await must(runner, top, 'log', '--format=', '--raw', '--no-abbrev', '--no-renames', '--end-of-options', base, '--', path)
  return [...history.matchAll(/^:\d+ \d+ ([0-9a-f]+) ([0-9a-f]+) /gm)].some(([, before, after]) => before === version || after === version)
}

// The entries that are more than a nested folder sitting on git-annex's adjusted commit.
async function reallyChanged(runner, top, entries) {
  const untouched = ({ nested, staged }) => nested && !staged
  // Only the version differs, nothing inside: usually just the adjusted commit.
  const simple = []
  for (const entry of entries) {
    if (untouched(entry) && entry.flags === 'SC..' && !(await holdsDatasets(join(top, entry.path)))) {
      simple.push(entry)
    }
  }
  const adjusted = await adjustedOnly(runner, top, simple)
  const kept = []
  for (const entry of entries) {
    if (!adjusted.has(entry.path) && !(untouched(entry) && await leftAlone(runner, join(top, entry.path), entry.recorded))) {
      kept.push(entry)
    }
  }
  return kept
}

// Which of these raw files are on disk exactly as the raw data has them, whatever the branch says by now.
async function asInRaw(runner, top, base, paths, adjusted) {
  if (paths.length === 0) {
    return new Set()
  }
  const dir = await mkdtemp(join(tmpdir(), 'worldline-index-'))
  const git = async (...args) => {
    const result = await runner.run('git', ['-C', top, ...args], { timeoutMs: WRITE_TIMEOUT_MS, env: { GIT_INDEX_FILE: join(dir, 'index') } })
    if (result.failed) {
      throw new Error('Git could not compare this folder with the raw data.')
    }
    return result.stdout
  }
  try {
    await git('read-tree', base) // an index of its own: the folder's one is not touched
    const differ = new Set()
    for (let start = 0; start < paths.length; start += 100) { // Windows limits the command line
      for (const path of (await git('diff', '--name-only', '-z', '--no-renames', '--', ...paths.slice(start, start + 100))).split('\0')) {
        differ.add(path)
      }
    }
    // An adjusted branch (Windows) holds annexed files unlocked: the same content is the same version.
    for (const path of adjusted ? [...differ].filter((path) => paths.includes(path)) : []) {
      if (await holdsSameContent(runner, top, base, path)) {
        differ.delete(path)
      }
    }
    return new Set(paths.filter((path) => !differ.has(path)))
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// Hashing backends built into git-annex. The name comes from the repository, and others can run programs.
const HASH_BACKEND = /^(MD5|SHA(1|224|256|384|512)|SHA3_(224|256|384|512)|SKEIN(256|512)|BLAKE2(B|BP|S|SP)_?\d+)E?$/

// Does the file at `path` hold what the annex link recorded in `commit` stands for?
async function holdsSameContent(runner, top, commit, path) {
  const entry = /^120000 blob ([0-9a-f]+)\t/.exec(await must(runner, top, '--literal-pathspecs', 'ls-tree', '--full-tree', commit, '--', path))
  const key = entry && annexKey('120000', (await smallBlobs(runner, top, [entry[1]])).get(entry[1]))
  const file = join(top, path)
  const info = key && await lstat(file).catch(() => null)
  if (!info) {
    return false
  }
  if (info.isSymbolicLink()) {
    return annexKey('120000', slashed(await readlink(file))) === key
  }
  if (!info.isFile()) {
    return false
  }
  if (info.size <= LABEL_MAX_BYTES) {
    const text = await readFile(file, 'utf8')
    if ((annexKey('100644', text) ?? annexKey('120000', text)) === key) {
      return true
    }
  }
  const [backend] = key.split('-')
  if (!HASH_BACKEND.test(backend)) {
    return false
  }
  const made = await runner.run('git', ['-C', top, 'annex', 'calckey', `--backend=${backend}`, file], { timeoutMs: WRITE_TIMEOUT_MS })
  return !made.failed && made.stdout.trim() === key
}

// Raw files that saving `selected` (null: everything) would add to, change or delete: {changed, behind}. behind:
// nested folders the person did not touch, which only still hold an earlier version of the raw data.
async function unsavedViolations(runner, top, base, files, selected) {
  const entries = await statusEntries(runner, top)
  if (!entries) {
    throw new Error('The changed files could not be read.')
  }
  const found = []
  const behind = []
  const touched = entries.filter(({ path }) => rawAt(files, path) && isSelected(selected, path))
  const changed = await reallyChanged(runner, top, touched)
  // A change that is being undone: the raw file itself, on disk and (git-annex stages a restored file itself) in the
  // index exactly the raw data's version.
  const itself = ({ path }) => files.get(fold(path))?.path === path && !files.get(fold(path)).nested
  const { adjusted } = await checkedOut(runner, top)
  const staged = new Set(changed.some((entry) => entry.staged && itself(entry)) ? await stagedDiffering(runner, top, base, adjusted) : [])
  const undoing = (entry) => itself(entry) && !(entry.staged && staged.has(entry.path))
  const restored = await asInRaw(runner, top, base, changed.filter(undoing).map(({ path }) => path), adjusted)
  for (const { path, nested, staged, flags } of changed.filter((entry) => !(undoing(entry) && restored.has(entry.path)))) {
    const unchanged = nested && !staged && flags === 'SC..' && await isBehind(runner, top, base, path)
    ;(unchanged ? behind : found).push(rawAt(files, path))
  }
  // What git does not list: files lying in a nested folder that is not installed, and what a folder's settings hide.
  for (const { path, nested } of files.values()) {
    const dir = join(top, path)
    if (!nested || !isSelected(selected, path) || found.includes(path)) {
      continue
    }
    const installed = await lstat(join(dir, '.git')).catch(() => null)
    const changed = installed
      ? await holdsDatasets(dir) && !(await innerUntouched(runner, dir))
      : (await lstat(dir).catch(() => null))?.isDirectory() && !(await isEmptyFolder(dir))
    if (changed) {
      found.push(path)
    }
  }
  return { changed: found, behind }
}

// Raw files that were changed, deleted or replaced between `base` and `tip`.
const committedViolations = async (runner, repo, files, base, tip) =>
  (await names(runner, repo, '--diff-filter=DMT', base, tip)).filter((path) => files.has(fold(path)))

const tidy = (paths) => [...new Set(paths)].sort()

async function topOf(runner, repo) {
  return (await must(runner, repo, 'rev-parse', '--show-toplevel')).replace(/\r?\n$/, '')
}

// The branch underneath, also on an adjusted one; 'HEAD' on none.
async function checkedOut(runner, repo) {
  const head = await gitIn(runner, repo)('symbolic-ref', '-q', 'HEAD')
  const ref = head.failed ? 'HEAD' : head.stdout.trim()
  const base = ADJUSTED_BRANCH_PATTERN.exec(ref.replace(/^refs\/heads\//, ''))?.[1]
  return base ? { tip: `refs/heads/${base}`, adjusted: true } : { tip: ref, adjusted: false }
}

// Every file that belongs to the raw data and is changed, deleted or replaced here, saved or not; also whatever is
// new or changed inside its nested folders. Throws if that cannot be told.
// behind: false leaves out nested folders that only still hold an earlier version of the raw data.
export async function rawViolations(runner, repo, rawBranch, { behind = true } = {}) {
  const top = await topOf(runner, repo)
  const { tip, adjusted } = await checkedOut(runner, top)
  const base = await rawBase(runner, top, tip, await rawRefs(runner, top, rawBranch))
  const files = await addRawFiles(new Map(), runner, top, base)
  const unsaved = await unsavedViolations(runner, top, base, files, null)
  const found = [...await committedViolations(runner, top, files, base, tip), ...unsaved.changed, ...(behind ? unsaved.behind : [])]
  if (adjusted) {
    // Saves made by hand on the adjusted branch have not reached the branch underneath yet.
    const own = (await must(runner, top, 'rev-list', '-1', '--grep=^git-annex adjusted branch$', 'HEAD')).trim()
    found.push(...(own ? await committedViolations(runner, top, files, own, 'HEAD') : []))
  }
  return tidy(found)
}

// Up to five names, and how many more.
export const listed = (paths) => `${paths.slice(0, 5).join(', ')}${paths.length > 5 ? ` and ${paths.length - 5} more` : ''}`
const readOnly = (paths) => {
  const found = tidy(paths)
  return found.length === 0 ? null : { code: 'RAW_IS_READ_ONLY', message: `The raw data is read-only here: ${listed(found)}. Change it in the raw data folder.` }
}
const notCurrent = (paths) => {
  const found = tidy(paths)
  const one = found.length === 1
  return found.length === 0
    ? null
    : { code: 'RAW_NOT_CURRENT', message: `${listed(found)} ${one ? 'is' : 'are'} not at the raw data's version yet. Get new raw data first.` }
}
// Nested folders the raw data recorded and records no longer, participants taken out for one. git leaves such a folder
// in the analysis folder, where the next save would make it the analysis's own and Send would upload it.
async function removedFromRaw(runner, top, rawBranch, base, files) {
  const own = `refs/heads/${rawBranch}` // still holds what a rewritten raw history no longer says
  const history = await must(runner, top, 'log', '-m', '--format=', '--raw', '-z', '--no-abbrev', '--no-renames',
    '--ignore-submodules=none', '--end-of-options', base, ...(await exists(gitIn(runner, top), own) ? [own] : []), '--')
  const ever = [...history.matchAll(/:(\d{6}) (\d{6}) [0-9a-f]+ [0-9a-f]+ [ADT]\0([^\0]+)/g)]
    .filter(([, before, after]) => before === '160000' || after === '160000').map(([, , , path]) => path)
  return [...new Set(ever)].filter((path) => rawUnder(files, path).length === 0)
}

const within = (path, folder) => fold(path) === fold(folder) || fold(path).startsWith(`${fold(folder)}/`)
const gone = (paths) => {
  const found = tidy(paths)
  const [is, it] = found.length === 1 ? ['is', 'it'] : ['are', 'they']
  return found.length === 0
    ? null
    : { code: 'REMOVED_FROM_RAW', message: `${listed(found)} ${is} no longer in the raw data, so ${it} cannot be saved or sent. Move ${found.length === 1 ? 'it' : 'them'} out of this project folder, or save only your other files.` }
}
const notSentGone = (paths) => {
  const found = tidy(paths)
  const [is, it] = found.length === 1 ? ['is', 'it'] : ['are', 'them']
  return {
    code: 'REMOVED_FROM_RAW',
    message: `Not sent: ${listed(found)} ${is} no longer in the raw data but saved in this analysis. Ask whoever looks after the project to take ${it} out before sending.`
  }
}

// Which of those folders are still here with something in them.
export async function leftFromRaw(runner, repo, rawBranch) {
  const top = await topOf(runner, repo)
  const base = await rawBase(runner, top, (await checkedOut(runner, top)).tip, await rawRefs(runner, top, rawBranch))
  const removed = await removedFromRaw(runner, top, rawBranch, base, await addRawFiles(new Map(), runner, top, base))
  const found = []
  for (const path of removed) {
    if ((await lstat(join(top, path)).catch(() => null)) && !(await isEmptyFolder(join(top, path)))) {
      found.push(path)
    }
  }
  return found
}

const STAYS = { code: 'ANALYSIS_STAYS', message: 'This folder is for one analysis and stays on it. Open the raw data folder or another analysis instead.' }
const noMerge = (message) => ({ code: 'ANALYSIS_NO_MERGE', message })

// The commands that write files or commit them.
export const WRITES = new Set(['save', 'run', 'createSubdataset', 'nestSubdataset', 'nestSubdatasets', 'unlock', 'restoreFileFromCommit', 'finishMerge', 'addIgnorePatterns'])
const IN_ANALYSIS = new Set([...WRITES, ...LEAVES_BRANCH, 'merge', 'update'])

// What git-annex's link, or its pointer file, stands for; null for anything else, also for text that only mentions it.
const LINK = /^(?:\.\.\/)*\.git\/(?:modules\/[^\n]+?\/)?annex\/objects\/(?:[^/\n]+\/)*([^/\n]+)$/
const POINTER = /^\/annex\/objects\/([^/\n]+)\n?$/
const annexKey = (mode, text) => (mode === '120000' ? LINK : POINTER).exec(text ?? '')?.[1] ?? null

// Where the index does not hold what `commit` holds (changed, deleted, other type). An adjusted branch holds annexed
// files unlocked: a pointer file standing for the same content as the commit's link is no difference there.
const stagedDiffering = (runner, top, commit, adjusted) => rawDiffering(runner, top, adjusted, '--cached', '--diff-filter=DMT', commit)

// The same between whatever `diff` compares.
async function rawDiffering(runner, top, adjusted, ...diff) {
  const listed = (await must(runner, top, 'diff', '--raw', '-z', '--no-abbrev', '--no-renames', '--ignore-submodules=none', ...diff, '--')).split('\0')
  const changes = []
  for (let i = 0; i + 1 < listed.length; i += 2) {
    const [modeBefore, modeAfter, before, after, status] = listed[i].slice(1).split(' ')
    changes.push({ path: listed[i + 1], modeBefore, modeAfter, before, after, retyped: status === 'T' })
  }
  const retyped = adjusted ? changes.filter((change) => change.retyped) : []
  const texts = await smallBlobs(runner, top, retyped.flatMap(({ before, after }) => [before, after]))
  const same = new Set(retyped.filter(({ modeBefore, modeAfter, before, after }) => {
    const key = annexKey(modeBefore, texts.get(before))
    return key !== null && key === annexKey(modeAfter, texts.get(after))
  }))
  return changes.filter((change) => !same.has(change)).map(({ path }) => path)
}

// The text of each of these blobs, read in two git calls; only small ones can be links or pointers.
async function smallBlobs(runner, top, blobs) {
  const texts = new Map()
  if (blobs.length === 0) {
    return texts
  }
  const lines = (values) => values.map((value) => `${value}\n`).join('')
  const read = (args, values) => runner.run('git', ['-C', top, ...args], { timeoutMs: WRITE_TIMEOUT_MS, input: lines(values), encoding: 'latin1' })
  const check = await read(['cat-file', '--batch-check'], [...new Set(blobs)])
  const sizes = new Map([...(check.failed ? '' : check.stdout).matchAll(/^([0-9a-f]+) blob (\d+)\r?$/gm)].map((m) => [m[1], Number(m[2])]))
  const small = [...sizes.keys()].filter((blob) => sizes.get(blob) <= LABEL_MAX_BYTES)
  const shown = small.length > 0 ? await read(['cat-file', '--batch'], small) : null
  let at = 0
  for (const blob of shown && !shown.failed ? small : []) {
    const header = `${blob} blob ${sizes.get(blob)}\n`
    if (!shown.stdout.startsWith(header, at)) {
      break
    }
    at += header.length
    texts.set(blob, shown.stdout.slice(at, at + sizes.get(blob)))
    at += sizes.get(blob) + 1
  }
  return texts
}

const isAncestor = async (runner, repo, commit, ref) => !(await gitIn(runner, repo)('merge-base', '--is-ancestor', commit, ref)).failed
const partOfAny = async (runner, repo, commit, refs) => (await Promise.all(refs.map((ref) => isAncestor(runner, repo, commit, ref)))).includes(true)

// This analysis as others have it: on a server, or in git-annex's synced branches.
async function ownCopies(runner, top, current) {
  const listed = await must(runner, top, 'for-each-ref', '--format=%(refname)', 'refs/remotes', 'refs/heads/synced')
  const names = [current, `synced/${current}`]
  return listed.split(/\r?\n/).filter((ref) => ref === `refs/heads/synced/${current}` || names.includes(/^refs\/remotes\/[^/]+\/(.+)$/.exec(ref)?.[1]))
}

export const MAIN_ANALYSIS = 'analysis/main'

// Is `commit` the sent state of another analysis, with a label that says so?
async function isAnalysisTip(runner, top, commit) {
  const listed = await must(runner, top, 'for-each-ref', '--format=%(refname)', `--points-at=${commit}`, 'refs/remotes/origin')
  for (const ref of listed.split(/\r?\n/).filter(Boolean)) {
    const name = ref.slice('refs/remotes/origin/'.length)
    if (name === MAIN_ANALYSIS || !isAnalysisBranchName(name)) continue
    const shown = await gitIn(runner, top)('show', `${ref}:${LABEL_FILE}`)
    if (!shown.failed && parseLabel(shown.stdout, name)) return true
  }
  return false
}

// Brings the sent saves of one analysis into the main analysis. The folder is the main analysis's own copy.
// Refuses without a change when anything is in doubt; the same file changed on both sides is left to the person.
// ponytail: not yet on adjusted branches (Windows); refused there until that path has its own real-annex test.
export async function bringInAnalysis(runner, repo, { name }) {
  const git = gitIn(runner, repo)
  const info = await analysisInfo(runner, repo)
  const own = await git('config', '--local', '--get', 'worldline.rawfolder')
  if (info.current !== MAIN_ANALYSIS || info.kind !== 'analysis' || own.failed) {
    return refuse('Open the main analysis first: only it takes other analyses in.')
  }
  if ((await checkedOut(runner, repo)).adjusted) {
    return refuse('Bringing in an analysis does not work on Windows folders yet.')
  }
  if ((await must(runner, repo, 'status', '--porcelain')).trim() !== '') {
    return refuse('Save your changes here first.')
  }
  const open = await unfinished(git, repo)
  if (!open?.heads || open.heads.length > 0 || open.picks?.length !== 0) {
    return refuse('Finish or cancel the open merge first.')
  }
  if ((await git('fetch', '--quiet', '--no-tags', '--no-recurse-submodules', 'origin')).failed) {
    return refuse('The original folder could not be read.')
  }
  const ref = `refs/remotes/origin/${name}`
  const tip = isAnalysisBranchName(name) ? await git('rev-parse', '--verify', '-q', '--end-of-options', `${ref}^{commit}`) : null
  if (!tip || tip.failed || !(await isAnalysisTip(runner, repo, tip.stdout.trim()))) {
    return refuse('This is not an analysis that has been sent.')
  }
  const base = await rawBase(runner, repo, ref, await rawRefs(runner, repo, info.rawBranch))
  const incoming = new Set(await names(runner, repo, `HEAD...${ref}`))
  const files = await addRawFiles(new Map(), runner, repo, base)
  if ((await committedViolations(runner, repo, files, base, ref)).some((path) => incoming.has(path))) {
    return refuse('This analysis changed the raw data, so it cannot be brought in.')
  }
  const merged = await git('merge', '--no-ff', '--no-commit', '--quiet', ref)
  if ((await git('rev-parse', '-q', '--verify', 'MERGE_HEAD')).failed) {
    return merged.failed ? refuse('The analysis could not be brought in.') : { ok: true, conflicts: [] }
  }
  // Every analysis carries its own label under one name: ours stays.
  await must(runner, repo, 'checkout', 'HEAD', '--', LABEL_FILE)
  const conflicts = await names(runner, repo, '--diff-filter=U')
  if (conflicts.length === 0) {
    await must(runner, repo, 'commit', '--quiet', '-m', `Bring in ${name}`)
  }
  return { ok: true, conflicts }
}

// Finishing commits the index. Only these merges may be finished: new raw data, this analysis's own other copy, and,
// in the main analysis, another analysis.
async function finishRefusal(runner, top, heads, refs, current) {
  const tip = `refs/heads/${current}`
  const staged = await names(runner, top, '--cached', 'HEAD')
  if (heads.length === 0) {
    const files = await addRawFiles(new Map(), runner, top, await rawBase(runner, top, tip, refs))
    return readOnly(staged.map((path) => rawAt(files, path)).filter(Boolean))
  }
  const [{ ref: head }] = heads
  const raw = heads.length === 1 && await partOfAny(runner, top, head, refs)
  const brought = !raw && heads.length === 1 && current === MAIN_ANALYSIS && await isAnalysisTip(runner, top, head)
  if (!raw && !brought && !(heads.length === 1 && await partOfAny(runner, top, head, await ownCopies(runner, top, current)))) {
    return noMerge('Only new raw data or this analysis itself can be merged here. Cancel this merge.')
  }
  if (brought && staged.includes(LABEL_FILE)) {
    return noMerge('The label of the main analysis must stay as it is. Cancel this merge.')
  }
  const { adjusted } = await checkedOut(runner, top)
  const base = await rawBase(runner, top, tip, raw ? [head] : refs)
  if (raw) {
    // What the new raw data brings stays exactly as the raw data has it.
    const files = await addRawFiles(await addRawFiles(new Map(), runner, top, base), runner, top, head)
    const differs = new Set(await stagedDiffering(runner, top, head, adjusted))
    const committed = [...staged, ...await names(runner, top, base, head)]
    return readOnly(committed.filter((path) => differs.has(path) && files.has(fold(path))))
  }
  // The own copy: all raw data must end up as in the newest raw version either side holds.
  const theirs = await rawBase(runner, top, head, refs)
  const newest = await isAncestor(runner, top, base, theirs) ? theirs : await isAncestor(runner, top, theirs, base) ? base : null
  if (!newest) {
    return cannotTell('The two sides hold different versions of the raw data.')
  }
  const files = await addRawFiles(new Map(), runner, top, newest)
  return readOnly((await stagedDiffering(runner, top, newest, adjusted)).filter((path) => files.has(fold(path))))
}

// What a command would do to the raw data in the analysis folder `top`. prefix: where in it the command runs.
async function analysisFolderRefusal(runner, commandName, request, { top, prefix, info }) {
  if (LEAVES_BRANCH.has(commandName)) {
    return STAYS
  }
  if (commandName === 'merge') {
    return noMerge('Branches are not merged in an analysis folder. Only new raw data can be brought in.')
  }
  const refs = await rawRefs(runner, top, info.rawBranch)
  const tip = `refs/heads/${info.current}`

  if (commandName === 'update') {
    if (!Array.isArray(request.incoming)) {
      return cannotTell('What would be brought in could not be looked up.')
    }
    // New raw data may come with it; a change to raw files that the raw data does not have may not.
    const found = []
    for (const { ref } of request.incoming) {
      const base = await rawBase(runner, top, ref, refs)
      const files = await addRawFiles(new Map(), runner, top, base)
      const incoming = new Set(await names(runner, top, `HEAD...${ref}`))
      found.push(...(await committedViolations(runner, top, files, base, ref)).filter((path) => incoming.has(path)))
    }
    return readOnly(found)
  }

  const open = CONCLUDES_MERGE.has(commandName) || commandName === 'finishMerge' ? await unfinished(gitIn(runner, top), top) : null
  if (open && !open.heads) {
    return cannotTell('Whether a merge is open could not be read.')
  }
  if (commandName === 'finishMerge') {
    return finishRefusal(runner, top, open.heads, refs, info.current)
  }
  if (open?.heads.length > 0) {
    return noMerge('A merge is unfinished here. Finish the merge or cancel it first.')
  }

  const base = await rawBase(runner, top, tip, refs)
  const files = await addRawFiles(new Map(), runner, top, base)
  const removed = await removedFromRaw(runner, top, info.rawBranch, base, files)
  // What saving `selected` would take from folders that left the raw data. Run saves whatever there is.
  const savesRemoved = async (selected) => {
    if (removed.length === 0) {
      return null
    }
    const entries = await statusEntries(runner, top)
    if (!entries) {
      throw new Error('The changed files could not be read.')
    }
    const saved = entries.filter(({ mode, path }) => mode !== '000000' && isSelected(selected, path))
    return gone(removed.filter((folder) => saved.some(({ path }) => overlaps(folder, path))))
  }
  if (commandName === 'save') {
    const given = request.paths ?? []
    const selected = given.length > 0 ? place(prefix, given) : null
    const refusal = await savesRemoved(selected)
    if (refusal) {
      return refusal
    }
    const { changed, behind } = await unsavedViolations(runner, top, base, files, selected)
    return readOnly(changed) ?? notCurrent(behind)
  }
  if (commandName === 'restoreFileFromCommit') {
    // Putting a raw file back to exactly the raw data's version is how a change to it is undone.
    const placed = place(prefix, request.paths)
    if (!placed) {
      return cannotTell('Name files from inside the project folder, not with a full path.')
    }
    const { adjusted } = await checkedOut(runner, top)
    const differs = new Set((await rawDiffering(runner, top, adjusted, '--end-of-options', base, request.commitHash)).map(fold))
    return readOnly(placed.flatMap((path) => rawUnder(files, path))
      .filter((path) => files.get(fold(path)).nested || differs.has(fold(path))))
  }
  const targets = {
    run: request.outputs ?? [],
    createSubdataset: [request.relativePath],
    nestSubdataset: [request.relativePath],
    nestSubdatasets: request.relativePaths,
    unlock: request.paths,
    addIgnorePatterns: request.paths // the .gitignore files it would write
  }[commandName]
  const placed = place(prefix, targets)
  if (!placed) {
    return cannotTell('Name files from inside the project folder, not with a full path.')
  }
  const taken = commandName === 'run'
    ? await savesRemoved(null)
    : gone(removed.filter((folder) => placed.some((path) => overlaps(folder, path))))
  if (taken) {
    return taken
  }
  const found = placed.flatMap((path) => commandName === 'run' ? rawMatching(files, path) : rawUnder(files, path))
  // Run also writes where it runs.
  const here = commandName === 'run' && prefix ? rawAt(files, prefix.replace(/\/$/, '')) : null
  return readOnly([...found, ...(here ? [here] : [])])
}

// Files that only an ignore list of the analysis hides: on the raw data they would be new files.
async function hiddenByAnalysis(runner, top, inRaw, differing) {
  const own = new Set(differing.filter((path) => posix.basename(path) === '.gitignore'))
  if (own.size === 0) {
    return []
  }
  const hidden = (await must(runner, top, 'ls-files', '-z', '--others', '--ignored', '--exclude-per-directory=.gitignore'))
    .split('\0').filter((path) => path && !IGNORED_FILE_NAMES.has(posix.basename(path)))
  if (hidden.length === 0) {
    return []
  }
  // Which rule hides each one: source, line, pattern, path.
  const result = await runner.run('git', ['--no-literal-pathspecs', '-C', top, 'check-ignore', '--no-index', '-v', '-z', '--stdin'],
    { timeoutMs: WRITE_TIMEOUT_MS, input: hidden.map((path) => `${path}\0`).join('') })
  const fields = result.failed ? [] : result.stdout.split('\0')
  const keptByRaw = new Set()
  for (let i = 0; i + 3 < fields.length; i += 4) {
    const source = slashed(fields[i])
    // A list the raw data has just like this, or one that is no part of any branch (.git/info/exclude).
    if (posix.basename(source) !== '.gitignore' || (inRaw.has(fold(source)) && !own.has(source))) {
      keptByRaw.add(fields[i + 3])
    }
  }
  return hidden.filter((path) => !keptByRaw.has(path))
}

// Leaving an analysis branch in the raw data folder: git keeps on disk whatever the raw branch does not hold, and
// the next save there would put it into the raw data.
async function leftBehind(runner, top, rawBranch, current) {
  const entries = await statusEntries(runner, top)
  if (!entries) {
    throw new Error('The changed files could not be read.')
  }
  const found = (await reallyChanged(runner, top, entries)).map(({ path }) => path)
  const tip = current === null ? 'HEAD' : `refs/heads/${current}`
  const raw = `refs/heads/${rawBranch}`
  // Nested result folders stay installed; a raw one the analysis saved something in keeps that version.
  const inRaw = await addRawFiles(new Map(), runner, top, raw)
  for (const { path, nested } of (await addRawFiles(new Map(), runner, top, tip)).values()) {
    const dir = join(top, path)
    if (!nested || !(await lstat(dir).catch(() => null))) {
      continue
    }
    const stays = inRaw.get(fold(path))?.nested
      ? await holdsDatasets(dir) && !(await innerUntouched(runner, dir)) // a raw one: hidden changes
      : !(await isEmptyFolder(dir))
    if (stays) {
      found.push(path)
    }
  }
  const base = await rawBase(runner, top, tip, await rawRefs(runner, top, rawBranch))
  const files = await addRawFiles(new Map(), runner, top, base)
  found.push(...(await committedViolations(runner, top, files, base, tip)).filter((path) => files.get(fold(path)).nested))
  found.push(...await hiddenByAnalysis(runner, top, inRaw, await names(runner, top, raw, tip)))
  const paths = tidy(found)
  return paths.length === 0
    ? null
    : { code: 'ANALYSIS_LEFTOVERS', message: `Not switched. These would stay in the raw data folder and the next save would put them into the raw data: ${listed(paths)}. Save your work first, or move these elsewhere.` }
}

// Only a folder made for one analysis says so; any other folder may go back to the raw data. Cannot tell: it says so.
const madeForAnalysis = async (git) => (await git('config', '--local', '--get', 'worldline.rawfolder')).exitCode !== 1

// A folder that is no analysis (any more) but stands on analysis work: switching a mark off must not turn its
// results into ordinary changes. The raw data branch itself is never meant.
async function lostMarkRefusal(runner, top, info) {
  if (info.current !== null && info.current === info.rawBranch) {
    return null
  }
  if (info.analyses.includes(info.current)) {
    return cannotTell(info.reason)
  }
  const git = gitIn(runner, top)
  const unsaved = (await git('rev-parse', '--verify', '-q', 'HEAD')).exitCode === 1 // nothing saved yet
  return !unsaved && (await addsLabel(git, 'HEAD', await rawRef(git, info.rawBranch)))
    ? cannotTell('This folder holds analysis work, but its branch is no longer marked as an analysis.')
    : null
}

// The way back to the raw data from any branch that holds analysis work, marked or not (any more).
async function switchBackRefusal(runner, top, info) {
  const git = gitIn(runner, top)
  if (info.kind === 'analysis') {
    return (await madeForAnalysis(git)) ? STAYS : leftBehind(runner, top, info.rawBranch, info.current)
  }
  return (await addsLabel(git, 'HEAD', await rawRef(git, info.rawBranch))) ? leftBehind(runner, top, info.rawBranch, info.current) : null
}

// Judged in the repository the command happens in and in every one around it.
async function readOnlyRefusal(runner, commandName, request) {
  if (!IN_ANALYSIS.has(commandName)) {
    return null
  }
  const around = await repositoriesAround(runner, request.projectPath)
  if (!around) {
    return cannotTell('The folder could not be read.')
  }
  try {
    for (const [depth, { root, inner }] of around.levels.entries()) {
      const info = await readInfo(runner, root)
      let refusal = null
      if (depth === 0 && commandName === 'switchBranch' && info.current !== info.rawBranch &&
        await isRawData(gitIn(runner, root), request.branchName, info.rawBranch)) {
        refusal = await switchBackRefusal(runner, root, info)
      } else if (info.kind !== 'analysis') {
        refusal = WRITES.has(commandName) ? await lostMarkRefusal(runner, root, info) : null
      } else if (depth === 0) {
        refusal = await analysisFolderRefusal(runner, commandName, request, { top: root, prefix: around.prefix, info })
      } else {
        // The command happens in a repository inside the analysis folder: not allowed in one of the raw data's.
        const refs = await rawRefs(runner, root, info.rawBranch)
        const base = await rawBase(runner, root, `refs/heads/${info.current}`, refs)
        const files = await addRawFiles(new Map(), runner, root, base)
        const at = inner.replace(/\/$/, '')
        const raw = rawAt(files, at)
        const left = WRITES.has(commandName)
          ? (await removedFromRaw(runner, root, info.rawBranch, base, files)).filter((folder) => within(at, folder))
          : []
        refusal = gone(left) ?? readOnly(raw ? [raw] : [])
      }
      if (refusal) {
        return refusal
      }
    }
  } catch (error) {
    return cannotTell(error.message)
  }
  return null
}

// "Create project" on a folder that is there already (`create --force`) makes it a repository of its own: not inside a
// project with analyses, where that would take raw or result files out of the project.
async function nestedProjectRefusal(runner, commandName, { targetPath }) {
  if (commandName !== 'createProject' || !(await lstat(targetPath).catch(() => null))) {
    return null
  }
  const around = await repositoriesAround(runner, targetPath)
  if (!around) {
    return cannotTell('The folder could not be read.')
  }
  for (const [depth, { root }] of around.levels.entries()) {
    if (depth === 0 && around.prefix === '') {
      continue // the folder's own repository: nothing is inside it yet
    }
    const info = await readInfo(runner, root)
    if (info.analyses.length > 0 || info.kind === 'unknown') {
      return { code: 'INSIDE_PROJECT_WITH_ANALYSES', message: 'This folder is part of a project that has analyses, so it cannot become a project of its own.' }
    }
  }
  return null
}

// Send and Run & record. Send is the backstop: whatever got past the checks above (saves made outside the app, a run
// that edited raw files) must not leave this computer into the raw data.

const SENDS = new Set(['push', 'pushTags'])
const NOT_SENT_COPY = 'Raw data is only changed in the raw data folder.'
const sendUnknown = (reason) => ({
  code: 'SEND_UNKNOWN',
  message: `Worldline cannot tell whether sending would change the raw data, so nothing was sent. ${reason}`
})
const rawChanged = (paths) => ({ code: 'RAW_CHANGED', message: `Not sent. Raw data was changed here: ${listed(tidy(paths))}. ${NOT_SENT_COPY}` })
const SEND_HISTORY = { code: 'ANALYSIS_INTO_RAW', message: 'Not sent: your unsent saves hold analysis results. They never go into the raw data.' }
const SEND_DERIVATIVES = { code: 'DERIVATIVES_IN_RAW', message: 'Not sent: your unsent saves put files into derivatives/, which does not belong in the raw data. Make results in an analysis.' }
const SEND_SETTINGS = {
  code: 'SEND_SETTINGS',
  message: 'Not sent: this project has its own list of what to send (git setting "remote push" or "mirror"), which could reach the raw data. Remove it, then try again.'
}

// The repositories around `folder` with what each is. involved: one has analyses, or that cannot be told.
async function sendLevels(runner, folder) {
  const around = await repositoriesAround(runner, folder)
  if (!around) {
    throw new Error('The folder could not be read.')
  }
  const levels = []
  for (const level of around.levels) {
    levels.push({ ...level, info: await readInfo(runner, level.root) })
  }
  return { levels, involved: levels.some(({ info }) => info.kind === 'unknown' || info.analyses.length > 0) }
}

// git would send other branches, or this one elsewhere, if the project says so.
async function assertPlainSendSettings(runner, repo) {
  const found = await gitIn(runner, repo)('config', '--get-regexp', '^remote\\..*\\.(push|mirror)$')
  if (found.exitCode !== 1) {
    if (found.failed) {
      throw new Error('The settings of this folder could not be read.')
    }
    throw Object.assign(new Error(SEND_SETTINGS.message), { refusal: SEND_SETTINGS })
  }
}

const exists = async (git, ref) => !(await git('rev-parse', '--verify', '-q', '--end-of-options', ref)).failed

// What git-annex may fold into `branch` while sending: its synced copy.
async function sendTips(git, branch) {
  const synced = `refs/heads/synced/${branch}`
  return [`refs/heads/${branch}`, ...(await exists(git, synced) ? [synced] : [])]
}

// git-annex's own commit under what was committed by hand on an adjusted branch (Windows); null on a plain branch.
async function adjustedBase(runner, top) {
  if (!(await checkedOut(runner, top)).adjusted) {
    return null
  }
  return (await must(runner, top, 'rev-list', '-1', '--grep=^git-annex adjusted branch$', 'HEAD')).trim() || null
}

const gitlinks = (listing) => [...listing.matchAll(/(?<=^|\0)160000 (?:commit )?[0-9a-f]+(?: \d)?\t([^\0]+)/g)].map(([, path]) => path)

// Does a nested dataset hold saves that no server has, and a server to send them to?
async function hasOwnSaves(runner, dir) {
  const git = gitIn(runner, dir)
  const servers = await git('config', '--get-regexp', '^remote\\..*\\.url$')
  if (servers.exitCode === 1) {
    return false
  }
  const { tip, adjusted } = await checkedOut(runner, dir)
  const own = adjusted && (await must(runner, dir, 'log', '-1', '--format=%s', 'HEAD')).trim() !== 'git-annex adjusted branch'
  return own || (await must(runner, dir, 'rev-list', '-1', tip, '--not', '--remotes')).trim() !== ''
}

// The dataset ids of the raw data: the project's own and those of its nested datasets.
async function rawIds(runner, top, refs) {
  const ids = new Set()
  for (const ref of refs) {
    for (const [blob, pattern] of [['.datalad/config', '^datalad\\.dataset\\.id$'], ['.gitmodules', '^submodule\\..*\\.datalad-id$']]) {
      const found = await gitIn(runner, top)('config', '--blob', `${ref}:${blob}`, '--get-regexp', pattern)
      for (const line of found.failed ? [] : found.stdout.split(/\r?\n/).filter(Boolean)) {
        ids.add(line.slice(line.lastIndexOf(' ') + 1))
      }
    }
  }
  return ids
}

// The installed nested folders of an analysis that are not raw data, checked all the way down; their paths from `top`.
// Throws {refusal} for one that must not be sent.
async function resultFolders(runner, top, info) {
  const refs = await rawRefs(runner, top, info.rawBranch)
  const files = new Map()
  for (const commit of [await rawBase(runner, top, `refs/heads/${info.current}`, refs), ...refs]) {
    await addRawFiles(files, runner, top, commit)
  }
  const ids = await rawIds(runner, top, refs)
  // Every version of a nested dataset the raw data has ever recorded: a folder that holds one is a copy of it.
  const history = await must(runner, top, 'log', '-m', '--format=', '--raw', '--no-abbrev', '--no-renames', '--ignore-submodules=none',
    '--end-of-options', ...refs, '--')
  const recorded = new Set([...history.matchAll(/^:\d+ 160000 [0-9a-f]+ ([0-9a-f]+) /gm)].map(([, version]) => version))
  const look = async (path, depth) => {
    if (depth > MAX_NESTED_DEPTH) {
      throw new Error('The nested folders are too deep to check.')
    }
    const parts = path.split('/')
    for (let length = 1; length <= parts.length; length += 1) {
      if ((await lstat(join(top, ...parts.slice(0, length))).catch(() => null))?.isSymbolicLink()) {
        throw new Error(`${path} is a link, not a folder of its own.`)
      }
    }
    const dir = join(top, path)
    if (!(await lstat(join(dir, '.git')).catch(() => null))) {
      return false // not installed: nothing is sent from it
    }
    await assertPlainSendSettings(runner, dir)
    const id = await gitIn(runner, dir)('config', '-f', '.datalad/config', '--get', 'datalad.dataset.id')
    const copy = (!id.failed && ids.has(id.stdout.trim())) ||
      (await must(runner, dir, 'rev-list', (await checkedOut(runner, dir)).tip)).split(/\r?\n/).some((version) => recorded.has(version))
    if (copy && await hasOwnSaves(runner, dir)) {
      const message = `Not sent: ${path} is a copy of raw data with its own saves. ${NOT_SENT_COPY}`
      throw Object.assign(new Error(message), { refusal: { code: 'RAW_CHANGED', message } })
    }
    for (const inner of gitlinks(await must(runner, dir, 'ls-files', '-s', '-z'))) {
      await look(`${path}/${inner}`, depth + 1)
    }
    return true
  }
  const found = []
  // From the index, like the trust check: what that never looked at is not sent.
  for (const path of gitlinks(await must(runner, top, 'ls-files', '-s', '-z'))) {
    if (!rawAt(files, path) && await look(path, 0)) {
      found.push(path)
    }
  }
  return found
}

// Folders that left the raw data and are part of what would be sent: recorded now, staged, or in a save on the way.
async function sendsRemoved(runner, top, info, refs, tips) {
  const base = await rawBase(runner, top, `refs/heads/${info.current}`, refs)
  const removed = await removedFromRaw(runner, top, info.rawBranch, base, await addRawFiles(new Map(), runner, top, base))
  if (removed.length === 0) {
    return []
  }
  const sent = await names(runner, top, '--cached', '--diff-filter=d', 'HEAD')
  for (const tip of tips) {
    sent.push(...(await must(runner, top, 'ls-tree', '-r', '-z', '--name-only', '--full-tree', tip)).split('\0'))
  }
  // Merges are not listed: what they bring from the raw data is not the analysis's own.
  sent.push(...(await must(runner, top, 'log', '-z', '--format=', '--name-only', '--no-renames', '--diff-filter=d',
    '--ignore-submodules=none', '--end-of-options', ...tips, ...refs.map((ref) => `^${ref}`), '--')).split('\0'))
  const found = sent.map((path) => path.replace(/^\n+/, ''))
  return removed.filter((folder) => found.some((path) => path && within(path, folder)))
}

// Sending from an analysis folder: no raw file may differ from the raw data. {refusal}, or how to send.
async function checkAnalysisSend(runner, commandName, request, { root, info }) {
  await assertPlainSendSettings(runner, root)
  // A raw subject that is only behind is not sent and changes nothing on the server.
  const violations = await rawViolations(runner, root, info.rawBranch, { behind: false })
  const refs = await rawRefs(runner, root, info.rawBranch)
  const others = commandName === 'pushTags'
    ? request.tagNames.map((name) => `refs/tags/${name}^{commit}`)
    : (await sendTips(gitIn(runner, root), info.current)).slice(1)
  for (const tip of others) {
    const base = await rawBase(runner, root, tip, refs)
    violations.push(...await committedViolations(runner, root, await addRawFiles(new Map(), runner, root, base), base, tip))
  }
  if (violations.length > 0) {
    return { refusal: rawChanged(violations) }
  }
  const taken = await sendsRemoved(runner, root, info, refs, commandName === 'pushTags' ? others : [`refs/heads/${info.current}`, ...others, 'HEAD'])
  if (taken.length > 0) {
    return { refusal: notSentGone(taken) }
  }
  return { top: root, results: await resultFolders(runner, root, info) }
}

// What a send would add that the server's side does not have, as the arguments of one or more diffs; [] for nothing.
// A file counts only if every one of them shows it. server: that server's raw data, if it has it.
async function unsentDiffs(runner, root, info, tip, server) {
  if (server) {
    return [[`${server}...${tip}`]]
  }
  // That server has no raw data yet: measure from what any server has.
  const listed = (await must(runner, root, 'rev-list', '--boundary', '--not', '--remotes', '--not', '--end-of-options', tip))
    .split(/\r?\n/).filter(Boolean)
  if (listed.length === 0) {
    return []
  }
  const bases = listed.filter((line) => line.startsWith('-')).map((line) => line.slice(1))
  if (bases.length === 0) {
    // No server has any of it: measure from where the analyses began.
    const git = gitIn(runner, root)
    const analyses = []
    for (const name of info.analyses) {
      analyses.push(await exists(git, `refs/heads/${name}`) ? `refs/heads/${name}` : `refs/remotes/origin/${name}`)
    }
    const began = await git('merge-base', '--octopus', '--end-of-options', tip, ...analyses)
    if (began.failed && began.exitCode !== 1) {
      throw new Error('The history of this branch could not be read.')
    }
    bases.push(began.failed
      ? EMPTY_TREE[(await must(runner, root, 'rev-parse', '--verify', '--end-of-options', tip)).trim().length]
      : began.stdout.trim())
  }
  return bases.map((base) => [base, tip])
}

// Sending from the raw data (or any other branch) of a project with analyses: judged by what the server does not have.
async function rawSendRefusal(runner, commandName, request, { root, info }) {
  await assertPlainSendSettings(runner, root)
  const git = gitIn(runner, root)
  let remote = request.remoteName
  if (!remote) {
    const configured = await git('config', '--get', `branch.${info.current}.remote`)
    remote = configured.failed ? null : configured.stdout.trim()
  }
  if (remote && /[*?[]/.test(remote)) {
    return sendUnknown('This server name cannot be used.')
  }
  const there = remote && `refs/remotes/${remote}/${info.rawBranch}`
  const server = there && await exists(git, there) ? there : null
  const tags = commandName === 'pushTags'
  // A version brings only what no branch on that server has; a Send, what the server's raw data does not have.
  const exclude = tags ? ['--not', `--remotes=${remote}`, '--not'] : []
  const ranges = tags
    ? request.tagNames.map((name) => ({ tip: `refs/tags/${name}^{commit}`, from: server }))
    : (await sendTips(git, info.current)).map((tip) => ({ tip, from: server }))
  const own = tags ? null : await adjustedBase(runner, root)
  if (own) {
    ranges.push({ tip: 'HEAD', from: own })
  }
  const dataset = await isDatasetProject(runner, root)
  for (const { tip, from } of ranges) {
    if (tags && (await must(runner, root, 'rev-list', '-1', ...exclude, '--end-of-options', tip)).trim() === '') {
      continue
    }
    const log = await must(runner, root, '--no-literal-pathspecs', 'log', '--full-history', '-1', '--format=%H', ...exclude,
      '--end-of-options', tip, ...(!tags && from ? [`^${from}`] : []), '--', `:(top,literal)${LABEL_FILE}`)
    if (log.trim()) {
      return SEND_HISTORY
    }
    if (!dataset) {
      continue
    }
    let added = null
    for (const diff of await unsentDiffs(runner, root, info, tip, from)) {
      const found = (await must(runner, root, '--no-literal-pathspecs', 'diff', '--name-only', '-z', '--no-renames', '--diff-filter=d',
        '--ignore-submodules=none', '--end-of-options', ...diff, '--', ':(top,icase)derivatives')).split('\0').filter(Boolean)
      added = added ? added.filter((path) => found.includes(path)) : found
    }
    if (added?.length > 0) {
      return SEND_DERIVATIVES
    }
  }
  // `push -r` also sends what a nested folder under derivatives/ holds, recorded in the project or not.
  for (const path of dataset && !tags ? gitlinks(await must(runner, root, 'ls-files', '-s', '-z')) : []) {
    const dir = join(root, path)
    if (inDerivatives(path) && await lstat(join(dir, '.git')).catch(() => null) && await hasOwnSaves(runner, dir)) {
      return SEND_DERIVATIVES
    }
  }
  return null
}

// The check in front of every send, judged in the repository that is sent and in every one around it, once, so that
// what was checked is what is sent. null: no analyses, send as ever. {refusal}: send nothing. {results: null}: `push
// -r` of the whole project; {top, results}: an analysis, then each result folder on its own.
export async function checkSend(runner, commandName, request) {
  try {
    const { levels, involved } = await sendLevels(runner, request.projectPath)
    if (!involved) {
      return null
    }
    let plan = { results: null }
    for (const [depth, level] of levels.entries()) {
      const { root, inner, info } = level
      let refusal = null
      if (info.kind === 'unknown') {
        refusal = sendUnknown(info.reason)
      } else if (info.analyses.length === 0) {
        continue
      } else if (depth === 0 && info.kind === 'analysis') {
        const checked = await checkAnalysisSend(runner, commandName, request, level)
        refusal = checked.refusal
        plan = checked
      } else if (depth === 0) {
        refusal = await rawSendRefusal(runner, commandName, request, level)
      } else if (info.kind === 'analysis') {
        // A folder inside an analysis, sent on its own: not one of the raw data's, nor holding a copy of it with saves.
        const refs = await rawRefs(runner, root, info.rawBranch)
        const base = await rawBase(runner, root, `refs/heads/${info.current}`, refs)
        const files = await addRawFiles(new Map(), runner, root, base)
        const at = inner.replace(/\/$/, '')
        const raw = rawAt(files, at)
        const left = (await removedFromRaw(runner, root, info.rawBranch, base, files)).filter((folder) => within(at, folder))
        refusal = left.length > 0 ? notSentGone(left) : raw ? rawChanged([raw]) : null
        if (!refusal) {
          await resultFolders(runner, root, info)
        }
      } else if (inDerivatives(inner) && await isDatasetProject(runner, root)) {
        refusal = SEND_DERIVATIVES
      }
      if (refusal) {
        return { refusal }
      }
    }
    return plan
  } catch (error) {
    return { refusal: error.refusal ?? sendUnknown(error.message) }
  }
}

// Is this folder, or one around it, an analysis? Cannot tell: yes.
export async function inAnalysis(runner, folder) {
  try {
    return (await sendLevels(runner, folder)).levels.some(({ info }) => info.kind === 'analysis' || info.kind === 'unknown')
  } catch {
    return true
  }
}

// Is this folder, or one around it, certainly an analysis? Cannot tell: no. Only for skipping the data check at Send,
// where not knowing must never let data through unchecked (the adapter's own check still refuses 'unknown').
export async function inAnalysisFolder(runner, folder) {
  try {
    return (await sendLevels(runner, folder)).levels.some(({ info }) => info.kind === 'analysis')
  } catch {
    return false
  }
}

// Run & record cannot be checked before it commits. Call before the run; the returned function, after it, gives the
// warning to show, or null.
export async function watchRun(runner, projectPath) {
  const checks = []
  const unchecked = 'Worldline could not check whether this run changed the raw data. Send checks again.'
  let levels
  try {
    ({ levels } = await sendLevels(runner, projectPath))
  } catch {
    return async () => null // not known to have analyses; Send checks
  }
  try {
    for (const [depth, { root, info }] of levels.entries()) {
      if (info.kind === 'analysis') {
        checks.push(async () => {
          const found = await rawViolations(runner, root, info.rawBranch, { behind: false })
          return found.length === 0 ? null : `This run changed raw data (${listed(found)}). It cannot be sent. Undo it in History.`
        })
      } else if (depth === 0 && info.analyses.length > 0 && await keepsDerivativesOut(runner, root)) {
        const before = (await must(runner, root, 'rev-parse', '--verify', 'HEAD')).trim()
        checks.push(async () => {
          const added = await must(runner, root, '--no-literal-pathspecs', 'diff', '--name-only', '--no-renames', '--diff-filter=d',
            '--ignore-submodules=none', before, 'HEAD', '--', ':(top,icase)derivatives')
          return added.trim() === ''
            ? null
            : 'This run put files into derivatives/, which does not belong in the raw data. It cannot be sent. Undo it in History.'
        })
      }
    }
  } catch {
    return async () => unchecked
  }
  return async () => {
    try {
      for (const check of checks) {
        const warning = await check()
        if (warning) {
          return warning
        }
      }
      return null
    } catch {
      return unchecked
    }
  }
}

// The single gate every command of the app passes: null to go ahead, else {code, message}.
// For 'update' the adapter says what would be merged: request.incoming, as [{ref: commit id, name: full refname}].
export async function analysisRefusal(runner, commandName, request) {
  return (await closedRefusal(runner, commandName, request)) ??
    (await historyRefusal(runner, commandName, request)) ??
    (await readOnlyRefusal(runner, commandName, request)) ??
    (await nestedProjectRefusal(runner, commandName, request)) ??
    derivativesRefusal(runner, commandName, request)
}

// Whether the command would carry analysis history into the raw data.
async function historyRefusal(runner, commandName, request) {
  if (!GUARDED.has(commandName)) {
    return null
  }
  const repo = request.projectPath
  const git = gitIn(runner, repo)
  const concludes = CONCLUDES_MERGE.has(commandName) || commandName === 'finishMerge'
  const waiting = concludes ? await waitingOnAdjusted(runner, repo) : null
  if (waiting) {
    return waiting
  }
  const open = concludes || LEAVES_BRANCH.has(commandName) ? await unfinished(git, repo) : null
  let incoming = concludes ? open.heads : undefined
  const picking = open !== null && open.picks?.length !== 0
  const anythingOpen = picking || (open !== null && open.heads?.length !== 0)
  if ((CONCLUDES_MERGE.has(commandName) && !anythingOpen) || (commandName === 'createBranch' && !anythingOpen)) {
    return null // nothing to conclude, and a new branch from here changes no file
  }

  const info = await readInfo(runner, repo)
  if (LEAVES_BRANCH.has(commandName) && anythingOpen && await analysisInvolved(git, info, open)) {
    return cannotTell('A merge, cherry-pick or revert is unfinished in this folder. Finish or cancel it first.')
  }
  if (commandName === 'createBranch') {
    return null
  }
  // Going back to the raw data stays possible when the rest cannot be told and when it already holds analysis work:
  // that adds nothing to it. Judged first, also from an analysis: an adjusted form of it can hold more, which
  // git-annex would then copy into the raw data.
  if (commandName === 'switchBranch' && await isRawData(git, request.branchName, info.rawBranch)) {
    const more = await addsLabel(git, `refs/heads/${request.branchName}`, await rawRef(git, info.rawBranch))
    return more ? INTO_RAW : null
  }
  if (info.kind === 'unknown') {
    return cannotTell(info.reason)
  }
  if (concludes && picking && info.analyses.length > 0) {
    return cannotTell('A cherry-pick or revert is unfinished in this folder.')
  }
  if (info.kind === 'analysis' || (concludes && incoming?.length === 0)) {
    return null
  }
  const raw = await rawRef(git, info.rawBranch)
  if (raw && await touchesLabel(git, raw)) {
    return cannotTell('The raw data already holds analysis work.')
  }

  if (commandName === 'merge') {
    incoming = await targets(git, request.branchName, { checkout: false })
  } else if (commandName === 'switchBranch' || commandName === 'createBranchAt') {
    incoming = await targets(git, commandName === 'switchBranch' ? request.branchName : request.startPoint, { checkout: true })
  } else if (commandName === 'restoreFileFromCommit') {
    incoming = await targets(git, request.commitHash, { checkout: false })
  } else if (commandName === 'update') {
    incoming = Array.isArray(request.incoming) ? request.incoming : null
  }
  if (!incoming) {
    return cannotTell('What was chosen could not be looked up. Choose a branch or save point from the list.')
  }

  // A mark known only from the server is not in the local history yet. Any case: Windows keeps one file for both.
  const analyses = new Set(info.analyses.map((name) => name.toLowerCase()))
  for (const { ref, name } of incoming) {
    const branch = /^refs\/(?:heads|remotes\/[^/]+)\/(.+)$/.exec(name ?? '')?.[1]
    if ((branch && analyses.has(baseBranch(branch).toLowerCase())) || await addsLabel(git, ref, raw)) {
      return INTO_RAW
    }
  }
  return null
}

// Marking and starting analyses. Nothing is switched and no file or index of the open folder is touched: the label
// is committed through an index of its own.

const refuse = (reason) => ({ ok: false, reason })
const NOT_SAVED = 'The mark could not be saved. Nothing was changed; try again.'
const NOT_CREATED = 'The analysis could not be created. Nothing was changed; try again.'
const notNoted = (what) => `${what} was saved, but Worldline could not note which branch holds the raw data.`
// Windows keeps "Main" and "main" in one file.
const sameName = (a, b) => a.toLowerCase() === b.toLowerCase()

// The raw data branch. Without a server default or a note it is the branch this folder is on, which must never have
// been an analysis; `note` then says to remember it.
async function rawBranchToUse(runner, repo) {
  const git = gitIn(runner, repo)
  const known = await findRawBranch(runner, repo)
  if (known) {
    return { raw: known }
  }
  const server = await git('symbolic-ref', '-q', 'refs/remotes/origin/HEAD')
  const noted = await git('config', '--local', '--get', 'worldline.rawbranch')
  const head = await git('symbolic-ref', '-q', 'HEAD')
  const name = baseBranch(head.stdout.trim().replace(/^refs\/heads\//, ''))
  // exit 1: not set. Set but unusable is not the same as not set.
  if (server.exitCode !== 1 || noted.exitCode !== 1 || head.failed || !isAnalysisBranchName(name) || !(await isLocalBranch(git, name))) {
    return { reason: 'Worldline cannot tell which branch holds the raw data. Switch to the raw data first.' }
  }
  const info = await readInfo(runner, repo)
  const held = info.analyses.some((analysis) => sameName(analysis, name))
  const refs = [head.stdout.trim(), `refs/heads/${name}`, `refs/remotes/origin/${name}`]
  for (const ref of refs) {
    const there = !(await git('rev-parse', '--verify', '-q', '--end-of-options', ref)).failed
    if (held || (there && await hasAnalysisHistory(runner, repo, ref, name))) {
      return { reason: `The branch ${name} holds analysis results, so it is not the raw data. Switch to the raw data first.` }
    }
  }
  return { raw: name, note: true }
}

// Every branch here and on servers, as [{name, local, remote, oid, open}]; null: cannot tell.
async function listBranches(git) {
  const listed = await git('for-each-ref', '--format=%(objectname)%09%(refname)%09%(worktreepath)', 'refs/heads', 'refs/remotes')
  if (listed.failed) {
    return null
  }
  return listed.stdout.split(/\r?\n/).flatMap((line) => {
    const [oid, ref = '', worktree] = line.split('\t')
    const [, local, remote, name] = /^refs\/(?:(heads)|remotes\/([^/]+))\/(.+)$/.exec(ref) ?? []
    return name ? [{ name, local: Boolean(local), remote, oid, open: Boolean(worktree) }] : []
  })
}

// Would `name` land in the same file or folder as `other`? Also by a folder spelled in another case: Windows would
// list the new branch under the old spelling, and its label would then name no branch.
function collides(name, other) {
  const a = name.split('/')
  const b = other.split('/')
  for (let i = 0; i < Math.min(a.length, b.length); i += 1) {
    if (!sameName(a[i], b[i])) {
      return false
    }
    if (a[i] !== b[i]) {
      return true
    }
  }
  return true // the same name, or one is a folder the other needs
}

// A commit on top of `base` with the label (rawBranch) or without it (null): `base` itself if that changes nothing.
// The label is written as it is, never through filters, so git-annex cannot take it over.
async function commitLabel(runner, repo, base, branch, rawBranch, notSaved = NOT_SAVED) {
  const dir = await mkdtemp(join(tmpdir(), 'worldline-index-'))
  const run = (args, options) => runner.run('git', ['-C', repo, ...args], { timeoutMs: WRITE_TIMEOUT_MS, ...options })
  const env = { GIT_INDEX_FILE: join(dir, 'index') }
  try {
    let blob = null
    if (rawBranch !== null) {
      const note = `Analysis results. Never merge this into ${rawBranch}.`
      const text = `${JSON.stringify({ analysis: branch, rawBranch, note }, null, 2)}\n`
      if (!parseLabel(text, branch)) {
        return { reason: 'This branch name is too long for an analysis.' }
      }
      const written = await run(['hash-object', '-w', '--no-filters', '--stdin'], { input: text })
      if (written.failed) {
        return { reason: notSaved }
      }
      blob = written.stdout.trim()
    }
    const entry = blob ? `100644 ${blob}` : `0 ${'0'.repeat(base.length)}`
    const steps = [
      await run(['read-tree', base], { env }),
      await run(['update-index', '--index-info'], { env, input: `${entry}\t${LABEL_FILE}\n` }),
      await run(['write-tree'], { env }),
      await run(['rev-parse', `${base}^{tree}`])
    ]
    if (steps.some((step) => step.failed)) {
      return { reason: notSaved }
    }
    const [, , tree, before] = steps.map((step) => step.stdout.trim())
    if (tree === before) {
      return { commit: base }
    }
    for (const ident of ['GIT_AUTHOR_IDENT', 'GIT_COMMITTER_IDENT']) {
      if ((await run(['var', ident])).failed) {
        return { reason: 'Git does not know your name and email yet. Enter them first, then try again.' }
      }
    }
    const message = rawBranch === null ? 'Remove the analysis mark' : 'Mark as analysis'
    const made = await run(['commit-tree', tree, '-p', base, '-m', message])
    return made.failed ? { reason: notSaved } : { commit: made.stdout.trim() }
  } finally {
    await rm(dir, { recursive: true, force: true })
  }
}

// Points `branch` at `commit` only if it still is where it was (null: does not exist). The reflog keeps the way back.
async function moveBranch(git, branch, commit, from, what) {
  return !(await git('update-ref', '-m', `Worldline: ${what}`, `refs/heads/${branch}`, commit, from ?? '0'.repeat(commit.length))).failed
}

async function noteRawBranch(git, { raw, note }) {
  return !note || !(await git('config', '--local', 'worldline.rawbranch', raw)).failed
}

// A rebase detaches HEAD, so no folder shows its branch as open, yet it writes the branch when continued (with
// --update-refs further ones too): any unfinished rebase, in any folder of this project, counts. Cannot tell: true.
async function rebasing(git, repo) {
  const common = await git('rev-parse', '--git-common-dir')
  if (common.failed) {
    return true
  }
  const main = resolve(repo, common.stdout.replace(/\r?\n$/, ''))
  try {
    const linked = await readdir(join(main, 'worktrees')).catch((error) => {
      if (error.code === 'ENOENT') {
        return []
      }
      throw error
    })
    for (const dir of [main, ...linked.map((name) => join(main, 'worktrees', name))]) {
      // A stray file here (macOS "._" files on other drives) is not a folder of the project.
      const names = await readdir(dir).catch((error) => {
        if (error.code === 'ENOTDIR') {
          return []
        }
        throw error
      })
      if (names.some((name) => name === 'rebase-merge' || name === 'rebase-apply')) {
        return true
      }
    }
    return false
  } catch {
    return true
  }
}

// Why the branch this folder is on is not marked, naming folders that are not saved. Nothing is deleted.
async function switchBackFirst(git) {
  // --no-optional-locks: looking must not rewrite the index.
  const status = await git('--no-optional-locks', 'status', '--porcelain', '-z', '--untracked-files=normal')
  const folders = (status.failed ? '' : status.stdout).split('\0')
    .filter((entry) => entry.startsWith('?? ') && entry.endsWith('/'))
    .map((entry) => entry.slice(3, -1))
  const left = folders.length > 0 ? ` These folders are not saved and are left as they are: ${folders.join(', ')}.` : ''
  return refuse(`Switch back to the raw data first.${left}`)
}

// Switches the analysis mark of `branch` on or off: {ok, reason?}.
export async function setAnalysisMark(runner, repo, { branch, on }) {
  if (!isAnalysisBranchName(branch)) {
    return refuse('This is not a usable branch name.')
  }
  const git = gitIn(runner, repo)
  // Switching a mark off settles nothing about which branch is the raw data.
  const use = on ? await rawBranchToUse(runner, repo) : { raw: await findRawBranch(runner, repo) }
  if (use.reason) {
    return refuse(use.reason)
  }
  if (use.raw && sameName(branch, use.raw)) {
    return refuse('This is the raw data. It cannot be an analysis.')
  }
  if (on && !(await rawRef(git, use.raw))) {
    return refuse('The raw data branch of this project cannot be found.')
  }
  if (await rebasing(git, repo)) {
    return refuse('A rebase is unfinished in this project. Finish or cancel it first, then try again.')
  }
  const branches = await listBranches(git)
  if (!branches) {
    return refuse('The branches of this folder could not be read.')
  }
  // Open here or in another folder of this project; an adjusted branch (Windows) stands for the one underneath.
  if (branches.some((b) => b.open && sameName(baseBranch(b.name), branch))) {
    return switchBackFirst(git)
  }

  const local = branches.find((b) => b.local && b.name === branch)
  const server = branches.find((b) => b.remote === 'origin' && b.name === branch)
  if (!local && (!server || branches.some((b) => b.local && collides(branch, b.name)))) {
    return refuse(server ? 'Another branch here has almost the same name.' : 'There is no such branch.')
  }
  // Behind the server: build on the server's version, which may be the only one that has the mark.
  const behind = local && server && !(await git('merge-base', '--is-ancestor', local.oid, server.oid)).failed
  const base = !local || behind ? server.oid : local.oid
  if (!on && server && (await git('merge-base', '--is-ancestor', server.oid, base)).failed) {
    const there = await git('--no-literal-pathspecs', 'ls-tree', '--full-tree', '--name-only', server.oid, '--', LABEL_FILE)
    if (there.failed || there.stdout.trim()) {
      return refuse('The server has newer saves on this branch. Get them first, then try again.')
    }
  }

  const made = await commitLabel(runner, repo, base, branch, on ? use.raw : null)
  if (made.reason) {
    return refuse(made.reason)
  }
  // The branch first: if that fails, nothing else has been written. A branch only on the server gets its local one.
  const what = on ? 'mark as analysis' : 'remove the analysis mark'
  if (local?.oid !== made.commit && !(await moveBranch(git, branch, made.commit, local?.oid ?? null, what))) {
    return refuse(NOT_SAVED)
  }
  if (!local && (await git('branch', `--set-upstream-to=refs/remotes/origin/${branch}`, '--', branch)).failed) {
    return refuse('The mark was saved, but the branch could not be set to take updates from the server.')
  }
  return (await noteRawBranch(git, use)) ? { ok: true } : refuse(notNoted('The mark'))
}

// A new analysis branch at the tip of the raw data, already marked: {ok, branch, reason?}. It is not opened.
export async function startAnalysis(runner, repo, { name }) {
  if (!isAnalysisBranchName(name)) {
    return refuse('This is not a usable name for an analysis. Leave out spaces and special characters like : ? *')
  }
  const git = gitIn(runner, repo)
  const use = await rawBranchToUse(runner, repo)
  if (use.reason) {
    return refuse(use.reason)
  }
  const branches = await listBranches(git)
  if (!branches) {
    return refuse('The branches of this folder could not be read.')
  }
  if (branches.some((b) => collides(name, b.name))) {
    return refuse('A branch with this name, or one very close to it, already exists. Choose another name.')
  }
  const from = await rawRef(git, use.raw)
  const tip = from && await git('rev-parse', '--verify', '-q', '--end-of-options', `${from}^{commit}`)
  if (!tip || tip.failed) {
    return refuse('The raw data branch of this project cannot be found.')
  }
  const made = await commitLabel(runner, repo, tip.stdout.trim(), name, use.raw, NOT_CREATED)
  if (made.reason) {
    return refuse(made.reason)
  }
  if (!(await moveBranch(git, name, made.commit, null, 'new analysis'))) {
    return refuse(NOT_CREATED)
  }
  return (await noteRawBranch(git, use)) ? { ok: true, branch: name } : refuse(notNoted('The analysis'))
}
