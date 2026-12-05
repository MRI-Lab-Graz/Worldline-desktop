import { createHash } from 'node:crypto'
import { lstat, stat } from 'node:fs/promises'
import { join } from 'node:path'

export const PRISM_MARKER = 'project.json'
const BIDS_MARKER = 'dataset_description.json'
const MAX_LISTED_ERRORS = 10
const DEFAULT_TIMEOUT_MS = 300000
// A kept badge answer is asked again after this: git does not show everything (ignored files, data fetched or dropped).
const KEPT_FOR_MS = 7 * 24 * 60 * 60 * 1000

// lstat, not access: an annexed marker file whose content isn't fetched is a dangling symlink,
// and the project is still a PRISM/BIDS project (the validator then fails closed on the missing file).
const hasFile = (projectPath, name) => lstat(join(projectPath, name)).then(() => true, () => false)
export const isPrismProject = (projectPath) => hasFile(projectPath, PRISM_MARKER)
export const isBidsProject = (projectPath) => hasFile(projectPath, BIDS_MARKER)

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

// `git cat-file -e HEAD:project.json` exits 128 when the file is not in HEAD or there is no HEAD
// yet: this save introduces project.json, so validation starts with the next one.
export async function isConversionSave({ runner, projectPath }) {
  const result = await runner.run('git', ['-C', projectPath, 'cat-file', '-e', `HEAD:${PRISM_MARKER}`])
  if (result.exitCode === 0) return false
  if (result.exitCode === 128) return true
  throw new Error(`git could not check ${PRISM_MARKER}: ${result.stderr || `exit ${result.exitCode}`}`)
}

const oneLine = (issue) => `${issue.file_path ?? issue.code ?? 'problem'}: ${String(issue.message ?? '').replace(/\s+/g, ' ').trim()}`

// prism-validator >= 1.20 `--format json`: { valid, issues: [{ code, severity, message, file_path }], summary: { errors } }.
// Warnings never block. PRISM902 means the BIDS check could not run: the data was never judged.
export function interpretReport(stdout) {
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
  const errors = issues.filter((issue) => issue?.severity === 'ERROR')
  const total = Math.max(report.summary?.errors ?? 0, errors.length)
  if (report.valid && total === 0) return { verdict: 'valid' }
  // BIDS_ errors first (they block other tools and must not be cut off behind many PRISM ones); sort is stable.
  const isBids = (issue) => typeof issue.code === 'string' && issue.code.startsWith('BIDS_')
  const ordered = [...errors.filter(isBids), ...errors.filter((issue) => !isBids(issue))]
  return { verdict: 'invalid', errorCount: total, errors: ordered.slice(0, MAX_LISTED_ERRORS).map(oneLine) }
}

const blocked = (code, title, message, extra = {}) => ({
  allow: false,
  result: {
    ok: false,
    commandName: 'save',
    exitCode: 1,
    stdout: '',
    stderr: '',
    failed: true,
    warnings: [],
    userError: { code, title, message, technicalDetails: '', ...extra }
  }
})

const unchecked = (technicalDetails, label = 'PRISM') =>
  blocked('PRISM_UNCHECKED', `${label} check could not run`, "Couldn't check your data, so nothing was saved. Try again.", { technicalDetails })

