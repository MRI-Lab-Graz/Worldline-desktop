// Which nested folders have something the server lacks. Sending visits every folder, about a second each; this asks
// the server about them in parallel instead. A wrong "nothing new" would leave data on this computer only, so
// anything unclear gives null: send everything, as before.
import { existsSync } from 'node:fs'
import { join, relative } from 'node:path'
import { mapAtOnce } from './at-once.js'
import { ADJUSTED_BRANCH_PATTERN } from './branch-pattern.js'

const AT_ONCE = 8 // Windows spawns are slow
const SERVER_TIMEOUT_MS = 30_000

// true = send, false = the server has everything, null = cannot tell.
async function needsSending(runner, folder, remote, runOptions) {
  const git = (...args) => runner.run('git', ['-C', folder, ...args], runOptions)
  const line = (result) => (result.failed ? '' : (result.stdout ?? '').trim())

  const current = line(await git('symbolic-ref', '-q', '--short', 'HEAD'))
  if (!current) return null
  // A push address of its own, or a second server to send to first: what the server below says would not cover it.
  const [reads, writes, depends] = await Promise.all([
    git('remote', 'get-url', '--all', remote),
    git('remote', 'get-url', '--push', '--all', remote),
    git('config', '--get-all', `remote.${remote}.datalad-publish-depends`)
  ])
  if (!line(reads) || line(reads) !== line(writes) || line(reads).includes('\n') || depends.exitCode !== 1) return null

  const branch = ADJUSTED_BRANCH_PATTERN.exec(current)?.[1] ?? current
  if (branch !== current) {
    // Windows: new saves sit on the adjusted branch until a send hands them to the real one.
    const [subject, below, base] = await Promise.all([
      git('log', '--no-show-signature', '-1', '--format=%s'), git('rev-parse', '-q', '--verify', 'HEAD^'), git('rev-parse', '-q', '--verify', `refs/heads/${branch}`)
    ])
    if (line(subject) !== 'git-annex adjusted branch' || !line(below) || line(below) !== line(base)) return true
  }

  const tip = line(await git('rev-parse', '-q', '--verify', `refs/heads/${branch}`))
  if (!tip) return null
  const server = await runner.run('git', ['-C', folder, 'ls-remote', remote, `refs/heads/${branch}`, 'refs/heads/git-annex'],
    { ...runOptions, timeoutMs: SERVER_TIMEOUT_MS, env: { GIT_TERMINAL_PROMPT: '0' } })
  if (server.failed) return null
  const there = new Map((server.stdout ?? '').split(/\r?\n/).filter(Boolean).map((entry) => entry.split('\t').reverse()))
  if (there.get(`refs/heads/${branch}`) !== tip) return true

  const record = line(await git('rev-parse', '-q', '--verify', 'refs/heads/git-annex'))
  if (!record) return false // no data files here
  const theirs = there.get('refs/heads/git-annex')
  if (!theirs) return true
  if (theirs !== record && (await git('merge-base', '--is-ancestor', record, theirs)).failed) return true
  const missing = await git('annex', 'find', '--not', `--in=${remote}`)
  return missing.failed || Boolean(line(missing))
}

// Nested folders whose server has saves that are not here. Unclear answers are left to the send itself.
export async function foldersBehind({ runner, folders, remoteName, runOptions = {} }) {
  const behind = await mapAtOnce(folders, async (folder) => {
    if (!existsSync(join(folder, '.git'))) return null
    const git = (...args) => runner.run('git', ['-C', folder, ...args], runOptions)
    const current = await git('symbolic-ref', '-q', '--short', 'HEAD')
    const branch = current.failed ? '' : current.stdout.trim()
    if (!branch) return null
    const base = ADJUSTED_BRANCH_PATTERN.exec(branch)?.[1] ?? branch
    const server = await runner.run('git', ['-C', folder, 'ls-remote', remoteName, `refs/heads/${base}`],
      { ...runOptions, timeoutMs: SERVER_TIMEOUT_MS, env: { GIT_TERMINAL_PROMPT: '0' } })
    const tip = server.failed ? '' : (server.stdout ?? '').split('\t')[0].trim()
    return tip && (await git('merge-base', '--is-ancestor', tip, `refs/heads/${base}`)).failed ? folder : null
  })
  return behind.filter(Boolean)
}

export async function foldersToSend({ runner, projectPath, remoteName, folders, runOptions = {}, note = () => {} }) {
  const needed = []
  let unclear = false
  let next = 0
  await Promise.all(Array.from({ length: Math.min(AT_ONCE, folders.length) }, async () => {
    while (next < folders.length && !unclear) {
      const folder = folders[next++]
      // Not downloaded: there is nothing here to send.
      if (!existsSync(join(folder, '.git'))) continue
      const answer = await needsSending(runner, folder, remoteName, runOptions)
      if (answer === null) {
        if (!unclear) note(`Sending all folders: could not check ${relative(projectPath, folder).replaceAll('\\', '/')} against the server.`)
        unclear = true
      } else if (answer) needed.push(folder)
    }
  }))
  // Deepest first, as a full send does.
  return unclear ? null : needed.sort((a, b) => b.length - a.length || a.localeCompare(b))
}
