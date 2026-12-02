// Closed raw data: the last saved project.json (HEAD, never the working tree) says RawData.Status is "closed".
import { lstat } from 'node:fs/promises'
import { join, posix } from 'node:path'
// A cycle: analysis.js asks closedRefusal first. Nothing of either is used while they load.
import { WRITES, baseBranch, fold, listed, mergeDiffs, place, repositoriesAround, statusEntries } from './analysis.js'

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
// Update and merges: what comes in could not be read. Reopening lets it in (an open project is not judged).
const CANNOT_TELL_INCOMING = {
  code: 'RAW_CLOSED_UNKNOWN',
  message: 'Worldline could not check whether the updates would change closed subject data, so nothing was brought in. ' +
    'Reopening the raw data in PRISM Studio lets updates in.'
}
const MAX_NESTED_DEPTH = 8
const TIMEOUT_MS = 120000
const hasGit = (dir) => lstat(join(dir, '.git')).then(() => true, () => false)

// Where the command's repository lies in each closed project around it.
async function closedLevels(runner, levels) {
  const closed = []
  for (const { root, inner } of levels) {
    if (await rawDataClosed(runner, root)) {
      closed.push(inner)
    }
  }
  return closed
}

// Is `folder` in a closed project? Cannot tell: yes.
export async function inClosedProject(runner, folder) {
  try {
    const around = await repositoriesAround(runner, folder)
    return !around || (await closedLevels(runner, around.levels)).length > 0
  } catch {
    return true
  }
}

