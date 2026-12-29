import { createHash } from 'node:crypto'
import { isAdjustedCommitOn } from './analysis.js'
import { lstat, readFile, readlink, stat } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from 'node:path'

export const PRISM_MARKER = 'project.json'
export const BIDS_MARKER = 'dataset_description.json'
const MAX_MARKER_BYTES = 5 * 1024 * 1024
const MAX_VERSION_SHOWN = 20
const NOT_CHECKED = `Not checked as BIDS: ${BIDS_MARKER} has no BIDSVersion.`
const MAX_LISTED_ERRORS = 10
const DEFAULT_TIMEOUT_MS = 300000
// A kept badge answer is asked again after this: git does not show everything (ignored files, data fetched or dropped).
const KEPT_FOR_MS = 7 * 24 * 60 * 60 * 1000

const isObject = (value) => value !== null && typeof value === 'object' && !Array.isArray(value)
const hasText = (value) => typeof value === 'string' && value.trim() !== ''
export const isStudyDescription = (value) => isObject(value) && hasText(value.BIDSVersion)

// A marker file as read: undefined = there is none, null = there is one that cannot be judged (broken, a link, content
// not downloaded, a folder, far too large), otherwise its JSON. What cannot be judged counts as BIDS/PRISM.
function parseMarker(text) {
  try {
    return JSON.parse(text.replace(/^\uFEFF/, ''))
  } catch {
    return null
  }
}

// The git-annex key a link target or pointer file names, or undefined.
function annexKey(text) {
  const line = text.split('\n')[0].trim().replaceAll('\\', '/')
  const key = /(?:^\/|\.git\/)annex\/objects\/(?:.*\/)?([^/]+)$/.exec(line)?.[1]
  return /^[A-Z][A-Z0-9_]*-[^/]*--[^/]+$/.test(key ?? '') ? key : undefined
}

export async function readMarker(path) {
  try {
    let info = await lstat(path)
    // The one link that is followed: git-annex's, to content that is on this computer.
    if (info.isSymbolicLink() && annexKey(await readlink(path))) info = await stat(path).catch(() => info)
    if (!info.isFile() || info.size > MAX_MARKER_BYTES) return null
  } catch (error) {
    return ['ENOENT', 'ENOTDIR'].includes(error.code) ? undefined : null
  }
  return readFile(path, 'utf8').then(parseMarker, () => null)
}

const saysBids = (description) => description === null || isStudyDescription(description)
// PRISM.Version alone makes a PRISM project. Older projects (no version) are told by TaskDefinitions, beside BIDS.
const marked = (project) => hasText(project?.PRISM?.Version)
const saysPrism = (project) => project === null || marked(project) || isObject(project?.TaskDefinitions)
const kindOf = (bids, prism, certain = false) => (certain ? 'prism' : !bids ? null : prism ? 'prism' : 'bids')
const judge = ({ description, project }) =>
  ({ description, project, kind: kindOf(saysBids(description), saysPrism(project), marked(project)) })

// The working files only (also for a folder that is not a project yet).
export async function folderStudy(folder) {
  const [description, project] = await Promise.all([BIDS_MARKER, PRISM_MARKER].map((name) => readMarker(join(folder, name))))
  return judge({ description, project })
}

// The same two files as last saved. Throws when git cannot say: callers must not read that as "ordinary".
async function savedStudy({ runner, projectPath }) {
  const git = (...rest) => runner.run('git', ['-C', projectPath, ...rest])
  const must = async (...rest) => {
    const result = await git(...rest)
    if (result.exitCode !== 0) throw new Error(`git could not read what was saved: ${result.stderr || `exit ${result.exitCode}`}`)
    return result.stdout
  }
  const head = await git('rev-parse', '-q', '--verify', '--end-of-options', 'HEAD')
  if (head.exitCode === 1) return judge({}) // nothing saved yet
  if (head.exitCode !== 0) throw new Error(`git could not read what was saved: ${head.stderr || `exit ${head.exitCode}`}`)
  const listed = await must('ls-tree', '-z', '-l', 'HEAD', '--', BIDS_MARKER, PRISM_MARKER)
  const files = new Map()
  for (const entry of listed.split('\0')) {
    const found = /^(\d+) \w+ ([0-9a-f]+) +(\d+|-)\t(.*)$/s.exec(entry)
    if (!found) continue
    const [, mode, id, size, name] = found
    const readable = /^(100|120)/.test(mode) && Number(size) <= MAX_MARKER_BYTES
    const text = readable ? await must('cat-file', 'blob', id) : ''
    const key = readable ? annexKey(text) : undefined
    if (key) {
      // Annexed: the saved content, if it is on this computer. Otherwise it cannot be judged.
      const at = await git('annex', 'contentlocation', key)
      files.set(name, at.exitCode === 0 && at.stdout.trim() ? (await readMarker(resolve(projectPath, at.stdout.trim()))) ?? null : null)
    } else {
      files.set(name, mode.startsWith('100') && readable ? parseMarker(text) : null)
    }
  }
  return judge({ description: files.get(BIDS_MARKER), project: files.get(PRISM_MARKER) })
}

