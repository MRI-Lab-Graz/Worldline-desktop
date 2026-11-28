// Raw data and analyses, kept apart. Labels and branch names come from downloaded repositories: untrusted.
// Anything that cannot be told for sure is reported as 'unknown', never as plain raw data.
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
