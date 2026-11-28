// Raw data and analyses, kept apart. Labels and branch names come from downloaded repositories: untrusted.
// Anything that cannot be told for sure is reported as 'unknown', never as plain raw data.
import { readFile } from 'node:fs/promises'
import { resolve } from 'node:path'
import { ADJUSTED_BRANCH_PATTERN } from './branch-pattern.js'

export const LABEL_FILE = '.worldline-analysis.json'
export const LABEL_MAX_BYTES = 4096
const GIT_TIMEOUT_MS = 15000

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
const baseBranch = (name) => ADJUSTED_BRANCH_PATTERN.exec(name)?.[1] ?? name

// The server's default branch; without one, what was noted when the first analysis was made.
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

export async function analysisInfo(runner, repo) {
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

// The ref that stands for the raw data.
async function rawRef(git, rawBranch) {
  for (const name of rawBranch ? [`refs/heads/${rawBranch}`, `refs/remotes/origin/${rawBranch}`] : []) {
    if (!(await git('rev-parse', '--verify', '-q', '--end-of-options', name)).failed) {
      return name
    }
  }
  return null
}

// Did any commit in this range touch a label? A git failure counts as yes.
async function touchesLabel(git, ...revisions) {
  // ':(top)' so that a project opened below the top of its repository still sees the label.
  const log = await git('--no-literal-pathspecs', 'log', '--full-history', '-1', '--format=%H', '--end-of-options', ...revisions,
    '--', `:(top,literal)${LABEL_FILE}`)
  return log.failed || log.stdout.trim() !== ''
}

// Someone merged an analysis outside the app: leaving the raw history out of the check would then let it all through.
async function rawHoldsAnalysis(git, rawBranch) {
  const raw = await rawRef(git, rawBranch)
  return raw !== null && touchesLabel(git, raw)
}

// The history guard: results never reach the raw data, whatever the branch is called now and whether it is
// still marked. History is what counts: a commit outside the raw branch that touched a label.
export async function hasAnalysisHistory(runner, repo, ref, rawBranch) {
  const git = gitIn(runner, repo)
  const raw = await rawRef(git, rawBranch)
  if (!raw) {
    return touchesLabel(git, ref)
  }
  return (await touchesLabel(git, raw)) || touchesLabel(git, ref, `^${raw}`)
}

const INTO_RAW = { code: 'ANALYSIS_INTO_RAW', message: 'This holds analysis results. They never go into the raw data. Open the analysis instead.' }
const cannotTell = (reason) => ({
  code: 'ANALYSIS_UNKNOWN',
  message: `Worldline cannot tell whether this would put analysis results into the raw data, so nothing was changed. ${reason}`
})

// Saving while a merge is open concludes it, so these are asked about then.
const CONCLUDES_MERGE = new Set(['save', 'run', 'createSubdataset'])
const GUARDED = new Set(['merge', 'finishMerge', 'update', 'switchBranch', 'createBranchAt', 'restoreFileFromCommit', ...CONCLUDES_MERGE])

// What is unfinished here. heads: every commit an open merge brings in (several for an octopus), null: cannot
// tell. picking: a cherry-pick or revert waits to be committed.
async function unfinished(git, repo) {
  const names = ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']
  const where = await git('rev-parse', ...names.flatMap((name) => ['--git-path', name]))
  if (where.failed) {
    return { heads: null, picking: true }
  }
  const [merge, ...picks] = await Promise.all(where.stdout.split(/\r?\n/).slice(0, names.length).map(async (path) => {
    try {
      return await readFile(resolve(repo, path), 'utf8')
    } catch (error) {
      return error.code === 'ENOENT' ? '' : null
    }
  }))
  return {
    heads: merge === null ? null : merge.split(/\r?\n/).filter(Boolean).map((ref) => ({ ref })),
    picking: picks.some((text) => text !== '')
  }
}

const isLocalBranch = async (git, name) => !(await git('show-ref', '--verify', '-q', `refs/heads/${name}`)).failed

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

// Even when the rest cannot be told, the person can go back to the raw data branch itself.
async function leadsBackToRaw(runner, repo, branchName, rawBranch) {
  return Boolean(rawBranch) && baseBranch(branchName) === rawBranch &&
    await isLocalBranch(gitIn(runner, repo), branchName) &&
    !(await hasAnalysisHistory(runner, repo, `refs/heads/${branchName}`, rawBranch))
}

// The single gate every command of the app passes: null to go ahead, else {code, message}.
// For 'update' the adapter says what would be merged: request.incoming, as [{ref: commit id, name: full refname}].
export async function analysisRefusal(runner, commandName, request) {
  if (!GUARDED.has(commandName)) {
    return null
  }
  const repo = request.projectPath
  const git = gitIn(runner, repo)
  const concludes = CONCLUDES_MERGE.has(commandName) || commandName === 'finishMerge'
  let incoming
  let picking = false
  if (concludes) {
    ({ heads: incoming, picking } = await unfinished(git, repo))
    if (incoming?.length === 0 && !picking && commandName !== 'finishMerge') {
      return null
    }
  }

  const info = await analysisInfo(runner, repo)
  if (info.kind === 'unknown') {
    const back = commandName === 'switchBranch' && await leadsBackToRaw(runner, repo, request.branchName, info.rawBranch)
    return back ? null : cannotTell(info.reason)
  }
  if (picking && info.analyses.length > 0) {
    return cannotTell('A cherry-pick or revert is unfinished in this folder.')
  }
  if (info.kind === 'analysis' || (concludes && incoming?.length === 0)) {
    return null
  }
  if (await rawHoldsAnalysis(git, info.rawBranch)) {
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
    if ((branch && analyses.has(baseBranch(branch).toLowerCase())) || await hasAnalysisHistory(runner, repo, ref, info.rawBranch)) {
      return INTO_RAW
    }
  }
  return null
}