// The one place that says what a project is: BIDS, PRISM or ordinary. A project that was saved as BIDS or PRISM stays
// one, whatever its files say now. introducesPrism: this save is the first that makes it PRISM, and the files can
// really be read (otherwise there is no exemption from the check).
export async function studyOf({ runner, projectPath }) {
  const [here, saved] = await Promise.all([folderStudy(projectPath), savedStudy({ runner, projectPath })])
  const kind = kindOf(
    saysBids(here.description) || saysBids(saved.description),
    saysPrism(here.project) || saysPrism(saved.project),
    marked(here.project) || marked(saved.project)
  )
  if (!kind) {
    return { kind, introducesPrism: false, ...(here.description === undefined ? {} : { note: NOT_CHECKED }) }
  }
  const introducesPrism = saved.kind !== 'prism' && here.description !== null && here.project !== null && saysPrism(here.project)
  const version = [here.project, saved.project].map((project) => project?.PRISM?.Version).find(hasText)
  return { kind, introducesPrism, ...(kind === 'prism' && version ? { version: version.trim().slice(0, MAX_VERSION_SHOWN) } : {}) }
}

// The validator carries the BIDS validator since 1.20: PRISM projects get both checks, BIDS-only projects just BIDS.
// One place for the Save gate and the badge check, so they can never run differently.
const validatorArgs = (root, prism) => (prism ? [root, '--bids', '--format', 'json'] : [root, '--no-prism', '--bids', '--format', 'json'])

// A save from a subfolder commits the whole repo, so the gate always works on the repo root.
// Exit 128 = not a git repository: nothing can be committed, so there is nothing to gate.
async function repoRoot({ runner, projectPath }) {
  const result = await runner.run('git', ['-C', projectPath, 'rev-parse', '--show-toplevel'])
  if (result.exitCode === 0) return result.stdout.trim()
  if (result.exitCode === 128) return null
  throw new Error(`git could not find the project: ${result.stderr || `exit ${result.exitCode}`}`)
}

// Where a problem is, inside the project (forward slashes), or null.
function insideProject(root, file) {
  if (!root || typeof file !== 'string' || !isAbsolute(file)) return null
  const path = relative(root, file)
  return path && !isAbsolute(path) && path !== '..' && !path.startsWith(`..${sep}`) ? path.replaceAll('\\', '/') : null
}

// The two answers a scientist meets daily, in plain words.
const PLAIN = {
  BIDS_NOT_INCLUDED: 'is not part of the BIDS layout',
  BIDS_EXTENSION_MISMATCH: 'is not the kind of file BIDS expects here'
}

const plain = (issue) => (typeof issue.code === 'string' && Object.hasOwn(PLAIN, issue.code) ? PLAIN[issue.code] : null)

function oneLine(issue, root) {
  const where = insideProject(root, issue.file_path) ?? issue.file_path ?? issue.code ?? 'problem'
  let message = plain(issue) ?? String(issue.message ?? '')
  if (root) for (const prefix of [`${root}${sep}`, `${root}/`]) message = message.replaceAll(prefix, '')
  return `${where}: ${message.replace(/\s+/g, ' ').trim()}`
}