// A named path (from the project's top) that is a folder holding subjects, or a pattern that could match one.
function holdsSubjects(path) {
  const folded = fold(path)
  const literal = folded.split(/[*?[]/)[0]
  if (literal !== folded) {
    return ['rawdata/sub-', 'sourcedata/sub-'].some((top) => top.startsWith(literal)) || isLockedPath(literal)
  }
  return ['', '.', 'rawdata', 'sourcedata'].includes(folded)
}

const BRINGS_IN = new Set(['update', 'merge', 'finishMerge'])

// The gate's first link: null to go ahead, else {code, message}. Commands that write or bring in commits are judged.
export async function closedRefusal(runner, commandName, request) {
  if (!WRITES.has(commandName) && !BRINGS_IN.has(commandName)) {
    return null
  }
  const cannotTell = BRINGS_IN.has(commandName) ? CANNOT_TELL_INCOMING : CANNOT_TELL
  try {
    const around = await repositoriesAround(runner, request.projectPath)
    if (!around) {
      return cannotTell
    }
    const { levels, prefix } = around
    const closed = await closedLevels(runner, levels)
    if (closed.length === 0) {
      return null
    }
    const found = new Set()
    // What comes in: what each incoming side changed since it left this branch; for an open merge, the index.
    if (BRINGS_IN.has(commandName)) {
      const diffs = await mergeDiffs(runner, commandName, request)
      if (!diffs) {
        return cannotTell
      }
      for (const diff of diffs) {
        for (const path of await incomingLocked(runner, levels[0].root, closed, diff)) {
          found.add(path)
        }
      }
      if (commandName !== 'finishMerge') {
        return refusalFor(found)
      }
    }
    // The run is saved with --explicit here (adapter): only what it names is saved, so it must name something.
    if (commandName === 'run' && !(request.outputs?.length > 0)) {
      return { code: 'RAW_IS_CLOSED', message: `${CLOSED} Name the files this command makes (outputs): only they are saved.` }
    }
    const named = [request.relativePath, ...(request.relativePaths ?? []), ...(request.outputs ?? []), ...(request.paths ?? [])]
      .filter((path) => path !== undefined)
    // A colon: a Windows drive-relative path (C:x), a stream (x:y) or pathspec magic (:(icase)x). Not placed.
    const placed = named.some((name) => name.includes(':')) ? null : place(prefix, named)
    if (!placed) {
      return CANNOT_TELL
    }
    // A named folder that holds subjects, or a pattern that can match one: git restore and datalad read patterns.
    for (const path of placed) {
      const above = closed.map((inner) => posix.join(inner, path)).find(holdsSubjects)
      if (above) {
        found.add(above ?? path)
      }
    }
    // Saving named files saves only them: their changes count, not others (reopening saves only project.json). Only
    // when each lies in this repository itself: saving one inside a nested dataset also records its new commits.
    let changed = await changedPaths(runner, levels[0].root)
    if (commandName === 'save' && placed.length > 0 && !(await anyNestedOnTheWay(levels[0].root, placed))) {
      changed = changed.filter((path) => placed.some((top) => fold(path) === fold(top) || fold(path).startsWith(`${fold(top)}/`)))
    }
    // Paths from the top of the command's repository: the folder itself, what it names, what it would save.
    for (const path of [prefix.replace(/\/$/, '') || '.', ...placed, ...changed]) {
      const locked = closed.map((inner) => posix.join(inner, path)).find((inProject) => isLockedPath(fold(inProject)))
      if (locked) {
        found.add(locked)
      }
    }
    return refusalFor(found)
  } catch {
    return cannotTell
  }
}

const refusalFor = (found) => found.size === 0 ? null : { code: 'RAW_IS_CLOSED', message: `${CLOSED} ${listed([...found])}` }
const ZERO = /^0+$/

// The locked paths (from the closed project's top) a diff in `root` brings in. A nested folder that holds subjects
// (rawdata, sourcedata) counts by what changes inside it, read in its own repository. Throws if that cannot be read.
async function incomingLocked(runner, root, closed, diff) {
  const git = (dir, ...args) => runner.run('git', ['-C', dir, ...args], { timeoutMs: TIMEOUT_MS })
  const shown = await git(root, 'diff', '--raw', '-z', '--no-abbrev', '--no-renames', '--ignore-submodules=none', ...diff, '--')
  if (shown.failed) {
    throw new Error('What comes in could not be read.')
  }
  const listed = shown.stdout.split('\0')
  const found = []
  const add = (path) => {
    const locked = closed.map((inner) => posix.join(inner, path)).find((inProject) => isLockedPath(fold(inProject)))
    if (locked) {
      found.push(locked)
    }
  }
  for (let i = 0; i + 1 < listed.length; i += 2) {
    const [modeBefore, modeAfter, before, after, state] = listed[i].slice(1).split(' ')
    const path = listed[i + 1]
    // Unmerged (an open merge): what it will hold is not known yet.
    const nested = ([modeBefore, modeAfter].includes('160000') || state === 'U') &&
      closed.map((inner) => posix.join(inner, path)).find(holdsSubjects)
    if (!nested) {
      add(path)
      continue
    }
    // Taken away, made a plain folder, or unmerged: the subjects it held go with it.
    if (modeAfter !== '160000') {
      found.push(nested)
      continue
    }
    if (!(await hasGit(join(root, path)))) {
      throw new Error('The nested folder could not be read.')
    }
    // ponytail: one level: rawdata and sourcedata hold the subjects themselves, so a moved sub-* is named as a whole.
    const inside = modeBefore === '160000' && !ZERO.test(before)
      ? await git(join(root, path), 'diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=none', '--end-of-options', before, after, '--')
      : await git(join(root, path), 'ls-tree', '-r', '--name-only', '-z', '--end-of-options', after)
    if (inside.failed) {
      throw new Error('The nested folder could not be read.')
    }
    inside.stdout.split('\0').filter(Boolean).forEach((name) => add(posix.join(path, name)))
  }
  return found
}

// Does a nested dataset lie on the way to any of these paths (from the top of `root`), or is one of them one?
async function anyNestedOnTheWay(root, paths) {
  for (const path of paths) {
    const names = path.split('/')
    for (let i = 1; i <= names.length; i++) {
      if (await hasGit(join(root, ...names.slice(0, i)))) {
        return true
      }
    }
  }
  return false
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