// cache (the badge's, optional): when the check passes, keep() stores that answer for the badge once the save is made.
// The gate itself never reads it.
export async function gateSave({ runner, projectPath, validatorBin, checkValidator, signal, onOutput, onValidate, timeoutMs = DEFAULT_TIMEOUT_MS, cache }) {
  let root
  let prism
  let label = 'PRISM'
  try {
    root = await repoRoot({ runner, projectPath })
    if (!root) return { allow: true, saveAll: false }
    prism = await isPrismProject(root)
    if (!prism && !(await isBidsProject(root))) return { allow: true, saveAll: false }
    if (!prism) label = 'BIDS'

    // The save that introduces project.json is exempt, but it must really commit it: save everything,
    // and refuse while git ignores the file (it could then never enter HEAD and the exemption would never end).
    // A BIDS project has no such exemption: it is validated from its first save.
    if (prism && (await isConversionSave({ runner, projectPath: root }))) {
      const ignored = await runner.run('git', ['-C', root, 'check-ignore', '-q', PRISM_MARKER])
      if (ignored.exitCode === 0) throw new Error(`${PRISM_MARKER} is ignored by git. Remove it from .gitignore so it can be saved.`)
      return { allow: true, saveAll: true }
    }
  } catch (error) {
    return unchecked(String(error.message), label)
  }

  if (!(await checkValidator())) {
    return blocked(
      'PRISM_VALIDATOR_MISSING',
      `${label} validator needed`,
      `The ${label} check needs a one-time install. Open Setup and click Install under PRISM Validator.`
    )
  }

  onValidate?.()
  const args = validatorArgs(projectPath, prism)
  const checked = cache ? await snapshot({ runner, projectPath, validatorBin }).catch(() => null) : null
  const run = await runner.run(validatorBin, validatorArgs(root, prism), { signal, onOutput, timeoutMs })
  if (run.cancelled) return unchecked('Cancelled.', label)

  // The validator exits non-zero for invalid data, so the report (not the exit code) decides.
  const report = interpretReport(run.stdout)
  if (report.verdict === 'valid') {
    const keep = checked && (() => keepForBadge({ runner, projectPath, validatorBin, args, cache, checked, kind: prism ? 'prism' : 'bids' }).catch(() => {}))
    return { allow: true, saveAll: true, ...(keep ? { keep } : {}) }
  }
  if (report.verdict === 'invalid') {
    const count = report.errorCount
    const problems = count > 0 ? ` (${count} problem${count === 1 ? '' : 's'})` : ''
    return blocked(
      'PRISM_INVALID',
      `${label} check failed`,
      `Your data doesn't pass the ${label} check yet${problems}. Fix them and save again.`,
      { items: report.errors }
    )
  }
  return unchecked([report.reason, run.stderr].filter(Boolean).join('\n'), label)
}

// For the UI badge and Save hints only: the gate above decides on its own and never trusts this.
export async function inspectProject({ runner, projectPath, checkValidator }) {
  const prism = await isPrismProject(projectPath)
  if (!prism && !(await isBidsProject(projectPath))) {
    return { kind: null, validatorReady: false, introducesPrism: false }
  }
  const validatorReady = await checkValidator()
  const introducesPrism = prism ? await isConversionSave({ runner, projectPath }).catch(() => false) : false
  return { kind: prism ? 'prism' : 'bids', validatorReady, introducesPrism }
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

// What the folder looks like right now, and how the validator is called. null: cannot be told.
// ponytail: files git ignores are not looked at. The badge is display only and Save checks again itself.
async function fingerprint({ runner, projectPath, validatorBin, args }) {
  const now = await snapshot({ runner, projectPath, validatorBin })
  return now && createHash('sha256').update([now.head, now.status, ...args, ...now.times].join('\n')).digest('hex')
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
  const state = await fingerprint({ runner, projectPath, validatorBin, args })
  if (state) cache.set(projectPath, { now: state, result: { kind, verdict: 'valid' }, at: Date.now() })
}

// The same validator run as the Save check, for the "valid / not valid" badge. Display only: Save runs its own check and
// never trusts this. Never throws and never says "valid" unless the validator did.
// cache (get/set per folder, optional): a folder that is exactly as when it was last judged valid or invalid is not
// validated again. fresh: the person asked to check again.
export async function checkProject({ runner, projectPath, validatorBin, checkValidator, signal, onOutput, timeoutMs = DEFAULT_TIMEOUT_MS, cache, fresh = false, now: clock = Date.now }) {
  const prism = await isPrismProject(projectPath)
  if (!prism && !(await isBidsProject(projectPath))) return { kind: null, verdict: 'none' }
  const kind = prism ? 'prism' : 'bids'
  try {
    if (!(await checkValidator())) return { kind, verdict: 'unchecked', reason: 'validator-missing' }
    const args = validatorArgs(projectPath, prism)
    const now = cache ? await fingerprint({ runner, projectPath, validatorBin, args }).catch(() => null) : null
    const kept = cache?.get(projectPath)
    if (!fresh && now && kept?.now === now && clock() - (kept.at ?? 0) < KEPT_FOR_MS) return kept.result
    const run = await runner.run(validatorBin, args, { signal, onOutput, timeoutMs })
    if (run.cancelled) return { kind, verdict: 'unchecked', reason: 'cancelled' }
    const report = interpretReport(run.stdout)
    let result = { kind, verdict: 'unchecked', reason: 'unreadable' }
    if (report.verdict === 'valid') result = { kind, verdict: 'valid' }
    if (report.verdict === 'invalid') result = { kind, verdict: 'invalid', errorCount: report.errorCount, errors: report.errors }
    if (now && result.verdict !== 'unchecked') cache.set(projectPath, { now, result, at: clock() })
    return result
  } catch {
    return { kind, verdict: 'unchecked', reason: 'failed' }
  }
}