// What may be offered for .bidsignore: files and folders BIDS does not know, outside the participant folders. A file in
// a folder that is itself unknown is covered by the folder.
function leftOutOffers(errors, root) {
  const found = errors.filter(plain)
    .map((issue) => ({ path: insideProject(root, issue.file_path), folder: /[\\/]$/.test(issue.file_path ?? '') }))
    .filter(({ path }) => path && !/^(?:sub-|\.)/i.test(path))
  const folders = found.filter((entry) => entry.folder).map((entry) => entry.path)
  const offers = found.map((entry) => entry.path).filter((path) => !folders.some((folder) => path.startsWith(`${folder}/`)))
  return [...new Set(offers)].slice(0, MAX_LISTED_ERRORS)
}

// Files git ignores (Thumbs.db, Office lock files) are never sent, so what the validator says about them does not count.
// Only files that exist: a problem about a missing file stays, whatever git would think of its name.
// ponytail: one git call per named file, at most 200; batch per folder if a study ever has that many.
async function neverSent(runner, root, stdout) {
  const ignored = new Set()
  let issues
  try {
    issues = JSON.parse(stdout).issues.filter((issue) => issue?.severity === 'ERROR')
  } catch {
    return ignored
  }
  const files = [...new Set(issues.map((issue) => issue.file_path))].filter((file) => insideProject(root, file)).slice(0, 200)
  for (const file of files) {
    const info = await lstat(file).catch(() => null)
    if (!info || info.isDirectory()) continue
    // From the file's own folder, so that a nested dataset answers for its files.
    const listed = await runner.run('git', ['-C', dirname(file), 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', basename(file)])
    if (listed.exitCode === 0 && listed.stdout) ignored.add(file)
  }
  return ignored
}

// prism-validator >= 1.20 `--format json`: { valid, issues: [{ code, severity, message, file_path }], summary: { errors } }.
// Warnings never block. PRISM902 means the BIDS check could not run: the data was never judged.
export function interpretReport(stdout, { root, neverSent: unsent = new Set() } = {}) {
  let report
  try {
    report = JSON.parse(stdout)
  } catch {
    return { verdict: 'unknown', reason: 'The validator did not return a readable report.' }
  }
  if (typeof report?.valid !== 'boolean') {
    return { verdict: 'unknown', reason: 'The validator report has no verdict.' }
  }
  const issues = Array.isArray(report.issues) ? report.issues : []
  if (issues.some((issue) => issue?.code === 'PRISM902')) {
    return { verdict: 'unknown', reason: 'The BIDS validator could not run.' }
  }
  const all = issues.filter((issue) => issue?.severity === 'ERROR')
  const errors = all.filter((issue) => !unsent.has(issue.file_path))
  const dropped = all.length - errors.length
  const total = Math.max((report.summary?.errors ?? 0) - dropped, errors.length)
  if ((report.valid || dropped > 0) && total === 0) return { verdict: 'valid' }
  // BIDS_ errors first (they block other tools and must not be cut off behind many PRISM ones); sort is stable.
  const isBids = (issue) => typeof issue.code === 'string' && issue.code.startsWith('BIDS_')
  const ordered = [...errors.filter(isBids), ...errors.filter((issue) => !isBids(issue))]
  const leaveOut = leftOutOffers(ordered, root)
  return {
    verdict: 'invalid',
    errorCount: total,
    errors: ordered.slice(0, MAX_LISTED_ERRORS).map((issue) => oneLine(issue, root)),
    ...(leaveOut.length > 0 ? { leaveOut } : {})
  }
}

const blocked = (code, title, message, extra = {}, commandName = 'save') => ({
  allow: false,
  result: {
    ok: false,
    commandName,
    exitCode: 1,
    stdout: '',
    stderr: '',
    failed: true,
    warnings: [],
    userError: { code, title, message, technicalDetails: '', ...extra }
  }
})

// Save never refuses because of the data check (Send does): it saves and says what the check found.
const saved = (message) => ({ allow: true, saveAll: true, warning: { message } })
const notChecked = (validatorMissing = false) =>
  saved(`Saved. Your data could not be checked, so it cannot be sent yet.${validatorMissing ? ' Open Setup and install the PRISM Validator.' : ''}`)

// "3 problems", "1 problem"; "problems" when the validator gave no count.
const problems = (count) => (count > 0 ? `${count} problem${count === 1 ? '' : 's'}` : 'problems')

const unchecked = (technicalDetails, label) =>
  blocked('PRISM_UNCHECKED', `${label} check could not run`, "Couldn't check your data, so nothing was saved. Try again.", { technicalDetails })

// cache (the badge's, optional): when the check passes, keep() stores that answer for the badge once the save is made.
// The gate itself never reads it.
export async function gateSave({ runner, projectPath, validatorBin, checkValidator, signal, onOutput, onValidate, timeoutMs = DEFAULT_TIMEOUT_MS, cache, sendAfter = false }) {
  let root
  let prism
  let label = 'Data'
  try {
    root = await repoRoot({ runner, projectPath })
    if (!root) return { allow: true, saveAll: false }
    const study = await studyOf({ runner, projectPath: root })
    if (!study.kind) return { allow: true, saveAll: false }
    prism = study.kind === 'prism'
    label = prism ? 'PRISM' : 'BIDS'

    // The save that first makes a project PRISM is exempt, but it must really commit both files: save everything,
    // and refuse while git ignores one (it could then never enter HEAD and the exemption would never end).
    // A BIDS project has no such exemption: it is validated from its first save.
    if (study.introducesPrism) {
      // Not `git check-ignore`: it rejects the literal pathspecs every command here runs with.
      const ignored = await runner.run('git', ['-C', root, 'ls-files', '-z', '--others', '--ignored', '--exclude-standard', '--', BIDS_MARKER, PRISM_MARKER])
      if (ignored.exitCode !== 0) throw new Error(`git could not check what it ignores: ${ignored.stderr || `exit ${ignored.exitCode}`}`)
      const names = ignored.stdout.split('\0').filter(Boolean)
      if (names.length > 0) {
        throw new Error(`${names.join(' and ')} is ignored by git. Remove it from .gitignore so it can be saved.`)
      }
      return { allow: true, saveAll: true }
    }
  } catch (error) {
    return unchecked(String(error.message), label)
  }

  if (!(await checkValidator())) {
    return notChecked(true)
  }

  onValidate?.()
  const args = validatorArgs(projectPath, prism)
  const checked = cache ? await snapshot({ runner, projectPath, validatorBin }).catch(() => null) : null
  const run = await runner.run(validatorBin, validatorArgs(root, prism), { signal, onOutput, timeoutMs })
  if (run.cancelled) {
    return blocked('PRISM_CANCELLED', 'Stopped', 'Stopped, so nothing was saved.')
  }

  // The validator exits non-zero for invalid data, so the report (not the exit code) decides.
  const report = interpretReport(run.stdout, { root, neverSent: await neverSent(runner, root, run.stdout) })
  if (report.verdict === 'valid') {
    const keep = checked && (() => keepForBadge({ runner, projectPath, validatorBin, args, cache, checked, kind: prism ? 'prism' : 'bids' }).catch(() => {}))
    return { allow: true, saveAll: true, ...(keep ? { keep } : {}) }
  }
  if (report.verdict === 'invalid') {
    const n = problems(report.errorCount)
    return saved(sendAfter
      ? `Saved, but not sent: ${n}. Fix them, save again, then send.`
      : `Saved. Not ready to send yet: ${n} in your ${label} data. Fix them, save again, then send.`)
  }
  return notChecked()
}

// After a Save that may be followed by a Send: whether to send, and whether the Save's own check may stand in for the
// Send's. Only when keep() confirms that what was saved is exactly what the validator judged valid.
export async function afterSave(gate) {
  if (gate.warning) return { send: false }
  return (await gate.keep?.()) === true ? { send: true, verdict: 'valid' } : { send: true }
}

// What is not saved in a folder, its nested folders included. On Windows a nested folder sits on an adjusted branch,
// so git calls it modified although nothing is to be saved: only exactly that case is left out.
async function unsaved(runner, folder, depth = 0) {
  const status = await runner.run('git', ['-C', folder, 'status', '--porcelain=v1', '-z', '--untracked-files=all', '--ignore-submodules=none'])
  if (status.exitCode !== 0 || depth > 8) return status
  const left = []
  for (const entry of status.stdout.split('\0').filter(Boolean)) {
    const path = entry.slice(3)
    const inner = join(folder, path)
    if (entry.startsWith(' M ') && (await lstat(inner).catch(() => null))?.isDirectory()) {
      const below = await unsaved(runner, inner, depth + 1)
      const recorded = await runner.run('git', ['-C', folder, 'rev-parse', `:${path}`])
      if (below.exitCode === 0 && below.stdout === '' && recorded.exitCode === 0 && await isAdjustedCommitOn(runner, inner, recorded.stdout.trim())) continue
    }
    left.push(entry)
  }
  return { ...status, stdout: left.join('\0') }
}

// Send refuses BIDS/PRISM data that is unsaved or not valid. Always a fresh check: a kept answer is never trusted.
// Anything that cannot be told (git, validator, report, Stop) refuses.
// verdict: 'valid' is only ever given by the main process, right after a Save whose own check judged exactly the saved
// state (see afterSave). It skips the validator run and nothing else: the unsaved-changes look above still happens.
export async function gateSend({ runner, projectPath, validatorBin, checkValidator, signal, onOutput, timeoutMs = DEFAULT_TIMEOUT_MS, cache, verdict, commandName = 'push' }) {
  const refuse = (code, title, message, extra) => blocked(code, title, message, extra, commandName)
  let root
  let label = 'BIDS'
  try {
    root = await repoRoot({ runner, projectPath })
    if (!root) return { allow: true }
    const study = await studyOf({ runner, projectPath: root })
    if (!study.kind) {
      // No marker now. If one was ever saved on this branch, deleting it must not be a way past the check; and if git
      // cannot say, it counts as "was there".
      const log = await runner.run('git', ['-C', root, 'log', '-1', '--format=%H', '--', BIDS_MARKER, PRISM_MARKER])
      if (log.exitCode === 0 && log.stdout.trim() === '') return { allow: true }
      return refuse('SEND_MARKER_REMOVED', 'Not sent', `This project used to have a ${BIDS_MARKER} (or ${PRISM_MARKER}) and it was removed, so it cannot be checked. Put the file back, save, and send again.`, { technicalDetails: log.exitCode === 0 ? '' : log.stderr || '' })
    }
    label = study.kind === 'prism' ? 'PRISM' : 'BIDS'
    const status = await unsaved(runner, root)
    if (status.exitCode !== 0 || status.stdout !== '') {
      return refuse('SEND_UNSAVED', 'Not sent', 'Save your changes first. Only saved changes are sent, and the check looks at what is saved.', { technicalDetails: status.stderr || '' })
    }
  } catch (error) {
    return refuse('PRISM_UNCHECKED', 'Not sent', "Couldn't check your data, so nothing was sent. Try again.", { technicalDetails: String(error.message) })
  }
  if (verdict === 'valid') return { allow: true }
  const result = await checkProject({ runner, projectPath: root, validatorBin, checkValidator, signal, onOutput, timeoutMs, cache, fresh: true })
  if (result.verdict === 'valid') return { allow: true }
  if (result.verdict === 'invalid') {
    const n = problems(result.errorCount)
    return refuse('PRISM_INVALID', 'Not sent', `Your data doesn't pass the ${label} check yet (${n}). Fix them, save, and send again.`, { items: result.errors })
  }
  if (result.reason === 'validator-missing') {
    return refuse('PRISM_VALIDATOR_MISSING', `${label} validator needed`, `The ${label} check needs a one-time install. Open Setup and click Install under PRISM Validator.`)
  }
  return refuse('PRISM_UNCHECKED', 'Not sent', "Couldn't check your data, so nothing was sent. Try again.")
}

// For the UI badge and Save hints only: the gate above decides on its own and never trusts this.
export async function inspectProject({ runner, projectPath, checkValidator }) {
  const study = await studyOf({ runner, projectPath })
  if (!study.kind) return { ...study, validatorReady: false }
  return { ...study, validatorReady: await checkValidator() }
}

const timesOf = (paths) => Promise.all(paths.map((path) =>
  stat(path).then((info) => (info.isDirectory() ? null : `${info.size}:${info.mtimeMs}`), () => 'gone')))

// The last save, and the size and time of the validator and of every changed file. null when that cannot be told: git
// cannot say, or a changed entry is a folder (a nested dataset), whose own time says nothing about the files in it.
async function snapshot({ runner, projectPath, validatorBin }) {
  const git = (...rest) => runner.run('git', ['-C', projectPath, ...rest])
  const [head, status] = await Promise.all([
    git('rev-parse', 'HEAD'),
    git('status', '--porcelain=v1', '-z', '--untracked-files=all')
  ])
  if (head.failed || status.failed) return null
  const files = status.stdout.split('\0').filter(Boolean).map((entry) => entry.slice(3))
  const times = await timesOf([validatorBin, ...files.map((file) => join(projectPath, file))])
  if (times.includes(null)) return null
  return { head: head.stdout.trim(), status: status.stdout, files, times }
}

const hashOf = (snap, args) => createHash('sha256').update([snap.head, snap.status, ...args, ...snap.times].join('\n')).digest('hex')

// What the folder looks like right now, and how the validator is called. null: cannot be told.
// ponytail: files git ignores are not looked at. The badge is display only and Save checks again itself.
async function fingerprint({ runner, projectPath, validatorBin, args }) {
  const now = await snapshot({ runner, projectPath, validatorBin })
  return now && hashOf(now, args)
}

// Stores "valid" for the folder as it is after the save, only if that is exactly what was checked: nothing left
// unsaved, at most one new commit holding nothing but the files that had changed, and those and the validator untouched.
async function keepForBadge({ runner, projectPath, validatorBin, args, cache, checked, kind }) {
  const git = (...rest) => runner.run('git', ['-C', projectPath, ...rest])
  // From a folder inside the project the badge would ask about that folder only, which was not what was checked.
  const prefix = await git('rev-parse', '--show-prefix')
  if (prefix.failed || prefix.stdout.trim() !== '') return
  const saved = await snapshot({ runner, projectPath, validatorBin })
  if (!saved || saved.status !== '') return
  if (saved.head !== checked.head) {
    const parent = await git('rev-parse', 'HEAD^')
    const diff = await git('diff', '--name-only', '--no-renames', '-z', checked.head, saved.head)
    if (parent.failed || parent.stdout.trim() !== checked.head || diff.failed) return
    if (diff.stdout.split('\0').filter(Boolean).some((file) => !checked.files.includes(file))) return
  }
  const times = await timesOf([validatorBin, ...checked.files.map((file) => join(projectPath, file))])
  if (times.join() !== checked.times.join()) return
  // Kept for the state compared above, not a later look: whatever changes from here on is checked again.
  cache.set(projectPath, { now: hashOf(saved, args), result: { kind, verdict: 'valid' }, at: Date.now() })
  return true // the folder is exactly what the validator judged
}

// The same validator run as the Save check, for the "valid / not valid" badge. Display only: Save runs its own check and
// never trusts this. Never throws and never says "valid" unless the validator did.
// cache (get/set per folder, optional): a folder that is exactly as when it was last judged valid or invalid is not
// validated again. fresh: the person asked to check again.
export async function checkProject({ runner, projectPath, validatorBin, checkValidator, signal, onOutput, timeoutMs = DEFAULT_TIMEOUT_MS, cache, fresh = false, now: clock = Date.now }) {
  let kind = 'bids' // when it cannot even be told what the project is: unchecked, never "no check needed"
  try {
    ;({ kind } = await studyOf({ runner, projectPath }))
    if (!kind) return { kind, verdict: 'none' }
    const prism = kind === 'prism'
    if (!(await checkValidator())) return { kind, verdict: 'unchecked', reason: 'validator-missing' }
    const args = validatorArgs(projectPath, prism)
    const now = cache ? await fingerprint({ runner, projectPath, validatorBin, args }).catch(() => null) : null
    const kept = cache?.get(projectPath)
    if (!fresh && now && kept?.now === now && clock() - (kept.at ?? 0) < KEPT_FOR_MS) return kept.result
    const run = await runner.run(validatorBin, args, { signal, onOutput, timeoutMs })
    if (run.cancelled) return { kind, verdict: 'unchecked', reason: 'cancelled' }
    const report = interpretReport(run.stdout, { root: projectPath, neverSent: await neverSent(runner, projectPath, run.stdout) })
    let result = { kind, verdict: 'unchecked', reason: 'unreadable' }
    if (report.verdict === 'valid') result = { kind, verdict: 'valid' }
    if (report.verdict === 'invalid') result = { kind, ...report }
    if (now && result.verdict !== 'unchecked') cache.set(projectPath, { now, result, at: clock() })
    return result
  } catch {
    return { kind, verdict: 'unchecked', reason: 'failed' }
  }
}
