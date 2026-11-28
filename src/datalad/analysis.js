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

// true or false: does `ref` carry a label for `name`; null: cannot tell.
async function isLabelled(git, ref, name, rawBranch) {
  const entry = await git('ls-tree', '--full-tree', '-l', ref, '--', LABEL_FILE)
  if (entry.failed) {
    return null
  }
  const [, mode, size] = /^(\d+) blob [0-9a-f]+ +(\d+)\t/.exec(entry.stdout) ?? []
  // git-annex can store the label as a big file (a symlink, or a pointer where there are none): there is a label
  // but git cannot show what it says.
  if (mode === '120000') {
    return null
  }
  if (mode === undefined || Number(size) > LABEL_MAX_BYTES) {
    return false
  }
  const shown = await git('show', `${ref}:${LABEL_FILE}`)
  if (shown.failed || shown.stdout.startsWith('/annex/objects/')) {
    return null
  }
  const label = parseLabel(shown.stdout, name)
  return Boolean(label) && (rawBranch === null || label.rawBranch === rawBranch)
}

// A mark counts if the local or the server version has it, except when the local branch is on top of the
// server version and no longer has it: that is a mark switched off here and not sent yet.
async function isAnalysis(git, name, { local, server }, rawBranch) {
  const here = local ? await isLabelled(git, local, name, rawBranch) : false
  const there = server ? await isLabelled(git, server, name, rawBranch) : false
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
  const listed = await git('for-each-ref', '--format=%(refname)', 'refs/heads', 'refs/remotes/origin')
  const head = await git('symbolic-ref', '-q', 'HEAD') // exit 1: detached
  if (listed.failed || (head.failed && head.exitCode !== 1)) {
    return { rawBranch, current: null, kind: 'unknown', analyses: [], branches: [], reason: 'The branches of this folder could not be read.' }
  }
  const current = head.failed ? null : baseBranch(head.stdout.trim().replace(/^refs\/heads\//, ''))

  const refs = new Map()
  for (const ref of listed.stdout.split(/\r?\n/)) {
    const [, remote, name] = /^refs\/(heads|remotes\/origin)\/(.+)$/.exec(ref) ?? []
    if (isAnalysisBranchName(name)) { // leaves out HEAD, git-annex, adjusted/* and synced/*
      refs.set(name, { ...refs.get(name), [remote === 'heads' ? 'local' : 'server']: ref })
    }
  }

  const analyses = []
  const branches = []
  let unreadable = false
  for (const name of [...refs.keys()].sort()) {
    const marked = await isAnalysis(git, name, refs.get(name), rawBranch)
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
    return unknown('This folder is not on any branch.')
  }
  const kind = current === rawBranch ? 'raw' : analyses.includes(current) ? 'analysis' : 'other'
  return { rawBranch, current, kind, analyses, branches }
}

// The history guard: results never reach the raw data, whatever the branch is called now and whether it is
// still marked. History is what counts: a commit outside the raw branch that touched a label.
export async function hasAnalysisHistory(runner, repo, ref, rawBranch) {
  const git = gitIn(runner, repo)
  const raw = []
  for (const name of rawBranch ? [`refs/heads/${rawBranch}`, `refs/remotes/origin/${rawBranch}`] : []) {
    if (!(await git('rev-parse', '-q', '--verify', name)).failed) {
      // A "raw branch" that carries its own analysis label is not the raw data: nothing is left out then.
      if ((await isLabelled(git, name, rawBranch, null)) === false) {
        raw.push(`^${name}`)
      }
      break
    }
  }
  // ':(top)' so that a project opened below the top of its repository still sees the label.
  const log = await git('--no-literal-pathspecs', 'log', '--full-history', '-1', '--format=%H', ref, ...raw, '--', `:(top,literal)${LABEL_FILE}`)
  return log.failed || log.stdout.trim() !== ''
}

const INTO_RAW = { code: 'ANALYSIS_INTO_RAW', message: 'This holds analysis results. They never go into the raw data. Open the analysis instead.' }
const cannotTell = (reason) => ({
  code: 'ANALYSIS_UNKNOWN',
  message: `Worldline cannot tell whether this would put analysis results into the raw data, so nothing was changed. ${reason}`
})

// Saving while a merge is open concludes it, so these are asked about then.
const CONCLUDES_MERGE = new Set(['save', 'run', 'createSubdataset'])
const GUARDED = new Set(['merge', 'finishMerge', 'switchBranch', 'createBranchAt', 'restoreFileFromCommit', ...CONCLUDES_MERGE])

// Every commit an open merge brings in (more than one for an octopus). null: cannot tell.
async function mergeHeads(git, repo) {
  const where = await git('rev-parse', '--git-path', 'MERGE_HEAD')
  if (where.failed) {
    return null
  }
  try {
    const text = await readFile(resolve(repo, where.stdout.replace(/\r?\n$/, '')), 'utf8')
    return text.split(/\r?\n/).filter(Boolean).map((ref) => ({ ref }))
  } catch (error) {
    return error.code === 'ENOENT' ? [] : null
  }
}

// What git will act on for a name the app was given, as [{ref, name?}]; [] if git will find nothing, null: cannot tell.
async function targets(git, name, { checkout }) {
  // FETCH_HEAD can stand for several commits, "a...b" for a third one: neither is judged by looking one up.
  if (name === 'FETCH_HEAD' || name.startsWith('-') || name.includes('...')) {
    return null
  }
  // checkout takes the local branch of that name before anything else; merge and restore do not.
  if (checkout && !(await git('show-ref', '--verify', '-q', `refs/heads/${name}`)).failed) {
    return [{ ref: `refs/heads/${name}`, name: `refs/heads/${name}` }]
  }
  const found = await git('rev-parse', '--verify', '-q', name)
  if (!found.failed) {
    const full = await git('rev-parse', '--symbolic-full-name', name)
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

// The single gate every command of the app passes: null to go ahead, else {code, message}.
export async function analysisRefusal(runner, commandName, request) {
  if (!GUARDED.has(commandName)) {
    return null
  }
  const repo = request.projectPath
  const git = gitIn(runner, repo)
  let incoming
  if (CONCLUDES_MERGE.has(commandName) || commandName === 'finishMerge') {
    incoming = await mergeHeads(git, repo)
    if (incoming?.length === 0 && commandName !== 'finishMerge') {
      return null
    }
  }

  const info = await analysisInfo(runner, repo)
  if (info.kind === 'unknown') {
    return cannotTell(info.reason)
  }
  if (info.kind === 'analysis') {
    return null
  }

  if (commandName === 'merge') {
    incoming = await targets(git, request.branchName, { checkout: false })
  } else if (commandName === 'switchBranch' || commandName === 'createBranchAt') {
    incoming = await targets(git, commandName === 'switchBranch' ? request.branchName : request.startPoint, { checkout: true })
  } else if (commandName === 'restoreFileFromCommit') {
    incoming = await targets(git, request.commitHash, { checkout: false })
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
