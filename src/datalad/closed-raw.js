// Closed raw data: the last saved project.json (HEAD, never the working tree) says RawData.Status is "closed".
import { lstat } from 'node:fs/promises'
import { join, posix } from 'node:path'
// A cycle: analysis.js asks closedRefusal first. Nothing of either is used while they load.
import { WRITES, baseBranch, fold, listed, place, repositoriesAround, statusEntries } from './analysis.js'

const MAX_BYTES = 1024 * 1024

export async function rawDataClosed(runner, repo) {
  const shown = await runner.run('git', ['-C', repo, 'show', 'HEAD:project.json'], { timeoutMs: 30000, maxOutputBytes: MAX_BYTES })
  if (shown.failed) return false
  try {
    return JSON.parse(String(shown.stdout).slice(0, MAX_BYTES))?.RawData?.Status === 'closed'
  } catch {
    return false
  }
}

// Paths are relative to the project root with / separators; case-insensitive (Windows, macOS).
export const isLockedPath = (relativePath) => /^(rawdata|sourcedata)\/sub-[^/]/i.test(relativePath)

const CLOSED = 'The raw data is closed. Reopen it in PRISM Studio to change subject data.'
const CANNOT_TELL = {
  code: 'RAW_CLOSED_UNKNOWN',
  message: 'Worldline could not check whether this would change closed subject data, so nothing was changed.'
}
const MAX_NESTED_DEPTH = 8
const TIMEOUT_MS = 120000
const hasGit = (dir) => lstat(join(dir, '.git')).then(() => true, () => false)

// The gate's first link: null to go ahead, else {code, message}. Only commands that write are judged here.
export async function closedRefusal(runner, commandName, request) {
  if (!WRITES.has(commandName)) {
    return null
  }
  try {
    const around = await repositoriesAround(runner, request.projectPath)
    if (!around) {
      return CANNOT_TELL
    }
    const { levels, prefix } = around
    // Where the command's repository lies in each closed project around it.
    const closed = []
    for (const { root, inner } of levels) {
      if (await rawDataClosed(runner, root)) {
        closed.push(inner)
      }
    }
    if (closed.length === 0) {
      return null
    }
    // ponytail: a run that writes into subjects outside its named outputs (or by a wildcard above sub-*) is not seen beforehand.
    const named = [request.relativePath, ...(request.relativePaths ?? []), ...(request.outputs ?? []), ...(request.paths ?? [])]
      .filter((path) => path !== undefined)
    const placed = place(prefix, named)
    if (!placed) {
      return CANNOT_TELL
    }
    // Paths from the top of the command's repository: the folder itself, what it names, what it would save.
    const paths = [prefix.replace(/\/$/, '') || '.', ...placed, ...(await changedPaths(runner, levels[0].root))]
    const found = new Set()
    for (const path of paths) {
      const locked = closed.map((inner) => posix.join(inner, path)).find((inProject) => isLockedPath(fold(inProject)))
      if (locked) {
        found.add(locked)
      }
    }
    return found.size === 0 ? null : { code: 'RAW_IS_CLOSED', message: `${CLOSED} ${listed([...found])}` }
  } catch {
    return CANNOT_TELL
  }
}

// What saving `dir` would change, nested datasets followed into: paths from its top. Throws if that cannot be told.
// ponytail: one git status and one diff per listed nested dataset, and on Windows git lists every subject; batch
// them (as rawViolations does) if saving a closed project with hundreds of subjects gets slow.
async function changedPaths(runner, dir, depth = 0) {
  const entries = depth <= MAX_NESTED_DEPTH ? await statusEntries(runner, dir) : null
  if (!entries) {
    throw new Error('The changes could not be read.')
  }
  const found = []
  for (const { path, mode, nested, untracked, head } of entries) {
    const sub = join(dir, path)
    // A nested dataset counts by what is new inside it: on an adjusted branch (Windows) git lists every one.
    if (!((mode === '160000' || nested || untracked) && await hasGit(sub))) {
      found.push(path) // a plain file, or a nested folder taken away
      continue
    }
    const inside = [...(await committedIn(runner, sub, head)), ...(await changedPaths(runner, sub, depth + 1))]
    found.push(...inside.map((name) => posix.join(path, name)))
  }
  return found
}

// What a nested dataset holds beyond what the project recorded for it; all of it when it records nothing yet.
async function committedIn(runner, dir, recorded) {
  const git = (...args) => runner.run('git', ['-C', dir, ...args], { timeoutMs: TIMEOUT_MS })
  let names
  if (!recorded || /^0+$/.test(recorded)) {
    names = await git('ls-files', '-z')
  } else {
    // Windows: the project records the branch underneath git-annex's adjusted one.
    // ponytail: a commit made on the adjusted branch by hand and not yet copied down is not seen here.
    const branch = await git('symbolic-ref', '-q', '--short', 'HEAD')
    const tip = branch.failed ? 'HEAD' : `refs/heads/${baseBranch(branch.stdout.trim())}`
    names = await git('diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=none', '--end-of-options', recorded, tip, '--')
  }
  if (names.failed) {
    throw new Error('The nested folder could not be read.')
  }
  return names.stdout.split('\0').filter(Boolean)
}
