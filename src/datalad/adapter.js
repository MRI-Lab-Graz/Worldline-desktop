import { randomUUID } from 'node:crypto'
import { existsSync } from 'node:fs'
import { lstat, mkdir, open, readdir, readFile, readlink, realpath, rm, writeFile } from 'node:fs/promises'
import { basename, extname, isAbsolute, join, relative, resolve, sep } from 'node:path'
import { mapAtOnce } from './at-once.js'
import { formatEnvironmentDiagnostics } from './diagnostics.js'
import { ANALYSIS_REFUSAL_TITLE, mapCommandError, MERGE_PREFLIGHT_ERRORS } from './errors.js'
import { inClosedProject } from './closed-raw.js'
import { analysisRefusal, isAdjustedCommitOn, checkSend, inAnalysis, watchRun, mergesRawData, readjust, inDerivatives } from './analysis.js'
import { parseSshAddress } from '../gui/ssh-browse.js'
import { localPath } from '../gui/folder-trust.js'
import { wantedOrigin, ensureSshArgs, parseEnsureOutput, explainSshFailure, safeReason } from './subject-remotes.js'
import { redactUrlCredentials } from './redact.js'
import { repairNestedVersions } from './adjusted-versions.js'
import { BIDS_MARKER, PRISM_MARKER, folderStudy, isStudyDescription, readMarker, studyOf } from './prism-gate.js'
import { foldersBehind, foldersToSend } from './send-plan.js'
import { noteInCommandLog } from './command-log.js'
import { createPushCounter } from './result-counter.js'
import { ProcessRunner } from './process-runner.js'
import { ADJUSTED_BRANCH_PATTERN } from './branch-pattern.js'
import { MAC_PRIVATE_BIN } from './resolve-tool.js'
import { parseGitStatusPorcelain, parseUnmerged, parseMergeBranch } from './status.js'
import {
  assertCommandRequest,
  buildCommandResult
} from './schema.js'

const NEST_WORKERS = 4

// What "Get updates" merges into the branch, chosen as `datalad update --merge` chooses it: the server's copy of
// the branch, plus the "synced/" branches git-annex merges with it. Returns {incoming, adjusted, problem?}.
// `prefer`: in a nested folder, the server the project itself takes from.
async function updateSources(git, prefer) {
  const head = await git('symbolic-ref', '-q', 'HEAD')
  const current = head.failed ? null : head.stdout.trim().replace(/^refs\/heads\//, '')
  const adjusted = ADJUSTED_BRANCH_PATTERN.test(current ?? '')
  const branch = ADJUSTED_BRANCH_PATTERN.exec(current ?? '')?.[1] ?? current
  const none = (problem) => ({ incoming: [], adjusted, problem })

  const listed = await git('config', '--get-regexp', '^remote\\..*\\.url$')
  if (listed.failed && listed.exitCode !== 1) {
    return none('The servers of this folder could not be read.')
  }
  const remotes = [...(listed.failed ? '' : listed.stdout).matchAll(/^remote\.(.+)\.url /gm)].map((match) => match[1])
  if (remotes.length === 0) {
    return none() // no server: nothing to get
  }
  if (!branch) {
    return none('Could not determine update target: this folder is on no branch.')
  }
  let remote = remotes.includes(prefer) ? prefer : remotes[0]
  let target = `refs/remotes/${remote}/${branch}`
  if (remotes.length > 1 && remote !== prefer) {
    remote = (await git('config', '--get', `branch.${branch}.remote`)).stdout?.trim()
    if (!remotes.includes(remote)) {
      return none('Multiple siblings, please specify from which to update.')
    }
    const upstream = await git('rev-parse', '--verify', '-q', '--symbolic-full-name', '--end-of-options', `${branch}@{upstream}`)
    if (upstream.failed) {
      return none(`Could not determine update target: the branch "${branch}" is not set to take from any branch of ${remote}.`)
    }
    target = upstream.stdout.trim()
  }

  const annex = !(await git('config', '--get', 'annex.uuid')).failed
  const names = [target, adjusted && `refs/remotes/${remote}/synced/${branch}`, annex && `refs/heads/synced/${branch}`]
  const incoming = []
  for (const name of names.filter(Boolean)) {
    const found = await git('rev-parse', '--verify', '-q', '--end-of-options', name)
    if (!found.failed) {
      incoming.push({ ref: found.stdout.trim(), name })
    } else if (name === target && !adjusted) {
      return none(`Could not determine update target: the server has no branch "${branch}".`)
    }
  }
  return { incoming, adjusted, branch, remote }
}

const VARIANT = /\.variant-[0-9a-f]{4}(?=\.[^/]*$|$)/

// One plain folder name directly in the project. Never a name git or DataLad use themselves: ".git." and "git~1" reach
// .git on Windows.
function isPlainNestName(relativePath) {
  const base = String(relativePath).replace(/[. ]+$/, '').toLowerCase()
  return !(
    !isSafeRelativeSubdatasetPath(relativePath) || /[\u0000-\u001f\\/]/.test(relativePath) ||
    base === '.git' || base === '.datalad' || /^git~\d+$/.test(base)
  )
}

// Results are not given nested datasets of their own, whether or not the project has analyses. Existing ones stay.
const isDerivatives = (path) => inDerivatives(String(path).replaceAll('\\', '/').replace(/^(\.\/)+/, ''))
const NEVER_NESTED = { code: 'DERIVATIVES_NEVER_NESTED', message: 'derivatives is never made into a nested dataset. Its files are saved like other files.' }
const refusedNesting = (commandName) => buildCommandResult(
  commandName,
  { command: 'git', args: [], exitCode: 1, stdout: '', stderr: NEVER_NESTED.message, failed: true },
  { ...NEVER_NESTED, title: 'Not nested', technicalDetails: '' }
)

function removedFolderMessage(paths) {
  const names = paths.slice(0, 5).join(', ') + (paths.length > 5 ? ` and ${paths.length - 5} more` : '')
  const one = paths.length === 1
  return `${names} ${one ? 'was' : 'were'} removed from this project, but ${one ? 'the folder is' : 'the folders are'} still on this computer. ` +
    `Saving now would put ${one ? 'it' : 'them'} back. Move ${one ? 'it' : 'them'} out of the project or delete ${one ? 'it' : 'them'}, then try again.`
}

// Below this a full send is quick enough.
const MIN_FOLDERS_TO_PLAN = 3

export const CURATED_COMMANDS = new Set([
  'cloneInstall',
  'createProject',
  'createSubdataset',
  'nestSubdataset',
  'nestSubdatasets',
  'get',
  'save',
  'update',
  'push',
  'disconnectRemote',
  'createBranch',
  'switchBranch',
  'createBranchAt',
  'merge',
  'finishMerge',
  'abortMerge',
  'restoreFileFromCommit',
  'discardChanges',
  'unlock',
  'drop',
  'dropReckless',
  'createTag',
  'pushTags',
  'verify',
  'addRemote',
  'fetchRemote',
  'run'
])
// What `git init --bare` creates: the only things cleaned up after a failed folder-remote setup.
const BARE_REPOSITORY_ENTRIES = ['HEAD', 'config', 'description', 'hooks', 'info', 'objects', 'refs', 'branches', 'packed-refs']
// Names a nested folder may not have inside a backup folder, which is itself a repository. Compared without case and
// without trailing dots or spaces (Windows ignores both); "git~1" is Windows' short name for ".git".
const BACKUP_OWN_NAMES = new Set([...BARE_REPOSITORY_ENTRIES, 'annex', 'git~1'].map((name) => name.toLowerCase()))

// Why nothing may be written at <backup>/<segments>, or null. Never follows a link out of the backup folder.
async function unfitBackupPlace(backup, segments) {
  // A backslash is a second separator on Windows: it would hide a folder name, or a junction, from these checks.
  if (segments.some((name) => name.startsWith('.') || name.includes('\\') || BACKUP_OWN_NAMES.has(name.replace(/[. ]+$/, '').toLowerCase()))) {
    return 'a folder with this name cannot be kept in a backup folder'
  }
  let at = backup
  for (const name of segments) {
    at = join(at, name)
    const info = await lstat(at).catch(() => null)
    if (info && !info.isDirectory()) return 'something else is already in its place in the backup folder'
  }
  return null
}
const MAX_SUBDATASET_DEPTH = 8 // symlinked or hostile nesting cannot recurse forever
const COMMIT_HASH_PATTERN = /^[0-9a-f]{4,64}$/i
// Windows folders sit on git-annex's adjusted branch, whose own commit touches every file and is never sent: not a save.
const NOT_ADJUSTED_COMMIT = ['--invert-grep', '--grep=^git-annex adjusted branch$']
const SAVE_PATHS_LIMIT = 200 // more changed entries than this are not listed on the command line (Windows limit)
export const DIFF_DEFAULT_LINES = 500
export const DIFF_MAX_LINES = 20_000
// A diff must never run a program named by repository content (diff.<driver>.command, textconv, GIT_EXTERNAL_DIFF).
export const DIFF_SAFE_FLAGS = ['--no-ext-diff', '--no-textconv', '--no-color', '--no-renames']
const UNTRACKED_READ_LIMIT = 1024 * 1024 // an untracked file is shown from its first MiB at most
const ANNEX_KEY_SIZE = /-s(\d+)--/

// True when `file` is strictly inside `folder`; also right for a filesystem or drive root ("/", "E:\\").
export function isInsideFolder(folder, file) {
  const path = relative(folder, file)
  return path !== '' && path !== '..' && !path.startsWith(`..${'/'}`) && !path.startsWith('..\\') && !isAbsolute(path)
}

function isSafeRelativePath(value) {
  return (
    typeof value === 'string' &&
    value.length > 0 &&
    !value.includes('\0') &&
    !isAbsolute(value) &&
    !/^[A-Za-z]:/.test(value) &&
    !value.split(/[\\/]/).includes('..')
  )
}
// Version (tag) and remote names typed by the user: plain ASCII, no ref syntax git would interpret.
export const SAFE_NAME_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]{0,99}$/
function isSafeName(name) {
  return SAFE_NAME_PATTERN.test(name) && !name.includes('..') && !name.endsWith('.lock') && !name.endsWith('.')
}
// A check of the server runs by itself: it must never wait for someone to type, nor long.
const CHECK_ENV = { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never' }
const CHECK_TIMEOUT_MS = 20_000
// A fetch never runs the folder's hooks, never asks for a password and never cleans up on its own.
const SAFE_FETCH_SETTINGS = ['core.hooksPath=/dev/null', 'protocol.ext.allow=never', 'gc.auto=0', 'maintenance.auto=false', 'core.askPass=', 'credential.interactive=false']
const FETCH_TIMEOUT_MS = 10 * 60_000 // a whole remote's history, started by a click

function assertSafeRemoteName(name) {
  if (!isSafeName(name)) {
    throw new Error(`Invalid remote name: ${name}. Use letters, digits, dot, dash or underscore.`)
  }
}
// "I fixed it myself" looks for leftover markers in text files up to this size; a bigger file is taken at its word.
const MAX_MARKER_SCAN_BYTES = 10 * 1024 * 1024
async function hasConflictMarkers(file) {
  const info = await lstat(file).catch(() => null)
  if (!info?.isFile() || info.size > MAX_MARKER_SCAN_BYTES) {
    return false
  }
  const content = await readFile(file, 'utf8')
  // Both ends: a lone ======= is an ordinary Markdown heading underline.
  return /^<{7}( |$)/m.test(content) && /^>{7}( |$)/m.test(content)
}

// PRISM.Version in a new project.json names the PRISM that added it: the validator the app ships
// (build/prism-requirements.txt; a test keeps the two equal).
const PRISM_MARKER_VERSION = '1.27.1'
// Detection probes must answer promptly; a hung one falls back to the
// .datalad/config marker instead of stalling project open. Kept below the e2e
// driver's 60s openProject wait.
const BIDS_SUBJECT_DIR_PATTERN = /^sub-[A-Za-z0-9._-]+$/
// Top-level BIDS folder names nested/detected alongside sub-* subject dirs.
const BIDS_TOP_LEVEL_DIR_NAMES = ['rawdata', 'derivatives', 'sourcedata']
// Written to each dataset's .git/info/exclude (untracked, local-only) rather
// than the shared .gitignore — these are artifacts of the researcher's own
// OS, not something to commit and push to collaborators/the studies server.
const OS_NOISE_PATTERNS = ['.DS_Store', '._*', 'Thumbs.db', 'desktop.ini', '~$*'] // ~$*: Office lock files
// pip/pipx launchers embed the installing Python's path; these are the OS errors when it is gone.
const BROKEN_LAUNCHER_PATTERN = /(fatal error in launcher|bad interpreter)/i
const NO_COMMITS_PATTERN = /(does not have any commits yet|has no commits yet)/i

// macOS: the python of the private environment macos-install.sh builds, when it exists.
function macPrivatePython() {
  const python = join(MAC_PRIVATE_BIN, 'python3')
  return process.platform === 'darwin' && existsSync(python) ? python : null
}

// For a project with analyses: only the branch being sent goes, under its own name, and nested folders only when
// named. The project's own settings cannot change that (a branch set to follow the raw data would be sent into it).
const SAFE_SEND_ENV = Object.fromEntries([['push.default', 'current'], ['push.recurseSubmodules', 'no'], ['submodule.recurse', 'false'], ['push.followTags', 'false']]
  .flatMap(([key, value], index) => [[`GIT_CONFIG_KEY_${index}`, key], [`GIT_CONFIG_VALUE_${index}`, value]])
  .concat([['GIT_CONFIG_COUNT', '4']]))

// A nested folder without that remote makes `datalad push -r` fail although everything else is sent (it carries on).
// Returns those folders only when that is the one thing that went wrong; anything unexpected stays a failure.
// `folder`: the nested folder the push ran in, if not the project itself.
function onlyMissingNestedRemote(result, remoteName, folder = '') {
  if (!remoteName || result.exitCode !== 1 || result.cancelled || result.timedOut) return null
  const lines = `${result.stdout}\n${result.stderr}`.split(/\r?\n/)
  if (lines.some((line) => /^(fatal|error):|\[ERROR\s*\]/i.test(line))) return null
  const suffix = ` (dataset) [Unknown target sibling '${remoteName}'.]`
  const folders = []
  // A nested folder sent on its own that has no server at all says it differently.
  const noTargets = `publish(error): . [Unknown push target '${remoteName}'. No targets configured in dataset.]`
  for (const line of lines.filter((entry) => /^\w+\((error|impossible)\):/.test(entry))) {
    if (folder && line === noTargets) {
      folders.push(folder)
      continue
    }
    const named = line.startsWith('publish(error): ') && line.endsWith(suffix) ? line.slice('publish(error): '.length, -suffix.length) : ''
    if (!named || (named === '.' && !folder)) return null
    folders.push(folder ? (named === '.' ? folder : `${folder}/${named}`) : named)
  }
  return folders.length > 0 ? folders : null
}

export class DataLadAdapter {
  #analysisGate
  #checkSend
  #watchRun

  // analysisGate, sendCheck, runWatch: replaced only by tests that pin a command's own git calls; the app always uses
  // the defaults.
  constructor({ runner, privatePython = macPrivatePython(), analysisGate = analysisRefusal, sendCheck = checkSend, runWatch = watchRun } = {}) {
    this.#analysisGate = analysisGate
    this.#checkSend = sendCheck
    this.#watchRun = runWatch
    this.runner = runner ?? new ProcessRunner()
    this.privatePython = privatePython
  }

  async checkEnvironment() {
    const [python, datalad, gitAnnex] = await Promise.all([
      this.#checkPython(),
      this.#checkTool('datalad', ['--version']),
      this.#checkTool('git', ['annex', 'version'])
    ])

    const issues = []

    if (!python.available) {
      issues.push({
        code: 'PYTHON_MISSING',
        message: 'Python 3 is required but not available.'
      })
    }

    if (!datalad.available && python.available && BROKEN_LAUNCHER_PATTERN.test(datalad.details ?? '')) {
      issues.push({
        code: 'DATALAD_BROKEN_LAUNCHER',
        message: 'DataLad was installed with a Python that no longer exists.',
        recovery: `DataLad was installed with a Python that no longer exists. Reinstall it with: ${python.command} -m pip install --force-reinstall --no-deps datalad`
      })
    } else if (!datalad.available) {
      issues.push({
        code: 'DATALAD_MISSING',
        message: 'DataLad is not available in PATH.'
      })
    }

    if (!gitAnnex.available) {
      issues.push({
        code: 'GIT_ANNEX_MISSING',
        message: 'git-annex support is not available.'
      })
    }

    const diagnostics = {
      python,
      datalad,
      gitAnnex,
      supported: issues.length === 0,
      issues
    }

    return {
      ...diagnostics,
      report: formatEnvironmentDiagnostics(diagnostics)
    }
  }

  async detectProject(projectPath) {
    await this.#ensureGitProject(projectPath)

    // Decided from two files, no DataLad process: `datalad status`/`subdatasets` cost 0.2-0.4 s of Python start
    // on every project open (more on Windows) and the app already fell back to these files anyway.
    const isDataset = await fileExists(join(projectPath, '.datalad', 'config'))
    // BIDS or PRISM by what the files say. Display and nesting only: if git cannot say what was saved, the folder is
    // judged alone (the Save check decides for itself and refuses then).
    const study = await studyOf({ runner: this.runner, projectPath }).catch(() => folderStudy(projectPath))
    const isBids = study.kind !== null
    const bidsReason = isBids ? `Checked as BIDS because of ${BIDS_MARKER} at the project root.` : null

    if (!isDataset) {
      return {
        projectPath,
        classification: 'git',
        reason: 'No .datalad/config found, so this is a plain Git project.',
        isBids,
        bidsReason
      }
    }

    const hasSubdatasets = await this.#hasRegisteredSubdatasets(projectPath)
    return {
      projectPath,
      classification: hasSubdatasets ? 'superdataset' : 'dataset',
      reason: hasSubdatasets
        ? 'Found .datalad/config and registered subdatasets in .gitmodules.'
        : 'Found .datalad/config and no registered subdatasets.',
      classificationSource: { dataset: 'metadata', subdatasets: 'metadata' },
      isBids,
      bidsReason
    }
  }

  // Lightweight, git-agnostic probe for the Create Project flow: the target
  // folder isn't a repo yet at this point, so detectProject (which requires
  // one) doesn't apply. Never throws — an unreadable/nonexistent folder is
  // just "not BIDS-like", not an error worth surfacing here.
  async inspectBidsCandidate(folderPath) {
    let entries
    try {
      entries = await readdir(folderPath, { withFileTypes: true })
    } catch (error) {
      // ENOENT: nothing there yet. Anything else (a file, no permission): something is there, so not free to create into.
      const missing = error.code === 'ENOENT'
      return { folderPath, exists: !missing, isDirectory: false, isEmpty: missing }
    }

    const names = new Set(entries.map((entry) => entry.name))
    const subjectDirs = entries
      .filter((entry) => entry.isDirectory() && BIDS_SUBJECT_DIR_PATTERN.test(entry.name))
      .map((entry) => entry.name)
    // What the page says it found. By what the files say; folder names alone make nothing a study.
    const study = (await folderStudy(folderPath)).kind ?? 'plain'
    const isRepository = names.has('.git') || names.has('.datalad')

    return { folderPath, exists: true, isDirectory: true, isEmpty: entries.length === 0, isRepository, study, subjects: subjectDirs.length }
  }

  // For the pre-publish list: is there a README and a license file in the top folder? Names only, nothing is opened
  // or followed. A link counts only when it is an annexed file (locked: a link into .git/annex). null = not readable.
  async readTopLevelDocs(projectPath) {
    const entries = await readdir(projectPath, { withFileTypes: true }).catch(() => null)
    if (!entries) return null
    const has = async (name) => {
      for (const entry of entries.filter((candidate) => name.test(candidate.name))) {
        if (entry.isFile()) return true
        if (!entry.isSymbolicLink()) continue
        const target = await readlink(join(projectPath, entry.name)).catch(() => '')
        if (target.replaceAll('\\', '/').includes('.git/annex/objects/')) return true
      }
      return false
    }
    return { readme: await has(/^readme(\..+)?$/i), license: await has(/^(licen[cs]e|copying)(\..+)?$/i) }
  }

  // For the pre-publish list: License and Authors from dataset_description.json, and nothing else. null = no such
  // file (a folder or a link there counts as none, never followed); { unreadable: true } = there, but unreadable or too big.
  async readDatasetDescription(projectPath) {
    const file = join(projectPath, 'dataset_description.json')
    const info = await lstat(file).catch(() => null)
    if (!info?.isFile()) return null
    if (info.size > 1024 * 1024) return { unreadable: true }
    try {
      const { License, Authors } = JSON.parse((await readFile(file, 'utf8')).replace(/^\ufeff/, ''))
      return { License, Authors }
    } catch {
      return { unreadable: true }
    }
  }

  // Makes a folder BIDS when the person says it is one: a new BIDS project, or the tick for a study folder. Writes
  // dataset_description.json, or adds the missing BIDSVersion to it. A file that already names a version, or cannot be
  // read, is left as it is.
  async ensureBidsMarker(projectPath, metadata = {}) {
    const markerPath = join(projectPath, BIDS_MARKER)
    const onDisk = await lstat(markerPath).catch(() => null)
    if (onDisk && !onDisk.isFile()) return { created: false, markerPath }
    const current = await readMarker(markerPath)
    const fields = current !== null && typeof current === 'object' && !Array.isArray(current) ? current : null
    if (current !== undefined && (!fields || isStudyDescription(fields))) {
      return { created: false, markerPath }
    }

    const name = metadata.name?.trim() || basename(projectPath)
    const description = { ...(fields ?? { Name: name, DatasetType: 'raw' }), BIDSVersion: '1.8.0' }
    // PRISM requires both; only what the person typed is written, and never over what is there.
    for (const [key, typed] of [['Authors', metadata.authors], ['Keywords', metadata.keywords]]) {
      const values = (Array.isArray(typed) ? typed : []).filter((value) => typeof value === 'string').map((value) => value.trim()).filter(Boolean).slice(0, 50)
      if (values.length > 0 && description[key] === undefined) description[key] = values
    }
    const content = `${JSON.stringify(description, null, 2)}\n`
    await writeFile(markerPath, content, { encoding: 'utf8', flag: current === undefined ? 'wx' : 'w' })
    return { created: true, markerPath }
  }

  // Adds one file or folder to .bidsignore, BIDS' own way to keep something in a study without checking it. Only what
  // exists, outside the participant folders (there a misnamed scan would be hidden), and never through a link.
  async leaveOutOfCheck(projectPath, relativePath) {
    await this.#ensureGitProject(projectPath)
    const refuse = () => new Error('This cannot be left out of the check.')
    if (typeof relativePath !== 'string' || /[\r\n\0\\]/.test(relativePath)) throw refuse()
    const segments = relativePath.split('/')
    if (isAbsolute(relativePath) || segments.some((name) => !name || name.startsWith('.')) || /^sub-/i.test(segments[0])) throw refuse()
    if (!(await lstat(join(projectPath, ...segments)).catch(() => null))) throw refuse()

    const file = join(projectPath, '.bidsignore')
    const refusal = await this.#analysisGate(this.runner, 'addIgnorePatterns', { projectPath, paths: ['.bidsignore'] })
    if (refusal) throw Object.assign(new Error(refusal.message), { code: refusal.code })
    const info = await lstat(file).catch(() => null)
    if (info && !info.isFile()) throw new Error('.bidsignore is a link or a folder, so nothing was changed.')
    const content = info ? await readFile(file, 'utf8') : ''
    const line = `/${segments.join('/').replace(/[*?[\]]/g, '\\$&').replace(/ $/, '\\ ')}`
    if (content.split(/\r?\n/).includes(line)) return { added: false }
    const joined = content === '' || content.endsWith('\n') ? content : `${content}\n`
    await writeFile(file, `${joined}${line}\n`, { encoding: 'utf8', flag: info ? 'w' : 'wx' })
    return { added: true }
  }

  // The least PRISM Studio's own new project.json holds (_create_project_metadata, new_marker), so a new folder is
  // recognised and checkable as PRISM. Never overwrites ('wx'); a folder or link there is refused, never followed.
  async ensurePrismMarker(projectPath, metadata = {}) {
    const markerPath = join(projectPath, PRISM_MARKER)
    const existing = await lstat(markerPath).catch(() => null)
    if (existing) {
      if (existing.isFile()) return { created: false, markerPath }
      throw new Error(`${PRISM_MARKER} is a folder or a link, not a file. Nothing was written.`)
    }
    const project = {
      name: metadata.name?.trim() || basename(projectPath),
      paths: { sourcedata: 'sourcedata' },
      governance: { funding: [], ethics_approvals: [], contacts: [], preregistration: '', data_access: '', notes: '' },
      TaskDefinitions: {},
      PRISM: { Version: PRISM_MARKER_VERSION }
    }
    await writeFile(markerPath, `${JSON.stringify(project, null, 2)}\n`, { encoding: 'utf8', flag: 'wx' })
    return { created: true, markerPath }
  }

  // Unlike inspectBidsCandidate (a pre-git folder probe), this runs against
  // an already-existing project — used to find BIDS-like top-level folders
  // that exist on disk but aren't yet registered as subdatasets, whether
  // that's because they came in flat from a remote clone, were already
  // sitting there when the project was opened, or are new since the last
  // check. Self-limiting: once everything is nested this returns [], so
  // calling it on every project open/detect is naturally a no-op.
  // `onlyNew`: only folders the project has never saved (and that hold files and are no repository yet). Converting a
  // saved folder takes its files out of the project, so that never happens on its own after the first setup.
  // Nesting saves. So while nothing of the person's is saved yet (a study folder just turned into a project), opening
  // (`at: 'open'`) nests nothing and the first Save (`at: 'save'`) sets up every folder; later Saves only subjects.
  async findUnnestedBidsCandidates(projectPath, { onlyNew = false, at } = {}) {
    if (at) {
      const untouched = await this.#nothingOfTheirsSaved(projectPath)
      if (at === 'open' && untouched) return []
      const found = await this.findUnnestedBidsCandidates(projectPath, { onlyNew })
      return at === 'save' && !untouched ? found.filter((name) => name.startsWith('sub-')) : found
    }
    const registered = new Set(await this.#readSubdatasetPathsFromGitModules(projectPath))

    let entries
    try {
      entries = await readdir(projectPath, { withFileTypes: true })
    } catch {
      return []
    }

    const candidates = entries
      .filter((entry) => entry.isDirectory() && !registered.has(entry.name))
      .filter((entry) => BIDS_SUBJECT_DIR_PATTERN.test(entry.name) || BIDS_TOP_LEVEL_DIR_NAMES.includes(entry.name))
      .map((entry) => entry.name)
      .filter((name) => !isDerivatives(name))
    if (!onlyNew) return candidates
    // Nesting is decided once per project: a flat one (subjects saved as ordinary folders, none nested) stays flat.
    if (![...registered].some((name) => name.startsWith('sub-'))) {
      const saved = await this.runner.run('git', ['-C', projectPath, 'ls-tree', '-z', 'HEAD'])
      const trees = saved.failed ? [] : saved.stdout.split('\0').map((entry) => /^\d+ tree [0-9a-f]+\t(.*)$/s.exec(entry)?.[1])
      if (trees.some((name) => name && BIDS_SUBJECT_DIR_PATTERN.test(name))) return []
    }

    const fresh = []
    for (const name of candidates) {
      if (await fileExists(join(projectPath, name, '.git'))) continue
      const saved = await this.runner.run('git', ['-C', projectPath, 'ls-files', '--', name])
      if (saved.failed || saved.stdout.trim()) continue
      const unsaved = await this.runner.run('git', ['-C', projectPath, 'ls-files', '--others', '--exclude-standard', '--', name])
      if (!unsaved.failed && unsaved.stdout.trim()) fresh.push(name)
    }
    return fresh
  }

  // true: the last save holds only what creating the project wrote. A git error: false.
  async #nothingOfTheirsSaved(projectPath) {
    const saved = await this.runner.run('git', ['-C', projectPath, 'ls-tree', '--name-only', '-z', 'HEAD'])
    return !saved.failed && saved.stdout.split('\0').every((name) => ['', '.datalad', '.gitattributes'].includes(name))
  }

  // A merge records the other branch's subdataset commits but leaves each checkout where it was; a later Save would
  // record the old checkout again and undo the merge. Move each installed subdataset forward when that is a plain
  // fast-forward of a clean checkout, and say so when it is not. Local only; nothing is fetched.
  async syncSubdatasets(projectPath, depth = 0) {
    const warnings = []
    if (depth > MAX_SUBDATASET_DEPTH) {
      return warnings
    }
    const status = await this.runner.run('git', ['-C', projectPath, 'submodule', 'status'])
    if (status.failed) {
      return warnings
    }
    for (const line of (status.stdout ?? '').split(/\r?\n/)) {
      // "+": checked out commit differs from the recorded one. The label in parentheses has no spaces, but may hold
      // parentheses itself: (heads/adjusted/main(unlocked)).
      const match = /^\+([0-9a-f]{40,64}) (.+?)(?: \([^ ]*\))?$/.exec(line)
      if (!match || !isSafeRelativeSubdatasetPath(match[2])) {
        continue
      }
      const relative = match[2]
      const sub = join(projectPath, relative)
      const recorded = await this.runner.run('git', ['-C', projectPath, 'rev-parse', `HEAD:${relative}`])
      const dirty = await this.runner.run('git', ['-C', sub, 'status', '--porcelain', '--untracked-files=no'])
      const moved =
        !recorded.failed &&
        !dirty.failed &&
        !dirty.stdout.trim() &&
        !(await this.runner.run('git', ['-C', sub, 'merge', '--ff-only', recorded.stdout.trim()])).failed
      if (moved) {
        warnings.push(...(await this.syncSubdatasets(sub, depth + 1)))
      } else {
        warnings.push({
          code: 'SUBDATASET_NOT_MOVED',
          severity: 'warning',
          message: `Subdataset ${relative} was not moved to the merged version (it has unsaved work or commits of its own, or that version is not on this computer yet).`
        })
      }
    }
    return warnings
  }

  // One file of an open merge: keep this branch's version, the other branch's, or accept what the researcher edited.
  // A path is only acted on when git lists it as unmerged, so it can never point outside the project.
  async resolveConflict(projectPath, path, side) {
    await this.#ensureGitProject(projectPath)
    if (!['ours', 'theirs', 'manual'].includes(side)) {
      throw new Error(`Invalid side: ${side}`)
    }
    if (typeof path !== 'string' || !path.trim()) {
      throw new Error('Choose a file first.')
    }
    const git = async (...args) => {
      const result = await this.runner.run('git', ['-C', projectPath, ...args])
      if (result.failed) {
        throw new Error(`Could not resolve ${path}: ${(result.stderr || result.stdout || 'unknown error').trim()}`)
      }
      return result
    }

    const stages = parseUnmerged((await git('ls-files', '-u', '-z')).stdout ?? '').get(path)
    if (!stages) {
      throw new Error(`${path} is not in conflict.`)
    }

    if (side === 'manual') {
      if (await hasConflictMarkers(join(projectPath, path))) {
        throw new Error(`${path} still contains conflict markers (<<<<<<< and >>>>>>>). Edit the file, then try again.`)
      }
      await git('add', '-A', '--', path)
      return { ok: true, path, side }
    }

    const chosen = stages[side === 'ours' ? '2' : '3']
    if (!chosen) {
      await git('rm', '-q', '-f', '--', path) // that side deleted the file
    } else if (chosen.mode === '160000') {
      await git('update-index', '--cacheinfo', `160000,${chosen.sha},${path}`) // a subdataset: record that side's commit
    } else {
      await git('checkout', `--${side}`, '--', path)
      await git('add', '--', path)
    }
    return { ok: true, path, side }
  }

  // A subject folder nested into a project that was downloaded from a source (OpenNeuro's S3, ...) starts as a
  // brand-new dataset that has never heard of that source, so its files cannot be fetched. Give it what the project
  // already knows: the project's records of where each file lives, and the download sources the project itself uses.
  // Only a source the project has enabled and git-annex accepted there (a special remote: it has no URL) and whose
  // recorded settings are identical in the subject is switched on and confirmed; git-annex asks for that confirmation because settings
  // copied from elsewhere could name another server.
  // A server with a URL (GitLab, GIN, ...) that git-annex has reached from this project is added for downloads only.
  // Its address comes from the project's own git settings, never from files in the dataset. Nothing contacts it here.
  async linkSubdatasetSource(projectPath, relativePath) {
    if (!isSafeRelativeSubdatasetPath(relativePath)) {
      throw new Error(`Invalid path: ${relativePath}`)
    }
    const sub = join(projectPath, relativePath)
    const git = (repo, ...args) => this.runner.run('git', ['-C', repo, ...args])

    const keys = await git(projectPath, 'config', '--get-regexp', '^remote\\..+\\.annex-uuid$')
    const sources = []
    const servers = []
    for (const line of keys.failed ? [] : keys.stdout.split(/\r?\n/)) {
      const match = line.match(/^remote\.(.+)\.annex-uuid (\S+)$/)
      // Names become command arguments: a leading "-" would be read as an option.
      if (!match || !/^[\w][\w.-]*$/.test(match[1])) continue
      if ((await git(projectPath, 'config', '--get', `remote.${match[1]}.url`)).failed) {
        // Only a source git-annex accepted in the project itself: the confirmation below must not be the first one.
        const accepted = await git(projectPath, 'config', '--get', `remote.${match[1]}.annex-verified`)
        if (/^(verified|automatic)$/.test(accepted.stdout.trim())) {
          sources.push({ name: match[1], uuid: match[2] })
        }
      } else if ((await git(projectPath, 'config', '--type=bool', '--get', `remote.${match[1]}.annex-ignore`)).stdout?.trim() !== 'true') {
        // Not #remoteUrl, which trims: the trust check reads the address as written, so a padded one is refused.
        const url = (await git(projectPath, 'remote', 'get-url', match[1])).stdout?.replace(/\n$/, '')
        if (url && url === url.trim() && isCopyableRemoteUrl(url)) {
          // A relative folder is relative to the project, not the subject; server addresses stay as they are.
          servers.push({ name: match[1], uuid: match[2], url: /^file:/i.test(url) ? url : (localPath(url, await realpath(projectPath)) ?? url) })
        }
      }
    }
    if (sources.length === 0 && servers.length === 0) {
      return { linked: [] }
    }

    const fetched = await git(sub, 'fetch', '-q', projectPath, 'git-annex:refs/remotes/parent/git-annex')
    if (fetched.failed || (await git(sub, 'annex', 'merge')).failed) {
      return { linked: [] }
    }
    const recorded = async (repo, uuid) =>
      ((await git(repo, 'show', 'git-annex:remote.log')).stdout ?? '').split(/\r?\n/).find((l) => l.startsWith(`${uuid} `))

    const linked = []
    for (const { name, uuid } of sources) {
      const settings = await recorded(projectPath, uuid)
      if (!settings || settings !== (await recorded(sub, uuid))) continue
      if ((await git(sub, 'annex', 'enableremote', name)).failed) continue
      const check = await git(sub, 'annex', 'verifyremote', name)
      const ask = `${check.stdout}\n${check.stderr}`.match(/verifyremote \S+ --safe (\d+)/)
      if (ask && (await git(sub, 'annex', 'verifyremote', name, '--safe', ask[1])).failed) continue
      linked.push(name)
    }
    // The server holds the whole project, so a subject must never send to it: Send pushes subjects by the project's
    // remote name (hence another name), the push address leads nowhere, and only git-annex's records are fetched.
    for (const { name, uuid, url } of servers) {
      const settings = {
        url,
        pushurl: '.git/downloads-only',
        fetch: `+refs/heads/git-annex:refs/remotes/download-only-${name}/git-annex`,
        tagopt: '--no-tags',
        'annex-uuid': uuid,
        'annex-readonly': 'true',
        'annex-sync': 'false'
      }
      let failed = false
      for (const [key, value] of Object.entries(settings)) {
        failed ||= (await git(sub, 'config', `remote.download-only-${name}.${key}`, value)).failed
      }
      if (!failed) linked.push(name)
    }
    return { linked }
  }

  // `datalad create -c text2git` + `datalad save` for one subject folder, as plain git/git-annex calls: two DataLad
  // start-ups (about 3 s per subject) become about 1 s. It writes the same files DataLad writes (so DataLad treats the
  // folder as its own dataset afterwards) and registers it in the parent's .gitmodules; the parent's own save records it.
  // Fails closed: a symlink, an existing .git or anything unexpected is refused before a single file is written.
  // Several subjects at once: each one is `#nestSubdataset`, so every folder gets the same checks. The parent is only
  // touched one at a time (the .gitmodules lock). A Stop starts no new subject; the running ones
  // end the way the single command ends them. One failing subject does not stop the others.
  async #nestSubdatasets({ projectPath, relativePaths, procedure }, runOptions) {
    const total = relativePaths.length
    // Only the "Nested k of N" lines go to the activity line: git's own output from four folders would bury the count.
    const quiet = { ...runOptions, onOutput: undefined }
    const subjects = relativePaths.map((relativePath) => ({ relativePath, ok: false, message: 'Not started (stopped).' }))
    let next = 0
    let finished = 0
    const worker = async () => {
      while (!runOptions.signal?.aborted && next < total) {
        const index = next++
        // An exception (a locked file on Windows, say) is this subject's failure, never the batch's.
        const result = await this.#nestSubdataset({ projectPath, relativePath: relativePaths[index], procedure }, quiet).catch((error) => ({
          ok: false, stderr: String(error?.message ?? error)
        }))
        subjects[index] = { relativePath: relativePaths[index], ok: result.ok, message: result.ok ? '' : result.userError?.message || result.stderr || '' }
        runOptions.onOutput?.(`Nested ${++finished} of ${total}: ${relativePaths[index]}`)
      }
    }
    // ponytail: 4 fixed (spike on 16 subjects: 12 s -> 3.6 s); raise or adapt only on real Windows measurements.
    await Promise.all(Array.from({ length: Math.min(NEST_WORKERS, total) }, worker))
    const failed = subjects.filter((subject) => !subject.ok)
    const stopped = Boolean(runOptions.signal?.aborted)
    const run = {
      command: 'git', args: [], exitCode: failed.length > 0 ? 1 : 0, stdout: '',
      stderr: failed.map((subject) => `${subject.relativePath}: ${subject.message}`).join('\n'),
      failed: failed.length > 0, subjects, ...(stopped ? { cancelled: true } : {})
    }
    return buildCommandResult('nestSubdatasets', run, run.failed ? mapCommandError('nestSubdatasets', run) : null)
  }

  #gitmodulesQueue = Promise.resolve()
  // One at a time, in order; a failing step does not block the next.
  #withGitmodulesLock(step) {
    const run = this.#gitmodulesQueue.then(step, step)
    this.#gitmodulesQueue = run.catch(() => {})
    return run
  }

  async #nestSubdataset({ projectPath, relativePath, procedure }, runOptions) {
    const refuse = (message, code = 'NEST_REFUSED') =>
      buildCommandResult(
        'nestSubdataset',
        { command: 'git', args: [], exitCode: 1, stdout: '', stderr: message, failed: true },
        { code, title: 'Could not nest this folder', message, technicalDetails: '' }
      )
    // One plain folder name directly in the project (auto-nest only ever sends those). Never a name git or DataLad use
    // themselves: ".git." and "git~1" reach .git on Windows.
    if (isDerivatives(relativePath)) {
      return refusedNesting('nestSubdataset')
    }
    if (!isPlainNestName(relativePath)) {
      return refuse(`"${relativePath}" is not a folder name this can nest.`)
    }
    if (procedure !== undefined && procedure !== 'text2git') {
      return refuse('Only the BIDS setting (text2git) or none is supported here.')
    }
    // A real folder, not a link; and none of the three names we write may exist already: a link there would send our
    // write to another place, and a file of the folder's own would be overwritten (DataLad appends to it; we refuse).
    const folder = join(projectPath, relativePath)
    if (!(await lstat(folder).catch(() => null))?.isDirectory()) {
      return refuse(`"${relativePath}" is not a plain folder (a missing folder or a link cannot be nested).`)
    }
    // A folder the project has already saved stays an ordinary folder: converting it would make its annexed files
    // unreadable and empty it on the server. Fails closed when git cannot tell.
    const saved = await this.runner.run('git', ['-C', projectPath, 'ls-files', '--', relativePath], runOptions)
    if (saved.failed || saved.stdout.trim()) {
      return refuse(`"${relativePath}" is already saved as an ordinary folder, so it stays one. Your files are safe.`)
    }
    for (const name of ['.git', '.datalad', '.gitattributes']) {
      const existing = await lstat(join(folder, name)).catch(() => null)
      if (existing) {
        // A real file or folder: DataLad can merge with it ("Convert to subdataset" falls back on this code). A link: never.
        return refuse(
          `"${relativePath}" already has its own ${name}, so it is not changed here. If it was set up halfway, use "Convert to subdataset" in the Files browser.`,
          existing.isSymbolicLink() ? 'NEST_REFUSED' : 'NEST_NEEDS_DATALAD'
        )
      }
    }

    const git = (cwd, ...args) => this.runner.run('git', ['-C', cwd, ...args], runOptions)
    const fail = (result) => buildCommandResult('nestSubdataset', result, mapCommandError('nestSubdataset', result))
    const id = randomUUID()
    const attributes = ['* annex.backend=MD5E', '**/.git* annex.largefiles=nothing']
    if (procedure === 'text2git') {
      attributes.push('* annex.largefiles=((mimeencoding=binary)and(largerthan=0))')
    }

    // Until content moves into the annex, everything here was created by this call (the checks above proved none of it
    // existed), so a failure or a Stop removes it and a retry starts clean. After that the files live in
    // .git/annex/objects: nothing is removed, or they would be lost.
    const undo = () => Promise.all(['.git', '.datalad', '.gitattributes'].map((name) => rm(join(folder, name), { recursive: true, force: true })))
    const failUndoing = async (result) => {
      await undo()
      return fail(result)
    }
    let result = await git(folder, 'init', '-q', '-b', 'main')
    if (!result.failed) result = await git(folder, 'annex', 'init')
    if (result.failed) return failUndoing(result)
    try {
      await mkdir(join(folder, '.datalad')) // fails if it exists (not recursive): never follows a link there
      for (const [name, text] of [
        ['.gitattributes', `${attributes.join('\n')}\n`],
        ['.datalad/config', `[datalad "dataset"]\n\tid = ${id}\n`],
        ['.datalad/.gitattributes', 'config annex.largefiles=nothing\n']
      ]) {
        await writeFile(join(folder, name), text, { flag: 'wx' })
      }
    } catch (error) {
      await undo()
      return refuse(`"${relativePath}" could not be set up (${error.code ?? error.message}).`)
    }
    for (const args of [['add', '--', '.datalad', '.gitattributes'], ['commit', '-q', '-m', '[DATALAD] new dataset']]) {
      result = await git(folder, ...args)
      if (result.failed) return failUndoing(result)
    }
    result = await git(folder, 'annex', 'add', '--', '.')
    if (result.failed) return fail(result)
    const pending = await git(folder, 'status', '--porcelain')
    if (pending.failed) return fail(pending)
    if (pending.stdout.trim()) {
      result = await git(folder, 'commit', '-q', '-m', `Add existing ${relativePath} content`)
      if (result.failed) return fail(result)
    }
    // Windows and other filesystems without symlinks: git-annex works on an adjusted branch, and the parent records its
    // basis branch. Copy the commits back, as DataLad does after every save, or the parent records a folder without content.
    const branch = await git(folder, 'branch', '--show-current')
    if (branch.stdout.trim().startsWith('adjusted/')) {
      result = await git(folder, 'annex', 'sync', '--no-push', '--no-pull', '--no-commit', '--no-content')
      if (result.failed) return fail(result)
    }
    // The one step that writes in the parent: git locks .gitmodules, so two at once make the second fail.
    result = await this.#withGitmodulesLock(async () => {
      let last
      for (const [key, value] of [['path', relativePath], ['url', `./${relativePath}`], ['datalad-id', id]]) {
        // No Stop signal here: once the content is in the annex, registering takes a moment and a half-written entry
        // (or none) would leave a folder that auto-nesting then refuses.
        last = await this.runner.run('git', ['-C', projectPath, 'config', '-f', '.gitmodules', `submodule.${relativePath}.${key}`, value], { ...runOptions, signal: undefined })
        if (last.failed) return last
      }
      return last
    })
    if (result.failed) return fail(result)
    return buildCommandResult('nestSubdataset', result)
  }

  async runCommand(commandName, request = {}, runOptions = {}) {
    if (!CURATED_COMMANDS.has(commandName)) {
      throw new Error(`Unsupported command: ${commandName}`)
    }

    assertCommandRequest(commandName, request)

    // Before anything else, so that no path around it exists: analysis results never reach the raw data.
    // ('update' asks after fetching, when it knows what it would merge.)
    const refused = commandName !== 'update' && await this.#refused(commandName, request)
    if (refused) {
      return refused
    }

    if (commandName === 'restoreFileFromCommit' && request.paths.length === 1) {
      const restored = await this.#restoreNested(request, runOptions)
      if (restored) return restored
    }

    if (commandName === 'nestSubdataset') {
      return this.#nestSubdataset(request, runOptions)
    }
    if (commandName === 'nestSubdatasets') {
      return this.#nestSubdatasets(request, runOptions)
    }
    if (commandName === 'createSubdataset' && isDerivatives(request.relativePath)) {
      return refusedNesting(commandName)
    }

    if (commandName === 'merge') {
      const refused = await this.#mergePreflight(request.projectPath, runOptions)
      if (refused) {
        return refused
      }
    }

    let raw
    let notSent = null
    let checkRun = null
    let ofRawData = false
    let savedIn = null // the dataset Save or Run recorded into
    if (commandName === 'update') {
      raw = await this.#update(request, runOptions)
      if (raw.refused) {
        return raw.refused
      }
    } else if (commandName === 'verify') {
      raw = await this.#verify(request.projectPath, runOptions)
    } else {
      ofRawData = commandName === 'finishMerge' && await mergesRawData(this.runner, request.projectPath)
      const saveScope = commandName === 'save' ? await this.#resolveSaveScope(request) : null
      // Both record whatever lies in the project, so neither may run while a removed folder is still in it.
      if (commandName === 'save' || commandName === 'run') {
        // Run records the whole dataset even when started in a subfolder of it.
        const scope = saveScope ?? ((await fileExists(join(request.projectPath, '.git'))) ? null : await this.#resolveSaveScope({ projectPath: request.projectPath }))
        const root = scope && scope.datasetRoot !== '.' ? scope.datasetRoot : request.projectPath
        savedIn = root
        const left = await this.#removedFoldersStillHere(root, runOptions)
        if (left.failed) {
          return buildCommandResult(commandName, left.failed, mapCommandError(commandName, left.failed))
        }
        if (left.paths.length > 0) {
          return buildCommandResult(commandName, { ...left.ran, failed: true }, {
            code: 'REMOVED_FOLDER_STILL_HERE',
            title: 'A removed folder is still here',
            message: removedFolderMessage(left.paths),
            technicalDetails: left.paths.join('\n')
          })
        }
      }
      const commandSpec = this.#buildCommand(commandName, request, saveScope)
      // Closed raw data: a run saves only the outputs it names (refused without), never what it wrote elsewhere.
      if (commandName === 'run' && await inClosedProject(this.runner, request.projectPath)) {
        commandSpec.args.splice(commandSpec.args.indexOf('run') + 1, 0, '--explicit')
      }
      // The git calls of the checks around a command end with Stop too.
      const look = { signal: runOptions.signal }
      const checking = { run: (command, args, options) => this.runner.run(command, args, { ...options, signal: look.signal }) }
      const sends = commandName === 'push' || commandName === 'pushTags'
      // Before the check below, so that what it checks is what is sent. Also catches saves made outside the app.
      if (sends) {
        const scope = (await fileExists(join(request.projectPath, '.git'))) ? null : await this.#resolveSaveScope({ projectPath: request.projectPath })
        if (!(await this.#nestedVersionsRecorded(scope && scope.datasetRoot !== '.' ? scope.datasetRoot : request.projectPath))) {
          return this.#refusalResult(commandName, {
            code: 'NESTED_VERSION_NOT_RECORDED',
            title: 'Not everything was recorded',
            message: 'Not sent: the new version of a folder inside another folder could not be recorded, so others would get old files.'
          })
        }
      }
      const plan = sends ? await this.#checkSend(checking, commandName, request) : null
      if (sends && runOptions.signal?.aborted) {
        const stopped = { ...commandSpec, exitCode: 130, stdout: '', stderr: '', failed: true, cancelled: true }
        return buildCommandResult(commandName, stopped, mapCommandError(commandName, stopped))
      }
      if (plan?.refusal) {
        return this.#refusalResult(commandName, plan.refusal)
      }
      if (plan) {
        commandSpec.options.env = SAFE_SEND_ENV
      }
      const watched = commandName === 'run' ? await this.#watchRun(checking, request.projectPath) : null
      checkRun = watched && (() => {
        if (look.signal?.aborted) {
          look.signal = undefined // a stopped run is still looked at
        }
        return watched()
      })
      if (commandName === 'push' && plan?.results) {
        ({ raw, notSent } = await this.#sendAnalysis(commandSpec, plan, request.remoteName, runOptions))
      } else {
        // What the check above allowed is the whole project; sending only the folders with something new stays inside it.
        raw = commandName === 'push'
          ? await this.#send(request, commandSpec, runOptions)
          : await this.runner.run(commandSpec.command, commandSpec.args, { ...commandSpec.options, ...runOptions })
        notSent = commandName === 'push' ? onlyMissingNestedRemote(raw, request.remoteName) : null
      }
    }
    // What the page shows (and a pasted bug report carries) never includes a URL password or token.
    const result = {
      ...raw,
      args: (raw.args ?? []).map(redactUrlCredentials),
      stdout: redactUrlCredentials(raw.stdout),
      stderr: redactUrlCredentials(raw.stderr)
    }
    const warnings = this.#extractCommandWarnings(commandName, result)
    warnings.push(...(raw.nestedWarnings ?? []))
    if (raw.bothKept) {
      const names = `${raw.bothKept.slice(0, 4).join(', ')}${raw.bothKept.length > 4 ? ', …' : ''}`
      warnings.push({
        code: 'BOTH_VERSIONS_KEPT',
        severity: 'warning',
        message: `Two people changed the same file, so both versions were kept: ${names}. Keep the one you want, delete the other, then Save. If one is not downloaded yet, download it on the Files tab first.`
      })
    }
    const runWarning = await checkRun?.()
    if (runWarning) {
      warnings.push({ message: runWarning })
    }

    if (!result.failed && !notSent) {
      if (savedIn && !(await this.#nestedVersionsRecorded(savedIn))) {
        warnings.push({ message: 'Saved, but the new version of a folder inside another folder was not recorded. It cannot be sent like this.' })
      }
      if (ofRawData) {
        warnings.push({ message: 'Choose Get new raw data again to finish bringing in the subject folders.' })
      } else if (commandName === 'merge' || commandName === 'finishMerge' || commandName === 'update') {
        warnings.push(...(await this.syncSubdatasets(request.projectPath)))
      }
      if ((commandName === 'finishMerge' || commandName === 'abortMerge') && !(await readjust(this.runner, request.projectPath))) {
        warnings.push({ message: 'The folder could not be set back to how it was. Choose Get new raw data again.' })
      }
      if (commandName === 'update' || commandName === 'merge' || commandName === 'finishMerge') {
        const left = await this.#removedFoldersStillHere(request.projectPath, runOptions)
        if (left.paths?.length > 0) {
          warnings.push({ code: 'REMOVED_FOLDER_STILL_HERE', severity: 'warning', message: removedFolderMessage(left.paths) })
        }
      }
      return buildCommandResult(commandName, result, null, warnings)
    }

    // git exits 1 when a merge stops on conflicts. That is a state to resolve, not a failure; MERGE_HEAD (not git's
    // text, which is translated) says which it is.
    if (commandName === 'merge' && (await this.#mergeInProgress(request.projectPath, runOptions))) {
      return { ...buildCommandResult(commandName, { ...result, failed: false }, null, warnings), conflicts: true }
    }

    if (notSent) {
      const names = notSent.slice(0, 5).join(', ') + (notSent.length > 5 ? ` and ${notSent.length - 5} more` : '')
      warnings.push({ message: `Not sent: ${names}. The server has no place for ${notSent.length === 1 ? 'it' : 'them'} yet, so ${notSent.length === 1 ? 'it stays' : 'they stay'} only on this computer. Everything else was sent.` })
      return { ...buildCommandResult(commandName, { ...result, failed: false }, null, warnings), notSent }
    }

    return buildCommandResult(commandName, result, mapCommandError(commandName, result), warnings)
  }

  // A full send visits every nested folder, about a second each. When few have something new, send just those (each
  // complete) and then the main dataset. onFolders hears how many folders are through.
  async #send({ projectPath, remoteName }, commandSpec, runOptions) {
    const { onFolders, ...options } = runOptions
    const nested = (await this.#readSubdatasetPathsFromGitModules(projectPath)).length > 0
      ? (await this.listDatasets(projectPath)).filter((dataset) => dataset.kind !== 'root').map((dataset) => dataset.path)
      : []
    const needed = remoteName && nested.length >= MIN_FOLDERS_TO_PLAN
      ? await foldersToSend({ runner: this.runner, projectPath, remoteName, folders: nested, runOptions: options, note: noteInCommandLog })
      : null
    // With many to send, one DataLad run over everything is quicker than one run per folder.
    const selected = needed && needed.length * 3 <= nested.length ? needed : null
    if (needed) {
      noteInCommandLog(selected
        ? `Sending ${needed.length} of ${nested.length} folders: ${needed.length === 1 ? 'only that one has' : 'only those have'} something new.`
        : `Sending all ${nested.length} folders: ${needed.length} of them have something new.`)
    }

    // Before anything goes: the project must never arrive pointing at a folder's save that the server then refuses.
    const behind = remoteName ? await foldersBehind({ runner: this.runner, folders: nested.map((path) => resolve(projectPath, path)), remoteName, runOptions: options }) : []
    if (behind.length > 0) {
      const names = behind.map((folder) => relative(projectPath, folder).replaceAll('\\', '/')).join(', ')
      return { ...commandSpec, exitCode: 1, stdout: '', stderr: `${names}: ! [rejected] (fetch first)`, failed: true, durationMs: 0 }
    }

    const total = (selected ?? nested.filter((folder) => existsSync(join(folder, '.git')))).length + 1
    if (onFolders && total > 1) {
      const counter = createPushCounter()
      let done = 0
      onFolders({ done, total })
      options.onStderr = (chunk) => {
        const now = counter.push(chunk)
        if (now !== done) onFolders({ done: (done = now), total })
      }
    }

    if (!selected) {
      return this.runner.run(commandSpec.command, commandSpec.args, { ...commandSpec.options, ...options })
    }
    let stdout = ''
    let stderr = ''
    let raw
    for (const folder of [...selected, projectPath]) {
      raw = await this.runner.run('datalad', ['-C', folder, 'push', '--to', remoteName], { ...commandSpec.options, cwd: folder, ...options })
      stdout += raw.stdout ?? ''
      stderr += raw.stderr ?? ''
      // A folder that did not arrive: the main dataset must not point at it.
      if (raw.failed) break
    }
    return { ...raw, stdout, stderr }
  }

  // Checks the project and every installed nested dataset; file names come back relative to the project. A damaged
  // file in one does not stop the others.
  async #verify(root, runOptions, prefix = '', depth = 0, top = null) {
    top ??= await realpath(root).catch(() => root) // a folder that is gone: git says so below
    const total = { command: 'git', args: [], exitCode: 0, stdout: '', stderr: '', failed: false, durationMs: 0 }
    const add = (next, stdout = next.stdout) => {
      total.stdout += stdout && !stdout.endsWith('\n') ? `${stdout}\n` : stdout ?? ''
      total.stderr += next.stderr ?? ''
      total.durationMs += next.durationMs ?? 0
      if (next.failed) Object.assign(total, { failed: true, exitCode: next.exitCode, cancelled: next.cancelled, timedOut: next.timedOut })
    }
    // Without git-annex there is nothing to check, and fsck would set it up (exit 1 = the key is not set).
    const uuid = await this.runner.run('git', ['-C', root, 'config', '--get', 'annex.uuid'], runOptions)
    if (uuid.cancelled) add(uuid)
    else if (!(uuid.failed && uuid.exitCode === 1)) {
      const { command, args, options } = this.#buildCommand('verify', { projectPath: root })
      const checked = await this.runner.run(command, args, { ...options, ...runOptions })
      add(checked, prefix ? prefixFsckFiles(checked.stdout, prefix) : checked.stdout)
    }
    if (depth >= MAX_SUBDATASET_DEPTH) return total
    for (const name of await this.#readSubdatasetPathsFromGitModules(root)) {
      if (total.cancelled) break
      const folder = join(root, name)
      // A link anywhere on the way could lead to a repository nobody was asked about: the real path must be the plain one.
      if ((await realpath(folder).catch(() => null)) !== join(top, prefix, name) || !(await fileExists(join(folder, '.git')))) continue
      add(await this.#verify(folder, runOptions, `${prefix}${name}/`, depth + 1, top))
    }
    return total
  }

  // Folders the history says were taken out of the project, but which are still on disk where the next save would
  // record them again. Git cannot delete a separately tracked folder when an update removes it.
  // ponytail: separately tracked folders only (git deletes ordinary files itself), recognised by their path.
  async #removedFoldersStillHere(root, runOptions, prefix = '') {
    const paths = []
    if (!(await fileExists(join(root, '.git')))) return { paths }
    const git = (...args) => this.runner.run('git', ['-C', root, '--literal-pathspecs', ...args], { ...runOptions, maxOutputBytes: 64 * 1024 * 1024 })
    const head = await git('rev-parse', '-q', '--verify', 'HEAD')
    if (head.cancelled) return { failed: head }
    if (head.failed) return { paths, ran: head } // no save yet, so nothing was ever removed
    // -m: also what a merge commit itself dropped. --ignore-submodules=none: a committed setting must not hide a removal.
    const log = await git('log', '--no-show-signature', '--raw', '--no-renames', '--diff-filter=D', '-m', '--ignore-submodules=none', '--format=', '-z')
    if (log.failed) return { failed: log }
    const fields = (log.stdout ?? '').split('\0')
    const removed = new Set()
    for (let i = 0; i + 1 < fields.length; i += 1) {
      if (fields[i].trim().startsWith(':160000 000000 ')) removed.add(fields[i + 1])
    }
    for (const path of removed) {
      if (!isSafeRelativeSubdatasetPath(path) || !(await fileExists(join(root, path)))) continue
      const tracked = await git('ls-files', '-z', '--', path)
      const addable = await git('ls-files', '-z', '--others', '--exclude-standard', '--', path)
      if (tracked.failed || addable.failed) return { failed: tracked.failed ? tracked : addable }
      if (!tracked.stdout && addable.stdout) paths.push(prefix + path)
    }
    const inners = await mapAtOnce(await this.#readSubdatasetPathsFromGitModules(root), async (name) => {
      const folder = join(root, name)
      // A symbolic link could point at another repository: only a real folder counts as installed.
      if (!(await lstat(folder).catch(() => null))?.isDirectory()) return { paths: [] }
      return this.#removedFoldersStillHere(folder, runOptions, `${prefix}${name}/`)
    })
    for (const inner of inners) {
      if (inner.failed) return inner
      paths.push(...inner.paths)
    }
    return { paths, ran: head }
  }

  // From an analysis: the analysis itself without -r, so that no raw nested folder is sent, then each result folder
  // with everything in it. Stops at the first real failure. notSent: folders the server has no place for.
  async #sendAnalysis({ command, options }, { top, results }, remoteName, runOptions) {
    const to = remoteName ? ['--to', remoteName] : []
    const send = (folder) => {
      const cwd = folder ? join(top, folder) : top
      return this.runner.run(command, ['-C', cwd, 'push', ...(folder ? ['-r'] : []), ...to], { ...options, cwd, ...runOptions })
    }
    let raw = await send('')
    const missing = []
    for (const folder of raw.failed ? [] : results) {
      const next = await send(folder)
      const without = next.failed ? onlyMissingNestedRemote(next, remoteName, folder) : null
      missing.push(...(without ?? []))
      const failed = next.failed && !without
      raw = {
        ...raw,
        ...(failed ? { exitCode: next.exitCode, failed: true, cancelled: next.cancelled, timedOut: next.timedOut } : {}),
        stdout: `${raw.stdout}${next.stdout}`,
        stderr: `${raw.stderr}${next.stderr}`,
        durationMs: raw.durationMs + next.durationMs
      }
      if (failed) {
        break
      }
    }
    return { raw, notSent: !raw.failed && missing.length > 0 ? missing : null }
  }

  // The finished refusal of the analysis gate, or null to go ahead.
  async #refused(commandName, request) {
    const refusal = await this.#analysisGate(this.runner, commandName, request)
    return refusal && this.#refusalResult(commandName, refusal)
  }

  // Corrects what git-annex leaves behind on adjusted branches, the deepest nested folder first: each one's parent
  // reads the branch the folder has by then. false: one is behind and could not be corrected.
  async #nestedVersionsRecorded(root, depth = 0, replaced = new Map()) {
    if (depth > MAX_SUBDATASET_DEPTH || !(await fileExists(join(root, '.gitmodules')))) return true
    for (const name of await this.#readSubdatasetPathsFromGitModules(root)) {
      const folder = join(root, name)
      // A symbolic link could point at another repository: only a real folder counts as installed.
      if (!(await lstat(folder).catch(() => null))?.isDirectory() || !(await fileExists(join(folder, '.git')))) continue
      if (!(await this.#nestedVersionsRecorded(folder, depth + 1, replaced))) return false
    }
    return repairNestedVersions(this.runner, root, replaced)
  }

  #refusalResult(commandName, refusal) {
    return buildCommandResult(
      commandName,
      { command: 'git', args: [], exitCode: 1, stdout: '', stderr: refusal.message, failed: true },
      { title: ANALYSIS_REFUSAL_TITLE, ...refusal, technicalDetails: '' }
    )
  }

  // A nested folder's version is a save inside that folder: git restore does nothing with it, so restore its files
  // there. null: not a nested folder, restore as usual.
  async #restoreNested({ projectPath, commitHash, paths: [path] }, runOptions) {
    if (!COMMIT_HASH_PATTERN.test(commitHash) || !isSafeRelativeSubdatasetPath(path)) return null
    const listed = await this.runner.run('git', ['-C', projectPath, '--literal-pathspecs', 'ls-tree', commitHash, '--', path], runOptions)
    const version = /^160000 commit ([0-9a-f]+)\t/.exec(listed.stdout ?? '')?.[1]
    if (!version) return null
    const folder = join(projectPath, path)
    const git = (...args) => this.runner.run('git', ['-C', folder, ...args], { cwd: folder, ...runOptions })
    // Without its own .git, git would answer for the project around it.
    const here = await isSeenByTrustCheck(projectPath, path) && (await lstat(folder).catch(() => null))?.isDirectory() && await fileExists(join(folder, '.git')) &&
      !(await git('cat-file', '-e', `${version}^{commit}`)).failed
    const result = here ? await git('restore', `--source=${version}`, '--worktree', '--', '.') : { command: 'git', args: [], exitCode: 1, stdout: '', stderr: '', failed: true }
    return buildCommandResult('restoreFileFromCommit', result, !result.failed ? null : here ? mapCommandError('restoreFileFromCommit', result) : {
      code: 'NESTED_HISTORY_MISSING',
      title: 'Not restored',
      message: `${path} keeps its history inside its own folder, and that version is not on this computer, so nothing was restored. A server or backup you sent it to may still have it.`,
      technicalDetails: ''
    })
  }

  // "Get updates": DataLad only fetches. What to merge is then looked up, checked, and merged by commit id, so that
  // nothing unchecked can slip in between. Nested folders first (not in closed raw data), then the project.
  async #update({ projectPath }, runOptions) {
    const run = (command, args) => this.runner.run(command, args, { cwd: projectPath, ...runOptions })
    const git = (...args) => run('git', ['-C', projectPath, ...args])
    // Looking up is quick and must not be cut short: Stop then takes effect at the merge, and is reported as such.
    const look = (...args) => this.runner.run('git', ['-C', projectPath, ...args])
    // Closed raw data is judged by what comes into its nested folders too (rawdata), so those are fetched as well;
    // only the direct ones: a moved subject inside is refused as a whole. Open projects stay as they were.
    const nested = await inClosedProject(this.runner, projectPath)
    const fetched = await run('datalad', ['-C', projectPath, 'update', ...(nested ? ['-r', '-R', '1'] : [])])
    if (fetched.failed) {
      return fetched
    }
    const { incoming, adjusted, remote, problem } = await updateSources(look)
    const refused = await this.#refused('update', { projectPath, incoming })
    if (refused) {
      return { refused }
    }
    if (problem) {
      return { ...fetched, exitCode: 1, failed: true, stderr: `${fetched.stderr}\n${problem}`.trim() }
    }
    const theirs = incoming.map(({ ref }) => ref)
    const inner = nested ? { kept: [], warnings: [], combined: [] } : await this.#updateNested(projectPath, remote, theirs, runOptions)
    if (inner.failed) {
      return inner.failed
    }
    let result = fetched
    const before = adjusted ? (await look('rev-parse', 'HEAD')).stdout?.trim() : null
    for (const { ref, name } of incoming) {
      const label = name.replace(/^refs\/remotes\//, "remote-tracking branch '").replace(/^refs\/heads\//, "branch '")
      const merged = adjusted
        ? await git('annex', 'merge', ref) // merges into the branch underneath and into the adjusted one
        : await git('merge', '--no-edit', '-m', `Merge ${label}'`, ref)
      result = { ...merged, stdout: result.stdout + merged.stdout, stderr: result.stderr + merged.stderr }
      if (merged.failed) {
        result.stderr += merged.stdout // git reports conflicts on stdout
        break
      }
    }
    // On an adjusted branch git-annex settles a conflict itself, replacing the file by two "variant" files.
    if (before && !result.failed) {
      const added = await look('diff', '--name-only', '-z', '--no-renames', '--diff-filter=A', before, 'HEAD')
      inner.kept.push(...(added.stdout ?? '').split('\0').filter((path) => VARIANT.test(path)))
    }
    if (!result.failed) await this.#record(projectPath, inner.combined)
    if (inner.kept.length > 0 && !result.failed) result = { ...result, bothKept: inner.kept }
    return { ...result, nestedWarnings: inner.warnings }
  }

  // Each nested folder takes what its own server has, the deepest first. git cannot combine two versions of a nested
  // folder (on an adjusted branch it cannot even look into one), so where both sides had saved, the folder above first
  // takes the incoming version, then is merged, then records the combined one (`combined`).
  async #updateNested(parent, remoteName, parentIncoming, runOptions, prefix = '', depth = 0) {
    const done = { kept: [], warnings: [], combined: [] }
    if (depth > MAX_SUBDATASET_DEPTH || !(await fileExists(join(parent, '.gitmodules')))) return done
    for (const name of await this.#readSubdatasetPathsFromGitModules(parent)) {
      const folder = join(parent, name)
      // A symbolic link could point at another repository: only a real folder counts as installed.
      if (!(await lstat(folder).catch(() => null))?.isDirectory() || !(await fileExists(join(folder, '.git')))) continue
      const look = (...args) => this.runner.run('git', ['-C', folder, ...args])
      const git = (...args) => this.runner.run('git', ['-C', folder, ...args], { cwd: folder, ...runOptions })
      const unreached = () => done.warnings.push({ code: 'SUBDATASET_NOT_UPDATED', severity: 'warning', message: `Updates for ${prefix}${name} could not be fetched.` })
      if (!(await look('remote')).stdout?.trim()) continue
      const fetched = await this.runner.run('datalad', ['-C', folder, 'update'], { cwd: folder, ...runOptions })
      if (fetched.cancelled) return { failed: fetched }
      if (fetched.failed) {
        unreached()
        continue
      }
      const { incoming, branch } = await updateSources(look, remoteName)
      // What is nested in this folder comes first: its merge below may move those folders' recorded versions.
      const inner = await this.#updateNested(folder, remoteName, incoming.map(({ ref }) => ref), runOptions, `${prefix}${name}/`, depth + 1)
      if (inner.failed) return inner
      done.kept.push(...inner.kept)
      done.warnings.push(...inner.warnings)
      if (incoming.length === 0) continue
      const before = (await look('rev-parse', 'HEAD')).stdout?.trim()
      for (const { ref } of incoming) {
        const kept = await this.#setAsideConflicts(folder, branch, ref)
        const merged = kept && await git('annex', 'merge', ref)
        if (!merged || merged.failed) {
          const why = merged ? `${merged.stderr}\n${merged.stdout}` : 'your changes and the incoming ones could not be combined. Save your changes, then try again.'
          return { failed: { command: 'git', args: [], exitCode: 1, stdout: '', failed: true, durationMs: 0, stderr: `${prefix}${name}: ${why}` } }
        }
        done.kept.push(...kept.map((path) => `${prefix}${name}/${path}`))
      }
      await this.#record(folder, inner.combined)
      const added = await look('diff', '--name-only', '-z', '--no-renames', '--diff-filter=A', before, 'HEAD')
      done.kept.push(...(added.stdout ?? '').split('\0').filter((path) => VARIANT.test(path)).map((path) => `${prefix}${name}/${path}`))
      const combined = await this.#stepAside(parent, name, branch, parentIncoming)
      if (combined) done.combined.push(combined)
    }
    return done
  }

  // Where both changed a file of a nested folder: the incoming version keeps the name, ours is put next to it, named
  // as git-annex names such copies, and saved; the merge that follows is then clean. Returns those names, or null when
  // that cannot be done without losing something (unsaved edits, settings files, a folder inside).
  async #setAsideConflicts(folder, branch, ref) {
    const git = (...args) => this.runner.run('git', ['-C', folder, '--literal-pathspecs', ...args])
    const tried = await git('merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', `refs/heads/${branch}`, ref)
    if (!tried.failed) return []
    const paths = [...new Set((tried.stdout ?? '').split('\0').slice(1).filter(Boolean))]
    if (tried.exitCode !== 1 || paths.length === 0) return null
    const unsaved = await git('status', '--porcelain', '--', ...paths)
    if (unsaved.failed || unsaved.stdout.trim()) return null
    const copies = []
    for (const path of paths) {
      if (path.startsWith('.') || !isSafeRelativeSubdatasetPath(path) || (await lstat(join(folder, path)).catch(() => null))?.isDirectory()) return null
    }
    for (const path of paths) {
      const mine = await git('rev-parse', '-q', '--verify', `HEAD:${path}`)
      if (!mine.failed) {
        const extension = extname(path)
        const copy = `${path.slice(0, path.length - extension.length)}.variant-${mine.stdout.trim().slice(0, 4)}${extension}`
        if ((await git('mv', '--', path, copy)).failed) return null
        copies.push(copy)
      }
      if (!(await git('rev-parse', '-q', '--verify', `${ref}:${path}`)).failed && (await git('checkout', ref, '--', path)).failed) return null
    }
    if ((await git('commit', '-q', '-m', 'Get updates: keep both versions')).failed) return null
    const settled = await git('annex', 'sync', '--no-commit', '--no-pull', '--no-push', '--no-content')
    return settled.failed ? null : copies
  }

  // A nested folder that now holds both sides' saves: the folder above takes the incoming version for the moment, so
  // that its own merge is clean. Returns what to record afterwards, or null when a plain merge does.
  async #stepAside(parent, name, branch, parentIncoming) {
    const git = (...args) => this.runner.run('git', ['-C', parent, ...args])
    const read = async (...args) => (await this.runner.run('git', ['-C', join(parent, name), ...args])).stdout?.trim()
    const tip = await read('rev-parse', `refs/heads/${branch}`)
    const mine = (await git('rev-parse', '-q', '--verify', `HEAD:${name}`)).stdout?.trim()
    if (!tip || !mine) return null
    for (const ref of parentIncoming) {
      const theirs = (await git('rev-parse', '-q', '--verify', `${ref}:${name}`)).stdout?.trim()
      // Both moved away from each other, and the folder has both.
      if (!theirs || theirs === mine || theirs === tip) continue
      const has = async (commit) => !(await this.runner.run('git', ['-C', join(parent, name), 'merge-base', '--is-ancestor', commit, tip])).failed
      const forward = !(await this.runner.run('git', ['-C', join(parent, name), 'merge-base', '--is-ancestor', mine, theirs])).failed
      if (forward || !(await has(theirs)) || !(await has(mine))) continue
      const combined = { name, commit: tip }
      await this.#record(parent, [{ name, commit: theirs }])
      return combined
    }
    return null
  }

  // Records versions of nested folders in the folder above. Only on an otherwise empty index: a commit takes all of it.
  async #record(parent, versions) {
    if (versions.length === 0) return
    const git = (...args) => this.runner.run('git', ['-C', parent, ...args])
    if ((await git('diff', '--cached', '--quiet', '--ignore-submodules=none')).failed) return
    for (const { name, commit } of versions) {
      await git('update-index', '--cacheinfo', `160000,${commit},${name}`)
    }
    if ((await git('commit', '-q', '-m', `Get updates: combine ${versions.map(({ name }) => name).join(', ').slice(0, 200)}`)).failed) return
    await git('annex', 'sync', '--no-commit', '--no-pull', '--no-push', '--no-content')
  }

  async #mergeInProgress(projectPath, runOptions) {
    const head = await this.runner.run('git', ['-C', projectPath, 'rev-parse', '-q', '--verify', 'MERGE_HEAD'], runOptions)
    return !head.failed
  }

  // One extra `rev-parse` per refresh tells whether a merge is open; the rest is read only when it matters.
  async #readMergeState(projectPath, conflictCount) {
    const mergeInProgress = await this.#mergeInProgress(projectPath)
    let mergeBranch = null
    let unmerged = new Map()
    if (mergeInProgress) {
      const where = await this.runner.run('git', ['-C', projectPath, 'rev-parse', '--git-path', 'MERGE_MSG'])
      if (!where.failed) {
        const messagePath = where.stdout.trim()
        const message = await readFile(isAbsolute(messagePath) ? messagePath : join(projectPath, messagePath), 'utf8').catch(() => '')
        mergeBranch = parseMergeBranch(message)
      }
    }
    if (mergeInProgress || conflictCount > 0) {
      const listed = await this.runner.run('git', ['-C', projectPath, 'ls-files', '-u', '-z'])
      if (!listed.failed) {
        unmerged = parseUnmerged(listed.stdout ?? '')
      }
    }
    return { mergeInProgress, mergeBranch, unmerged }
  }

  // A merge needs a branch to merge into and no other merge open. Returns a finished refusal, or null to go ahead.
  async #mergePreflight(projectPath, runOptions) {
    const head = await this.runner.run('git', ['-C', projectPath, 'symbolic-ref', '-q', 'HEAD'], runOptions)
    if (head.cancelled) {
      return buildCommandResult('merge', head, mapCommandError('merge', head))
    }
    if (head.failed) {
      return buildCommandResult('merge', head, MERGE_PREFLIGHT_ERRORS.DETACHED_HEAD)
    }
    if (await this.#mergeInProgress(projectPath, runOptions)) {
      return buildCommandResult('merge', { ...head, failed: true }, MERGE_PREFLIGHT_ERRORS.MERGE_IN_PROGRESS)
    }
    return null
  }

  // Recovery action offered alongside the REPO_LOCKED error (errors.js):
  // removes the standard git index lock left behind by an interrupted
  // Save/Update/Publish so the user can retry without a manual terminal fix.
  async clearRepositoryLock(projectPath) {
    await this.#ensureGitProject(projectPath)

    const lockPath = join(projectPath, '.git', 'index.lock')
    const existed = await fileExists(lockPath)
    if (existed) {
      await rm(lockPath, { force: true })
    }

    return { ok: true, removed: existed, lockPath }
  }

  // The annotated tags made under the current git identity: the versions this person marked, which Publish
  // sends. Tags that arrived from a collaborator's remote are not theirs to republish.
  async listOwnTags(projectPath) {
    const email = this.#firstLine((await this.runner.run('git', ['-C', projectPath, 'config', 'user.email'])).stdout)
    if (!email) {
      return []
    }
    const listed = await this.runner.run('git', [
      '-C', projectPath, 'for-each-ref', '--format=%(refname:short)%00%(taggeremail)', 'refs/tags'
    ])
    return (listed.stdout ?? '')
      .split(/\r?\n/)
      .map((line) => line.split('\u0000'))
      .filter(([name, tagger]) => tagger === `<${email}>` && isSafeName(name))
      .map(([name]) => name)
  }

  // Before Send: make sure each installed subject has its own folder on the server and its origin points there.
  // Never throws for server trouble: that comes back as `failed` so the send itself can still go ahead.
  async prepareSubjectRemotes(projectPath, { remoteName, runSsh, trustFolder, madeFolder } = {}) {
    assertSafeRemoteName(remoteName)
    const result = { created: [], exists: [], refused: [], pointed: [], kept: [] }
    // An analysis sends no raw subject, so no server folder is made and no subject is repointed from here.
    if (await inAnalysis(this.runner, projectPath)) return { ...result, skipped: 'analysis' }
    // Nothing is written to the server for a project that Send itself would refuse.
    if ((await this.#checkSend(this.runner, 'push', { projectPath, remoteName }))?.refusal) return { ...result, skipped: 'not-valid' }
    const origin = await this.#remoteUrl(projectPath, remoteName)
    const backup = origin && localPath(origin, projectPath)
    // resolve: on Windows git gives the path with forward slashes; show and record it the usual way.
    if (backup) return this.#prepareBackupSubjects(projectPath, remoteName, resolve(backup), result, { trustFolder, madeFolder })
    const parsed = origin && parseSshAddress(origin)
    if (!parsed) return { ...result, skipped: 'no-ssh-origin' }
    const todo = []
    const kept = []
    let any = false
    for (const name of await this.#readSubdatasetPathsFromGitModules(projectPath)) {
      const wanted = wantedOrigin(parsed, name)
      const folder = join(projectPath, name)
      // A committed symbolic link could point at another repository: only a real folder counts as installed.
      const info = await lstat(folder).catch(() => null)
      if (!wanted || !info?.isDirectory() || !(await fileExists(join(folder, '.git')))) continue
      any = true
      const current = await this.#remoteUrl(folder, 'origin')
      if (current === wanted) continue
      if (current !== null && !isDriftedOrigin(current, parsed)) kept.push(name)
      else todo.push({ name, folder, wanted, hadOrigin: current !== null })
    }
    result.kept = kept
    if (!any) return { ...result, skipped: 'no-subjects' }
    if (todo.length === 0) return result
    let ssh
    try {
      ssh = await runSsh(ensureSshArgs(parsed, todo.map((t) => t.name)))
    } catch (error) {
      return { ...result, failed: explainSshFailure({ missing: error?.code === 'ENOENT' }) }
    }
    const parsedOut = parseEnsureOutput(ssh?.stdout)
    const requested = new Set(todo.map((t) => t.name))
    const heard = parsedOut.created.length + parsedOut.exists.length + parsedOut.refused.length
    if (ssh?.timedOut || (ssh?.code !== 0 && heard === 0)) return { ...result, failed: explainSshFailure(ssh ?? {}) }
    result.created = parsedOut.created.filter((n) => requested.has(n))
    result.exists = parsedOut.exists.filter((n) => requested.has(n))
    result.refused = parsedOut.refused.filter((r) => requested.has(r.name)).map((r) => ({ name: r.name, reason: safeReason(r.reason) }))
    const ready = new Set([...result.created, ...result.exists])
    for (const t of todo.filter((x) => ready.has(x.name))) {
      const args = ['-C', t.folder, 'remote', t.hadOrigin ? 'set-url' : 'add', 'origin', t.wanted]
      if (!(await this.runner.run('git', args)).failed) result.pointed.push(t.name)
    }
    return result
  }

  // A backup folder (drive, share) needs one more repository inside it per nested folder, at the same path: there a
  // copy of the backup looks for them. Without these the nested data is never sent.
  async #prepareBackupSubjects(projectPath, remoteName, backup, result, { trustFolder, madeFolder }) {
    const nested = (await this.listDatasets(projectPath)).filter((dataset) => dataset.kind !== 'root')
    if (nested.length === 0) return { ...result, skipped: 'no-subjects' }
    await trustFolder?.(backup)
    if (!(await this.isPreparedFolderRemote(backup))) return { ...result, skipped: 'no-ssh-origin' }
    const made = { ...result, place: 'folder', folders: [] }
    for (const { path: folder, relativePath } of nested) {
      // Not installed here (nothing to send), or a link that could point at another repository.
      if (!(await lstat(folder).catch(() => null))?.isDirectory() || !(await fileExists(join(folder, '.git')))) continue
      const segments = relativePath.split('/')
      const target = join(backup, ...segments)
      let reason = await unfitBackupPlace(backup, segments)
      if (!reason && !(await this.isPreparedFolderRemote(target))) {
        if ((await readdir(target).catch(() => [])).length > 0) {
          reason = 'there are other files in its place in the backup folder'
        } else {
          try {
            await this.prepareFolderRemote(target)
            madeFolder?.(target)
            made.folders.push(relativePath)
          } catch {
            reason = 'the backup folder could not be written to'
          }
        }
      }
      if (reason) {
        made.refused.push({ name: relativePath, reason })
        continue
      }
      const current = await this.#remoteUrl(folder, remoteName)
      if (current === null) {
        await this.runner.run('git', ['-C', folder, 'remote', 'add', remoteName, target])
      } else if (resolve(localPath(current, folder) ?? current) !== resolve(target)) {
        made.kept.push(relativePath)
      }
    }
    return made
  }

  async #remoteUrl(folder, remote) {
    const got = await this.runner.run('git', ['-C', folder, 'remote', 'get-url', remote])
    const url = got.stdout?.trim()
    return got.failed || !url ? null : url
  }

  // Checked before a folder is written to, so a bad or taken name never leaves a half-made copy behind.
  async assertNewRemoteName(projectPath, remoteName) {
    assertSafeRemoteName(remoteName)
    const known = (await this.runner.run('git', ['-C', projectPath, 'remote'])).stdout.split(/\r?\n/).map((n) => n.trim())
    if (known.includes(remoteName)) {
      throw new Error(`This project already has a remote named "${remoteName}". Pick a different name.`)
    }
  }

  // A bare repository the app already set up for git-annex (a retry after a later step failed).
  async isPreparedFolderRemote(folderPath) {
    const bare = await this.runner.run('git', ['--git-dir', folderPath, 'rev-parse', '--is-bare-repository'])
    return !bare.failed && bare.stdout.trim() === 'true' && (await fileExists(join(folderPath, 'annex')))
  }

  // An empty folder (USB drive, mounted share) becomes a bare repository. git-annex must be initialised
  // in it up front, or the first `datalad push` sends history only and no data (verified with DataLad 1.6).
  async prepareFolderRemote(folderPath) {
    if (!isAbsolute(folderPath)) {
      throw new Error('Use the full path of the folder (for example /Volumes/USB/my-study).')
    }
    // Only a folder that was empty (or missing) when we started may be cleaned up afterwards.
    const before = await readdir(folderPath).catch(() => null)
    const startedEmpty = before === null || before.length === 0
    for (const args of [
      ['init', '--bare', '--', folderPath],
      ['--git-dir', folderPath, 'annex', 'init', 'Worldline Desktop backup'] // bare repo: the runner's safe.bareRepository=explicit needs this
    ]) {
      const result = await this.runner.run('git', args)
      if (result.failed) {
        // A half-made repository would make the folder look "not empty" and block a retry.
        if (startedEmpty) {
          await Promise.all(BARE_REPOSITORY_ENTRIES.map((name) => rm(join(folderPath, name), { recursive: true, force: true })))
        }
        throw new Error(`Could not prepare ${folderPath}: ${(result.stderr || result.stdout).trim()}`)
      }
    }
    return { ok: true, folderPath }
  }

  // After the first `push --to`, make that remote the branch's upstream so Update/Publish use it.
  // accepts: what to remember about sending there. 'yes' for a remote the person made and just sent to; 'no' for one
  // that was only fetched (read only), which also must already have the branch: none is ever guessed.
  async trackRemote(projectPath, remoteName, { accepts = 'yes' } = {}) {
    assertSafeRemoteName(remoteName)
    if (accepts !== 'yes' && accepts !== 'no') {
      throw new Error('The answer must be yes or no.')
    }
    const current = this.#firstLine((await this.runner.run('git', ['-C', projectPath, 'branch', '--show-current'])).stdout)
    if (!current) {
      throw new Error('Not on a branch: switch to a branch first.')
    }
    // Windows datasets sit on "adjusted/<branch>(unlocked)"; datalad pushes <branch> itself.
    const branch = ADJUSTED_BRANCH_PATTERN.exec(current)?.[1] ?? current
    const upstream = `${remoteName}/${branch}`
    if (accepts === 'no') {
      // Read only never takes over a place for saves: go on only when git says plainly that none is set (exit 1).
      for (const name of new Set([current, branch])) {
        const set = await this.runner.run('git', ['-C', projectPath, 'config', '--get', `branch.${name}.merge`])
        if (set.exitCode !== 1) {
          throw new Error('This project already has a place for its saves, and that stays as it is.')
        }
      }
    }
    if (accepts === 'no' && (await this.runner.run('git', ['-C', projectPath, 'rev-parse', '--verify', '-q', `refs/remotes/${upstream}`])).failed) {
      throw new Error(`${remoteName} has no branch called ${branch}.`)
    }
    // The checked-out branch drives the app's status (@{u}); on an adjusted branch DataLad looks up the push
    // target on the base branch, so that one needs it too (otherwise a plain Publish finds no target).
    const targets = branch === current ? [[]] : [[], [branch]]
    for (const extra of targets) {
      const result = await this.runner.run('git', ['-C', projectPath, 'branch', `--set-upstream-to=${upstream}`, ...extra])
      if (result.failed) {
        throw new Error(`Could not connect the branch to ${upstream}: ${(result.stderr || result.stdout).trim()}`)
      }
    }
    if (accepts === 'no') {
      await this.setSourceAccepts(projectPath, 'no') // read only: a failure here must not leave it looking writable
    } else {
      // A remote this app added itself is one the person made: they can publish to it.
      await this.setSourceAccepts(projectPath, 'yes').catch(() => {})
    }
    return { ok: true, upstream }
  }

  // Does the place this project came from accept changes? Kept in the project's own git settings.
  // SECURITY: this value only steers wording and which buttons show. Publish is always really attempted by the
  // person's click, so a wrong or hostile value never grants or blocks anything security-relevant.
  async getSourceAccepts(projectPath) {
    await this.#ensureGitProject(projectPath)
    const result = await this.runner.run('git', ['-C', projectPath, 'config', '--local', '--get', 'worldline.sourceAccepts'])
    const value = result.failed ? null : this.#firstLine(result.stdout)
    return value === 'yes' || value === 'no' ? value : null
  }

  async setSourceAccepts(projectPath, value) {
    if (value !== 'yes' && value !== 'no') {
      throw new Error('The answer must be yes or no.')
    }
    await this.#ensureGitProject(projectPath)
    const result = await this.runner.run('git', ['-C', projectPath, 'config', '--local', 'worldline.sourceAccepts', value])
    if (result.failed) {
      throw new Error(`Could not remember the answer: ${(result.stderr || result.stdout).trim()}`)
    }
    return { ok: true }
  }

  async clearSourceAccepts(projectPath) {
    await this.#ensureGitProject(projectPath)
    // Exit 5 means there was nothing to remove: the goal (no answer stored) already holds.
    await this.runner.run('git', ['-C', projectPath, 'config', '--local', '--unset', 'worldline.sourceAccepts'])
    return { ok: true }
  }

  // Best-effort, called on every project open (see detectProjectType in
  // app.js) so OS noise files are ALWAYS excluded — not something the
  // researcher has to remember to click. .git/info/exclude rather than
  // .gitignore: it's untracked/local-only, takes effect immediately with no
  // Save/commit needed, and doesn't push a macOS-specific rule to
  // collaborators or the shared studies server via the tracked .gitignore.
  async ignoreOsNoiseFiles(projectPath) {
    let datasets
    try {
      datasets = await this.listDatasets(projectPath)
    } catch {
      return []
    }

    const results = []
    for (const dataset of datasets) {
      results.push(await this.#addOsNoiseExcludes(dataset.path))
    }
    return results
  }

  async #addOsNoiseExcludes(datasetPath) {
    const gitDirResult = await this.runner.run('git', ['-C', datasetPath, 'rev-parse', '--git-dir'])
    if (gitDirResult.failed) {
      return { datasetPath, added: false }
    }

    // A dataset installed as a real git submodule (gitlink) has its .git as a
    // file pointing elsewhere (e.g. "../.git/modules/name") — rev-parse
    // resolves that for us, returning an absolute path in that case and a
    // relative one (typically ".git") for an ordinary repo.
    const gitDir = this.#firstLine(gitDirResult.stdout)
    const excludeDir = isAbsolute(gitDir) ? gitDir : join(datasetPath, gitDir)
    const excludePath = join(excludeDir, 'info', 'exclude')

    // A symlinked info folder or exclude file (from a repository's own content) would redirect the write.
    for (const path of [join(excludeDir, 'info'), excludePath]) {
      const info = await lstat(path).catch(() => null)
      if (info?.isSymbolicLink()) {
        return { datasetPath, added: false }
      }
    }

    let existingContent = ''
    try {
      existingContent = await readFile(excludePath, 'utf8')
    } catch {
      // No info/exclude yet — fine, we create one below.
    }

    const existingLines = new Set(existingContent.split(/\r?\n/).map((line) => line.trim()).filter(Boolean))
    const addedPatterns = OS_NOISE_PATTERNS.filter((pattern) => !existingLines.has(pattern))
    if (addedPatterns.length === 0) {
      return { datasetPath, added: false }
    }

    const prefix = existingContent.length === 0 || existingContent.endsWith('\n') ? existingContent : `${existingContent}\n`
    await mkdir(join(excludeDir, 'info'), { recursive: true })
    await writeFile(excludePath, `${prefix}${addedPatterns.join('\n')}\n`, 'utf8')
    return { datasetPath, added: true }
  }

  async listDatasets(projectPath) {
    await this.#ensureGitProject(projectPath)

    const datasets = [{
      path: projectPath,
      relativePath: '.',
      kind: 'root'
    }]

    await this.#collectSubdatasets(projectPath, projectPath, '', datasets)

    return datasets
  }

  // Files of the project and its installed subdatasets: annexed ones with whether the content is on this computer, and
  // ones stored in git itself (kept: true), which are always here.
  // Read-only: only a repo whose annex.uuid is set is asked (`git annex find` would otherwise initialise annex there).
  async listDataFiles(projectPath) {
    const format = '--format=${file}\\t${bytesize}\\n'
    const datasets = await this.listDatasets(projectPath)
    const fail = (dataset) => {
      throw new Error(`Could not list the data files of ${dataset.relativePath === '.' ? 'the project' : dataset.relativePath}.`)
    }
    const listOne = async (dataset) => {
      const repo = dataset.path
      const prefix = dataset.relativePath === '.' ? '' : `${dataset.relativePath}/`
      const git = async (...args) => {
        const result = await this.runner.run('git', ['-C', repo, ...args])
        return result.failed ? fail(dataset) : (result.stdout ?? '').split('\0').filter(Boolean)
      }
      const keptBesides = async (others) => {
        const [staged, deleted] = await Promise.all([git('ls-files', '-z', '--stage'), git('ls-files', '-z', '--deleted')])
        const skip = new Set([...others, ...deleted])
        // Mode 100…: an ordinary file. Links (annexed files among them) and sub-datasets are left out.
        const paths = new Set(staged.filter((entry) => entry.startsWith('100')).map((entry) => entry.slice(entry.indexOf('\t') + 1)))
        return [...paths].filter((path) => !skip.has(path)).map((path) => ({ path: prefix + path, present: true, bytes: null, kept: true }))
      }
      const uuid = await this.runner.run('git', ['-C', repo, 'config', '--get', 'annex.uuid'])
      if (uuid.failed) {
        if (uuid.exitCode !== 1) fail(dataset) // exit 1 = key not set = no annex here
        // git-annex was never set up here: a pointer file is not the data it stands for.
        const grep = await this.runner.run('git', ['-C', repo, 'grep', '--cached', '-I', '-z', '-l', '-e', '^/annex/objects/'])
        if (grep.failed && grep.exitCode !== 1) fail(dataset)
        return keptBesides((grep.stdout ?? '').split('\0').filter(Boolean))
      }
      const found = await Promise.all([
        this.runner.run('git', ['-C', repo, 'annex', 'find', '--in=here', format]),
        this.runner.run('git', ['-C', repo, 'annex', 'find', '--not', '--in=here', format])
      ])
      if (found.some((result) => result.failed)) {
        fail(dataset)
      }
      const annexed = found.flatMap((result, index) =>
        (result.stdout ?? '').split(/\r?\n/).filter(Boolean).map((line) => {
          const tab = line.lastIndexOf('\t') // a file name may hold a tab; the size is the last field
          const size = line.slice(tab + 1)
          return { path: line.slice(0, tab), present: index === 0, bytes: /^\d+$/.test(size) ? Number(size) : null }
        })
      )
      const kept = await keptBesides(annexed.map((file) => file.path))
      return [...annexed.map((file) => ({ ...file, path: prefix + file.path })), ...kept]
    }
    return (await mapAtOnce(datasets, listOne)).flat()
  }

  async #collectSubdatasets(rootPath, currentPath, relativePrefix, datasets) {
    const subdatasetPaths = await this.#readSubdatasetPathsFromGitModules(currentPath)
    for (const relativePath of subdatasetPaths) {
      const combinedRelativePath = relativePrefix ? `${relativePrefix}/${relativePath}` : relativePath
      const combinedPath = join(rootPath, combinedRelativePath)
      datasets.push({
        path: combinedPath,
        relativePath: combinedRelativePath,
        kind: 'subdataset'
      })
      await this.#collectSubdatasets(rootPath, combinedPath, combinedRelativePath, datasets)
    }
  }

  async readGitignore(projectPath, relativeDatasetPath = '.') {
    await this.#ensureGitProject(projectPath)

    const datasetPath = await this.#resolveInsideProject(projectPath, relativeDatasetPath)
    const gitignorePath = join(datasetPath, '.gitignore')
    const exists = await gitignoreExists(gitignorePath)

    return {
      relativeDatasetPath,
      content: exists ? await readFile(gitignorePath, 'utf8') : '',
      exists
    }
  }

  async addIgnorePatterns(projectPath, relativeDatasetPaths, patterns) {
    await this.#ensureGitProject(projectPath)

    const cleanPatterns = [...new Set((patterns ?? []).map((pattern) => pattern.trim()).filter(Boolean))]
    const targetPaths = [...new Set(relativeDatasetPaths ?? [])]

    // This writes files outside runCommand, so the analysis gate is asked here: all targets before any is written.
    const refusal = await this.#analysisGate(this.runner, 'addIgnorePatterns', { projectPath, paths: targetPaths.map((path) => join(path, '.gitignore')) })
    if (refusal) {
      throw Object.assign(new Error(refusal.message), { code: refusal.code })
    }

    const results = []
    for (const relativeDatasetPath of targetPaths) {
      results.push(await this.#addIgnorePatternsToDataset(projectPath, relativeDatasetPath, cleanPatterns))
    }

    return results
  }

  async #addIgnorePatternsToDataset(projectPath, relativeDatasetPath, cleanPatterns) {
    const datasetPath = await this.#resolveInsideProject(projectPath, relativeDatasetPath)
    const gitignorePath = join(datasetPath, '.gitignore')
    const exists = await gitignoreExists(gitignorePath)
    const existingContent = exists ? await readFile(gitignorePath, 'utf8') : ''
    const existingLines = new Set(
      existingContent
        .split(/\r?\n/)
        .map((line) => line.trim())
        .filter(Boolean)
    )

    const addedPatterns = cleanPatterns.filter((pattern) => !existingLines.has(pattern))
    if (addedPatterns.length === 0) {
      return { relativeDatasetPath, addedPatterns: [], content: existingContent }
    }

    const prefix = existingContent.length === 0 || existingContent.endsWith('\n') ? existingContent : `${existingContent}\n`
    const nextContent = `${prefix}${addedPatterns.join('\n')}\n`
    await writeFile(gitignorePath, nextContent, 'utf8')

    return { relativeDatasetPath, addedPatterns, content: nextContent }
  }

  // A folder committed as a symlink (sub-01 -> /elsewhere) must not redirect writes out of the project.
  async #resolveInsideProject(projectPath, relativeDatasetPath) {
    const datasetPath = this.#resolveDatasetPath(projectPath, relativeDatasetPath)
    const [root, real] = await Promise.all([realpath(projectPath), realpath(datasetPath).catch(() => null)])
    if (real !== null && real !== root && !real.startsWith(root.endsWith(sep) ? root : `${root}${sep}`)) {
      throw new Error(`Dataset path resolves outside the project: ${relativeDatasetPath}`)
    }
    return datasetPath
  }

  #resolveDatasetPath(projectPath, relativeDatasetPath) {
    if (relativeDatasetPath === '.') {
      return projectPath
    }
    if (!isSafeRelativeSubdatasetPath(relativeDatasetPath)) {
      throw new Error(`Invalid dataset path: ${relativeDatasetPath}`)
    }
    return join(projectPath, relativeDatasetPath)
  }

  async listBranches(projectPath) {
    await this.#ensureGitProject(projectPath)

    const branchResult = await this.runner.run('git', [
      '-C',
      projectPath,
      'branch',
      '--format=%(refname:short)'
    ])

    if (branchResult.failed) {
      throw new Error(
        `Could not list branches for project: ${projectPath} (${branchResult.stderr.trim() || 'unknown error'})`
      )
    }

    const currentBranchResult = await this.runner.run('git', ['-C', projectPath, 'branch', '--show-current'])
    const branches = (branchResult.stdout ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)
      .sort((left, right) => left.localeCompare(right))

    const currentBranch = this.#firstLine(currentBranchResult.stdout)

    return {
      projectPath,
      currentBranch,
      detachedHead: !currentBranch,
      branches
    }
  }

  async getLastCommit(projectPath) {
    try {
      await this.#ensureGitProject(projectPath)
    } catch {
      return {
        hasCommit: false,
        reason: 'not-git'
      }
    }

    const result = await this.runner.run('git', [
      '-C',
      projectPath,
      'log',
      '-1',
      '--format=%ct%x00%h%x00%s%x00%B',
      ...NOT_ADJUSTED_COMMIT
    ])

    if (result.failed) {
      const diagnostics = `${result.stderr ?? ''}\n${result.stdout ?? ''}`
      if (NO_COMMITS_PATTERN.test(diagnostics)) {
        return {
          hasCommit: false,
          reason: 'no-commits'
        }
      }

      return {
        hasCommit: false,
        reason: 'unavailable'
      }
    }

    const [timestampLine, commitHashLine, subjectLine, ...messageParts] = (result.stdout ?? '').split('\u0000')
    const timestamp = Number.parseInt(timestampLine, 10)

    if (!Number.isFinite(timestamp)) {
      return {
        hasCommit: false,
        reason: 'unavailable'
      }
    }

    return {
      hasCommit: true,
      timestamp,
      commitHash: (commitHashLine ?? '').trim(),
      subject: (subjectLine ?? '').trim(),
      message: messageParts.join('\u0000').trim()
    }
  }

  async getWorkingTreeStatus(projectPath) {
    await this.#ensureGitProject(projectPath)

    const parsed = await this.#readGitStatus(projectPath)
    const subdatasetPaths = new Set(await this.#readSubdatasetPathsFromGitModules(projectPath))

    const listed = await Promise.all(
      parsed.files.map(async (file) => {
        if (!subdatasetPaths.has(file.path)) {
          return file
        }

        const nestedFiles = await this.#collectSubmoduleStatus(projectPath, file.path)
        if (await this.#isOnlyAdjusted(projectPath, file, nestedFiles)) {
          return null
        }

        return { ...file, isSubmodule: true, nestedFiles }
      })
    )
    const files = listed.filter(Boolean)
    const dropped = listed.length - files.length

    const merge = await this.#readMergeState(projectPath, parsed.conflictCount)
    const withSides = files.map((file) => {
      const stages = merge.unmerged.get(file.path)
      return file.conflicted && stages ? { ...file, sides: { ours: Boolean(stages['2']), theirs: Boolean(stages['3']) } } : file
    })

    return {
      projectPath,
      ...parsed,
      clean: files.length === 0,
      totalChanged: files.length,
      unstagedCount: parsed.unstagedCount - dropped,
      files: withSides,
      conflicts: [...merge.unmerged].map(([path, stages]) => ({
        path,
        sides: { ours: Boolean(stages['2']), theirs: Boolean(stages['3']) }
      })),
      mergeInProgress: merge.mergeInProgress,
      mergeBranch: merge.mergeBranch
    }
  }

  async #readGitStatus(projectPath) {
    const result = await this.runner.run('git', [
      '-C',
      projectPath,
      '-c',
      'core.quotePath=false',
      'status',
      '--porcelain',
      '--untracked-files=all'
    ])

    if (result.failed) {
      throw new Error(
        `Could not read working tree status for project: ${projectPath} (${result.stderr.trim() || 'unknown error'})`
      )
    }

    return parseGitStatusPorcelain(result.stdout ?? '')
  }

  async #collectSubmoduleStatus(projectPath, relativeSubdatasetPath) {
    const submodulePath = join(projectPath, relativeSubdatasetPath)
    const result = await this.runner.run('git', [
      '-C',
      submodulePath,
      '-c',
      'core.quotePath=false',
      'status',
      '--porcelain',
      '--untracked-files=all'
    ])

    if (result.failed) {
      return []
    }

    const parsed = parseGitStatusPorcelain(result.stdout ?? '')
    const nestedSubdatasetPaths = new Set(await this.#readSubdatasetPathsFromGitModules(submodulePath))

    const listed = await Promise.all(
      parsed.files.map(async (file) => {
        const combinedPath = `${relativeSubdatasetPath}/${file.path}`

        if (!nestedSubdatasetPaths.has(file.path)) {
          return { ...file, path: combinedPath }
        }

        const nestedFiles = await this.#collectSubmoduleStatus(projectPath, combinedPath)
        if (await this.#isOnlyAdjusted(submodulePath, file, nestedFiles)) {
          return null
        }

        return { ...file, path: combinedPath, isSubmodule: true, nestedFiles }
      })
    )
    return listed.filter(Boolean)
  }

  // On Windows a nested dataset sits on an adjusted branch, so git calls it modified although nothing is to be saved
  // (see isAdjustedCommitOn). Only exactly that case counts; anything unclear stays listed.
  async #isOnlyAdjusted(parentPath, file, nestedFiles) {
    if (file.statusCode !== ' M' || nestedFiles.length > 0) {
      return false
    }
    const recorded = await this.runner.run('git', ['-C', parentPath, 'rev-parse', `:${file.path}`])
    return !recorded.failed && isAdjustedCommitOn(this.runner, join(parentPath, file.path), recorded.stdout.trim())
  }

  /** The short ID of the last save that changed this file, or null (never saved, or inside a nested dataset). */
  async getLastSaveOfFile(projectPath, relativePath) {
    await this.#ensureGitProject(projectPath)
    if (typeof relativePath !== 'string' || !relativePath || /\0|^[\\/]|^[A-Za-z]:|(^|[\\/])\.\.([\\/]|$)/.test(relativePath)) {
      throw new Error('The file must be inside the project.')
    }
    // ponytail: files of nested datasets are not looked into; run git in the nested folder if people need it.
    const result = await this.runner.run('git', [
      '-C', projectPath, '--literal-pathspecs', 'log', '-1', '--format=%h',
      ...NOT_ADJUSTED_COMMIT, '--', relativePath
    ])
    if (result.failed) {
      if (NO_COMMITS_PATTERN.test(`${result.stderr ?? ''}\n${result.stdout ?? ''}`)) return null
      throw new Error(`Could not read the history of this file: ${result.stderr.trim() || 'unknown error'}`)
    }
    return (result.stdout ?? '').trim() || null
  }

  async listRecentCommits(projectPath, options = {}) {
    await this.#ensureGitProject(projectPath)

    const requestedLimit = Number.parseInt(options.limit, 10)
    const limit = Number.isFinite(requestedLimit)
      ? Math.min(Math.max(requestedLimit, 1), 100)
      : 20

    const result = await this.runner.run('git', [
      '-C',
      projectPath,
      'log',
      '-n',
      String(limit),
      '--format=%ct%x00%h%x00%an%x00%s%x00%D',
      ...NOT_ADJUSTED_COMMIT
    ])

    if (result.failed) {
      const diagnostics = `${result.stderr ?? ''}\n${result.stdout ?? ''}`
      if (NO_COMMITS_PATTERN.test(diagnostics)) {
        return {
          projectPath,
          commits: []
        }
      }

      throw new Error(
        `Could not list recent commits for project: ${projectPath} (${result.stderr.trim() || 'unknown error'})`
      )
    }

    const commits = []
    for (const line of (result.stdout ?? '').split(/\r?\n/)) {
      if (!line.trim()) {
        continue
      }

      const [timestampRaw, commitHash, author, subject, decorations] = line.split('\u0000')
      const timestamp = Number.parseInt(timestampRaw, 10)
      if (!Number.isFinite(timestamp)) {
        continue
      }

      commits.push({
        timestamp,
        commitHash: (commitHash ?? '').trim(),
        author: (author ?? '').trim(),
        subject: (subject ?? '').trim(),
        tags: (decorations ?? '')
          .split(', ')
          .filter((d) => d.startsWith('tag: '))
          .map((d) => d.slice('tag: '.length).trim())
      })
    }

    return {
      projectPath,
      commits
    }
  }

  async getFileDiff(projectPath, request = {}) {
    // Hostile input is refused before any git process starts.
    const { path, against } = request
    if (!isSafeRelativePath(path)) {
      throw new Error(`Invalid file path: ${String(path)}`)
    }
    if (against !== 'HEAD' && !(typeof against === 'string' && COMMIT_HASH_PATTERN.test(against))) {
      throw new Error(`Invalid commit hash format: ${String(against)}`)
    }
    await this.#ensureGitProject(projectPath)
    const requested = Number.parseInt(request.maxLines, 10)
    const maxLines = Math.min(Math.max(Number.isFinite(requested) && requested > 0 ? requested : DIFF_DEFAULT_LINES, 1), DIFF_MAX_LINES)

    if (against === 'HEAD') {
      const others = await this.runner.run('git', ['-C', projectPath, 'ls-files', '--others', '--exclude-standard', '-z', '--', path])
      if (!others.failed && (others.stdout ?? '').length > 0) {
        return this.#diffUntrackedFile(projectPath, path, maxLines)
      }
    }

    const result = await this.runner.run('git', ['-C', projectPath, 'diff', against, ...DIFF_SAFE_FLAGS, '-U3', '--', path])
    if (result.failed && !(result.stdout ?? '')) {
      if (against === 'HEAD' && /bad revision|unknown revision|ambiguous argument/i.test(result.stderr ?? '')) {
        throw new Error('There is nothing to compare with yet: this project has no saves yet.')
      }
      throw new Error(`Could not compare ${path}: ${(result.stderr ?? '').trim() || 'unknown error'}`)
    }
    return this.#shapeDiff(projectPath, against, path, result.stdout ?? '', maxLines)
  }

  async #shapeDiff(projectPath, against, path, output, maxLines) {
    if (output.trim() === '') {
      return { kind: 'unchanged', status: 'modified', patch: '', totalLines: 0, truncated: false, oldSize: null, newSize: null }
    }
    const lines = output.split(/\r?\n/)
    const firstHunk = lines.findIndex((line) => line.startsWith('@@'))
    const header = (firstHunk === -1 ? lines : lines.slice(0, firstHunk)).join('\n')
    // A lock/unlock change (symlink <-> regular file) arrives as a delete plus an add: that is a modification.
    const typeChange = /^deleted file mode/m.test(output) && /^new file mode/m.test(output)
    const status = typeChange ? 'modified' : /^new file mode/m.test(header) ? 'added' : /^deleted file mode/m.test(header) ? 'deleted' : 'modified'
    // "\ No newline at end of file" markers are noise: dropped, so counts match what is shown.
    const body = (firstHunk === -1 ? [] : lines.slice(firstHunk)).filter((line) => !line.startsWith('\\'))
    while (body.length > 0 && body.at(-1) === '') {
      body.pop()
    }

    // Annexed data is never shown as text: a locked file is a symlink (mode 120000) whose target holds the key, an
    // unlocked one is a pointer line in git ("/annex/objects/...-s<bytes>--..."); the key holds the size either way.
    const changed = lines.filter((line) => (line.startsWith('-') && !line.startsWith('---')) || (line.startsWith('+') && !line.startsWith('+++')))
    const isSymlink = /^(?:(?:new file|deleted file|old|new) mode 120000|index \S+ 120000)$/m.test(output)
    const isAnnexPointer = changed.length > 0 && changed.every((line) => /annex\/objects\/.*-s\d+--/.test(line))
    if (isSymlink || isAnnexPointer) {
      const sizeOf = (sign) => {
        const line = changed.find((candidate) => candidate.startsWith(sign))
        const match = line ? ANNEX_KEY_SIZE.exec(line) : null
        return match ? Number(match[1]) : null
      }
      return {
        kind: 'binary',
        status,
        patch: '',
        totalLines: 0,
        truncated: false,
        oldSize: sizeOf('-'),
        newSize: sizeOf('+') ?? (status === 'deleted' ? null : await this.#worktreeSize(projectPath, path))
      }
    }

    if (firstHunk === -1 && !/^Binary files .* differ$/m.test(header) && !/^GIT binary patch$/m.test(header)) {
      const note = /^old mode/m.test(header)
        ? 'Only the file permissions changed.'
        : status === 'added'
          ? 'This is an empty file.'
          : status === 'deleted'
            ? 'The file was empty and is now deleted.'
            : 'Nothing to show for this change.'
      return { kind: 'note', status, note, patch: '', totalLines: 0, truncated: false, oldSize: null, newSize: null }
    }

    if (/^Binary files .* differ$/m.test(header) || /^GIT binary patch$/m.test(header) || firstHunk === -1) {
      return {
        kind: 'binary',
        status,
        patch: '',
        totalLines: 0,
        truncated: false,
        oldSize: status === 'added' ? null : await this.#blobSize(projectPath, against, path),
        newSize: status === 'deleted' ? null : await this.#worktreeSize(projectPath, path)
      }
    }

    return {
      kind: 'text',
      status,
      patch: body.slice(0, maxLines).join('\n'),
      totalLines: body.length,
      truncated: body.length > maxLines,
      oldSize: null,
      newSize: null
    }
  }

  async #blobSize(projectPath, rev, path) {
    const result = await this.runner.run('git', ['-C', projectPath, 'cat-file', '-s', `${rev}:${path}`])
    const size = Number.parseInt((result.stdout ?? '').trim(), 10)
    return result.failed || !Number.isFinite(size) ? null : size
  }

  async #worktreeSize(projectPath, path) {
    const info = await lstat(join(projectPath, path)).catch(() => null)
    return info?.isFile() ? info.size : null
  }

  // An untracked file has no saved version: show its start as all-added lines. Never reads outside the
  // project (a symlink, or a path through a symlinked folder, is reported as a data file instead).
  async #diffUntrackedFile(projectPath, path, maxLines) {
    const data = (size) => ({ kind: 'binary', status: 'added', patch: '', totalLines: 0, truncated: false, oldSize: null, newSize: size })
    const full = join(projectPath, path)
    const info = await lstat(full).catch(() => null)
    if (!info) {
      return { kind: 'unchanged', status: 'added', patch: '', totalLines: 0, truncated: false, oldSize: null, newSize: null }
    }
    const [realRoot, realFile] = await Promise.all([realpath(projectPath).catch(() => null), realpath(full).catch(() => null)])
    if (!info.isFile() || !realRoot || !realFile || !isInsideFolder(realRoot, realFile)) {
      return data(info.isFile() ? info.size : null)
    }

    const handle = await open(realFile, 'r')
    let bytes
    try {
      const buffer = Buffer.alloc(Math.min(info.size, UNTRACKED_READ_LIMIT))
      const { bytesRead } = await handle.read(buffer, 0, buffer.length, 0)
      bytes = buffer.subarray(0, bytesRead)
    } finally {
      await handle.close()
    }
    if (bytes.subarray(0, 8000).includes(0)) {
      return data(info.size)
    }

    const fileLines = bytes.toString('utf8').split(/\r?\n/)
    if (fileLines.at(-1) === '') {
      fileLines.pop()
    }
    const body = [`@@ -0,0 +1,${fileLines.length} @@`, ...fileLines.map((line) => `+${line}`)]
    return {
      kind: 'text',
      status: 'added',
      patch: body.slice(0, maxLines).join('\n'),
      totalLines: body.length,
      truncated: body.length > maxLines,
      byteLimited: info.size > UNTRACKED_READ_LIMIT, // only the first MiB was read
      oldSize: null,
      newSize: null
    }
  }

  async listChangesSince(projectPath, commitHash) {
    if (!(typeof commitHash === 'string' && COMMIT_HASH_PATTERN.test(commitHash))) {
      throw new Error(`Invalid commit hash format: ${String(commitHash)}`)
    }
    await this.#ensureGitProject(projectPath)
    const result = await this.runner.run('git', ['-C', projectPath, 'diff', commitHash, '--name-status', '-z', ...DIFF_SAFE_FLAGS, '--'])
    if (result.failed) {
      throw new Error(`Could not compare with this save: ${(result.stderr ?? '').trim() || 'unknown error'}`)
    }
    const fields = (result.stdout ?? '').split('\0').filter(Boolean)
    const names = { A: 'added', D: 'deleted' }
    const changes = []
    for (let index = 0; index + 1 < fields.length; index += 2) {
      changes.push({ status: names[fields[index]] ?? 'modified', path: fields[index + 1] })
    }
    return changes
  }

  async getCommitDetails(projectPath, commitHash) {
    await this.#ensureGitProject(projectPath)

    if (!COMMIT_HASH_PATTERN.test(commitHash)) {
      throw new Error(`Invalid commit hash format: ${commitHash}`)
    }

    const [metaResult, statResult, nameResult] = await Promise.all([
      this.runner.run('git', [
        '-C', projectPath,
        'log', '-1',
        '--format=%ct%x00%H%x00%P%x00%an%x00%s%x00%B',
        commitHash
      ]),
      this.runner.run('git', [
        '-C', projectPath,
        'diff-tree', '--no-commit-id', '-r', '--stat', '--root',
        commitHash
      ]),
      this.runner.run('git', [
        '-C', projectPath,
        'diff-tree', '--no-commit-id', '-r', '--name-only', '-z', '--root',
        commitHash
      ])
    ])

    if (metaResult.failed) {
      throw new Error(
        `Could not get commit details: ${metaResult.stderr.trim() || 'unknown error'}`
      )
    }

    const [timestampRaw, longHash, parents, author, subject, ...bodyParts] =
      (metaResult.stdout ?? '').split('\u0000')
    const timestamp = Number.parseInt(timestampRaw, 10)

    const statLines = (statResult.stdout ?? '')
      .split(/\r?\n/)
      .map((l) => l.trimEnd())
      .filter(Boolean)

    const changedFiles = (nameResult.stdout ?? '').split('\0').filter(Boolean)

    return {
      commitHash: (longHash ?? commitHash).trim(),
      parentHash: (parents ?? '').trim().split(' ')[0] || null, // first parent; none for the very first save
      timestamp: Number.isFinite(timestamp) ? timestamp : null,
      author: (author ?? '').trim(),
      subject: (subject ?? '').trim(),
      message: bodyParts.join('\u0000').trim(),
      stat: statLines.join('\n'),
      changedFiles
    }
  }

  /** The server branch this folder follows: { remote, branch, url }, or null. On an adjusted branch: the one underneath. */
  async upstreamOf(projectPath) {
    const read = async (...args) => {
      const result = await this.runner.run('git', ['-C', projectPath, ...args])
      return result.failed ? '' : (result.stdout ?? '').trim()
    }
    const current = await read('branch', '--show-current')
    const local = ADJUSTED_BRANCH_PATTERN.exec(current)?.[1] ?? current
    if (!local) return null
    const remote = await read('config', '--get', `branch.${local}.remote`)
    const merge = await read('config', '--get', `branch.${local}.merge`)
    const branch = /^refs\/heads\/([^:*^\s]+)$/.exec(merge)?.[1]
    if (!branch || !remote || remote === '.' || remote.startsWith('-')) return null
    const url = await read('remote', 'get-url', remote)
    return url ? { remote, branch, url } : null
  }

  // Asks the server what is new on the followed branch, and nothing else: only the remote-tracking branch moves. No
  // file, local branch or tag changes, nothing is merged, nobody is asked for a password, and the folder's hooks stay
  // off. The raw error is never returned: it can hold credentials.
  async checkRemote(projectPath, { signal } = {}) {
    const upstream = await this.upstreamOf(projectPath)
    if (!upstream) return { ok: false, reason: 'No server is connected.' }
    const { remote, branch } = upstream
    const result = await this.runner.run('git', [
      '-C', projectPath, ...SAFE_FETCH_SETTINGS.flatMap((setting) => ['-c', setting]),
      'fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--refmap=', '--', remote, `+refs/heads/${branch}:refs/remotes/${remote}/${branch}`
    ], { signal, timeoutMs: CHECK_TIMEOUT_MS, env: CHECK_ENV })
    if (!result.failed) return { ok: true }
    const said = result.stderr ?? ''
    if (result.cancelled) return { ok: false, reason: 'The check was stopped.' }
    if (/timed out after \d+ms/.test(said)) return { ok: false, reason: 'The server did not answer in time.' }
    if (/permission denied|authentication failed|could not read (username|password)|terminal prompts disabled/i.test(said)) {
      return { ok: false, reason: 'The server asked for a password, and a check never asks for one.' }
    }
    if (/does not appear to be a git repository/.test(said)) {
      return { ok: false, reason: 'The other end was not found. Is the drive plugged in, or the share connected?' }
    }
    return { ok: false, reason: 'The server could not be reached.' }
  }

  async getProjectHealth(projectPath) {
    await this.#ensureGitProject(projectPath)

    const [sync, missingContent, sourceAccepts] = await Promise.all([
      this.#readSyncStatus(projectPath),
      this.#readMissingContentStatus(projectPath),
      this.getSourceAccepts(projectPath)
    ])

    const nested = await this.#withNestedUnsent(projectPath, sync)

    return {
      projectPath,
      ...sync,
      ...nested,
      ...missingContent,
      sourceAccepts
    }
  }

  // Send also sends the nested folders (push -r), so their unsent saves count too. null = could not tell, never 0.
  // A nested folder without that remote has nothing to count: Send cannot send it, so it is named in notThere.
  async #withNestedUnsent(projectPath, { upstream, ahead }) {
    const notThere = []
    if (!Number.isInteger(ahead)) {
      return { ahead, notThere }
    }
    const remoteName = upstream.split('/')[0]
    const nested = (await this.listDatasets(projectPath)).filter((dataset) => dataset.kind !== 'root')
    let total = ahead
    let next = 0
    // At most 8 at a time (Windows spawns are slow).
    await Promise.all(Array.from({ length: Math.min(8, nested.length) }, async () => {
      while (next < nested.length && total !== null) {
        const { path, relativePath } = nested[next++]
        // An uninstalled nested folder is empty: git there would answer for the parent project.
        if (!(await fileExists(join(path, '.git')))) continue
        if ((await this.runner.run('git', ['-C', path, 'remote', 'get-url', remoteName])).failed) {
          notThere.push(relativePath)
          continue
        }
        const current = this.#firstLine((await this.runner.run('git', ['-C', path, 'branch', '--show-current'])).stdout) ?? ''
        const base = ADJUSTED_BRANCH_PATTERN.exec(current)?.[1]
        const count = await this.runner.run('git', ['-C', path, 'rev-list', '--count', base ? `refs/heads/${base}` : 'HEAD', '--not', `--remotes=${remoteName}`])
        const unsent = Number.parseInt(count.stdout, 10)
        total = count.failed || !Number.isFinite(unsent) || total === null ? null : total + unsent
      }
    }))
    // An analysis never sends the raw folders it was made from.
    const analysis = notThere.length > 0 && await inAnalysis(this.runner, projectPath)
    return { ahead: total, notThere: notThere.filter((path) => !analysis || isDerivatives(path.split('/')[0])).sort() }
  }

  async #checkPython() {
    const attemptedDetails = []

    for (const candidate of this.#pythonCandidates()) {
      const result = await this.runner.run(candidate.command, candidate.args)

      if (result.failed) {
        const details = (result.stderr || result.stdout || '').trim()
        if (details) {
          attemptedDetails.push(`${candidate.label}: ${details}`)
        }
        continue
      }

      const versionLine = this.#firstLine(result.stdout || result.stderr)
      if (versionLine && /^Python\s+3(\D|$)/i.test(versionLine)) {
        return {
          available: true,
          version: versionLine,
          details: null,
          command: [candidate.command, ...candidate.args.slice(0, -1)].join(' ')
        }
      }

      attemptedDetails.push(
        `${candidate.label}: ${versionLine || 'returned an unknown version string'}`
      )
    }

    return {
      available: false,
      version: null,
      details:
        attemptedDetails.join(' | ') || 'No supported Python 3 command was found in PATH.'
    }
  }

  #pythonCandidates() {
    const candidates = [
      ...(this.privatePython ? [{ command: this.privatePython, args: ['--version'], label: 'private python --version' }] : []),
      {
        command: 'python3',
        args: ['--version'],
        label: 'python3 --version'
      },
      {
        command: 'python',
        args: ['--version'],
        label: 'python --version'
      }
    ]

    if (process.platform === 'win32') {
      candidates.unshift({
        command: 'py',
        args: ['-3', '--version'],
        label: 'py -3 --version'
      })
    }

    return candidates
  }

  async #checkTool(command, args) {
    const result = await this.runner.run(command, args)
    if (result.failed) {
      return {
        available: false,
        version: null,
        details: result.stderr.trim() || result.stdout.trim()
      }
    }

    return {
      available: true,
      version: this.#firstLine(result.stdout || result.stderr),
      details: null
    }
  }

  #firstLine(text) {
    return (text ?? '').split(/\r?\n/, 1)[0].trim() || null
  }

  async #ensureGitProject(projectPath) {
    const result = await this.runner.run('git', ['-C', projectPath, 'rev-parse', '--is-inside-work-tree'])
    if (result.failed) {
      throw new Error(`Path is not a git repository: ${projectPath}`)
    }
  }

  // What a delete would lose for good, over the project and every installed nested dataset (a BIDS subject is one).
  // null means "could not tell", never "none". Nested datasets without a remote of their own add nothing to the
  // unsent count (ponytail: their unsent saves are not counted, only the project's remote is asked).
  async getDeletionRisk(projectPath) {
    const datasets = await this.listDatasets(projectPath)
    // An uninstalled nested dataset is an empty folder: git there would answer for the parent project.
    const installed = (await Promise.all(datasets.map(async (d) => d.kind === 'root' || (await fileExists(join(d.path, '.git')))))).map(Boolean)
    const parts = await Promise.all(datasets.filter((_, i) => installed[i]).map((d) => this.#riskOf(d.path)))
    const total = (key) => (parts.some((part) => part[key] === null) ? null : parts.reduce((sum, part) => sum + part[key], 0))
    const hasRemote = parts[0].hasRemote
    const withRemote = parts.filter((part) => part.hasRemote)

    return {
      hasRemote,
      unsavedChanges: total('unsavedChanges'),
      unsentSaves: !hasRemote || withRemote.some((part) => part.unsentSaves === null) ? null : withRemote.reduce((sum, part) => sum + part.unsentSaves, 0),
      onlyHereCount: total('onlyHereCount')
    }
  }

  async #riskOf(repoPath) {
    const [status, sync, onlyHere] = await Promise.all([
      this.runner.run('git', ['-C', repoPath, 'status', '--porcelain']),
      this.#readSyncStatus(repoPath),
      this.#readOnlyHere(repoPath)
    ])
    const lines = (result) => (result.stdout ?? '').split(/\r?\n/).filter((line) => line.trim() !== '').length

    return {
      hasRemote: sync.hasUpstream,
      unsavedChanges: status.failed ? null : lines(status),
      unsentSaves: sync.hasUpstream ? sync.ahead : null,
      onlyHereCount: onlyHere.failed ? null : lines(onlyHere)
    }
  }

  // Only a repo whose annex.uuid is set is asked: `git annex find` would otherwise initialise git-annex in a plain git project.
  async #readOnlyHere(projectPath) {
    const uuid = await this.runner.run('git', ['-C', projectPath, 'config', '--get', 'annex.uuid'])
    if (uuid.failed) {
      return uuid.exitCode === 1 ? { failed: false, stdout: '' } : uuid // exit 1 = key not set = no annex here
    }
    return this.runner.run('git', ['-C', projectPath, 'annex', 'find', '--in', 'here', '--not', '--copies', '2'])
  }

  async #readSyncStatus(projectPath) {
    // On an adjusted branch (Windows) the remote belongs to the branch underneath, and so do the saves to send:
    // the adjusted branch has no upstream after a download, and carries a commit of git-annex's own.
    const current = this.#firstLine((await this.runner.run('git', ['-C', projectPath, 'branch', '--show-current'])).stdout) ?? ''
    const base = ADJUSTED_BRANCH_PATTERN.exec(current)?.[1]
    const upstreamResult = await this.runner.run('git', [
      '-C',
      projectPath,
      'rev-parse',
      '--abbrev-ref',
      '--symbolic-full-name',
      `${base ?? ''}@{u}`
    ])

    if (upstreamResult.failed) {
      return { hasUpstream: false, upstream: null, ahead: null, behind: null, remoteUrl: null }
    }

    const upstream = this.#firstLine(upstreamResult.stdout)
    const remoteName = upstream?.split('/')[0] ?? null
    const remoteUrl = remoteName ? await this.#readRemoteUrl(projectPath, remoteName) : null

    const countResult = await this.runner.run('git', [
      '-C',
      projectPath,
      'rev-list',
      '--left-right',
      '--count',
      `${upstream}...${base ? `refs/heads/${base}` : 'HEAD'}`
    ])

    if (countResult.failed) {
      return { hasUpstream: true, upstream, ahead: null, behind: null, remoteUrl }
    }

    const [behindRaw, aheadRaw] = (countResult.stdout ?? '').trim().split(/\s+/)
    const behind = Number.parseInt(behindRaw, 10)
    const ahead = Number.parseInt(aheadRaw, 10)

    return {
      hasUpstream: true,
      upstream,
      ahead: Number.isFinite(ahead) ? ahead : null,
      behind: Number.isFinite(behind) ? behind : null,
      remoteUrl
    }
  }

  async #readRemoteUrl(projectPath, remoteName) {
    const result = await this.runner.run('git', ['-C', projectPath, 'remote', 'get-url', remoteName])
    if (result.failed) {
      return null
    }

    return redactUrlCredentials(this.#firstLine(result.stdout))
  }

  // Nested folders count too. One that is not downloaded at all counts as one: what is in it is not known.
  async #readMissingContentStatus(projectPath, depth = 0) {
    const result = await this.runner.run('git', ['-C', projectPath, 'annex', 'find', '--not', '--in', 'here'])

    if (result.failed) {
      return { annexSupported: false, missingContentCount: null }
    }

    const missingPaths = (result.stdout ?? '')
      .split(/\r?\n/)
      .map((line) => line.trim())
      .filter(Boolean)

    let missing = missingPaths.length
    if (depth <= MAX_SUBDATASET_DEPTH && await fileExists(join(projectPath, '.gitmodules'))) {
      const counts = await mapAtOnce(await this.#readSubdatasetPathsFromGitModules(projectPath), async (name) => {
        const folder = join(projectPath, name)
        // A symbolic link could point at another repository.
        const here = await lstat(folder).catch(() => null)
        if (!here?.isDirectory()) return 0
        if (!(await fileExists(join(folder, '.git')))) {
          // Only a folder the project really holds: .gitmodules alone may name one that was never saved.
          const entry = await this.runner.run('git', ['-C', projectPath, '--literal-pathspecs', 'ls-files', '-s', '--', name])
          return (entry.stdout ?? '').startsWith('160000 ') ? 1 : 0
        }
        return (await this.#readMissingContentStatus(folder, depth + 1)).missingContentCount ?? 0
      })
      missing += counts.reduce((sum, count) => sum + count, 0)
    }
    return { annexSupported: true, missingContentCount: missing }
  }

  async #hasRegisteredSubdatasets(projectPath) {
    const gitModulesPath = join(projectPath, '.gitmodules')
    if (!(await fileExists(gitModulesPath))) {
      return false
    }

    const content = await readFile(gitModulesPath, 'utf8')
    return /\[submodule\s+".+"\]/.test(content)
  }

  async #readSubdatasetPathsFromGitModules(projectPath) {
    const gitModulesPath = join(projectPath, '.gitmodules')
    if (!(await fileExists(gitModulesPath))) {
      return []
    }

    const content = await readFile(gitModulesPath, 'utf8')
    const subdatasetPaths = []
    for (const line of content.split(/\r?\n/)) {
      const match = line.match(/^\s*path\s*=\s*(.+)\s*$/)
      if (match && match[1]) {
        subdatasetPaths.push(match[1].trim())
      }
    }

    // Every git call in a nested folder starts from this list, so it may only name folders the trust check looks at.
    const safe = [...new Set(subdatasetPaths)].filter(isSafeRelativeSubdatasetPath)
    const seen = await Promise.all(safe.map((path) => isSeenByTrustCheck(projectPath, path)))
    return safe.filter((_path, index) => seen[index])
  }

  #extractCommandWarnings(commandName, runResult) {
    const stderr = runResult.stderr ?? ''
    if (!stderr.trim()) {
      return []
    }

    const warnings = []

    if (/remote origin not usable by git-annex/i.test(stderr)) {
      warnings.push({
        code: 'ORIGIN_NOT_ANNEX_REMOTE',
        severity: 'info',
        message:
          'The origin remote is usable for Git metadata but does not provide git-annex content endpoints.'
      })
    }

    if (/\/config\s+download failed:\s*Not Found/i.test(stderr)) {
      warnings.push({
        code: 'REMOTE_CONFIG_NOT_FOUND',
        severity: 'info',
        message:
          'A remote git-annex config endpoint was not found. Dataset metadata clone can still succeed.'
      })
    }

    const siblingMatch = stderr.match(/access to \d+ dataset sibling\s+([^\s]+)\s+not auto-enabled/i)
    if (siblingMatch) {
      const siblingName = siblingMatch[1]
      warnings.push({
        code: 'SIBLING_NOT_AUTO_ENABLED',
        severity: 'info',
        siblingName,
        message: `Sibling ${siblingName} was discovered but not auto-enabled. Enable it if you need data from that source.`,
        actionHint: `datalad siblings -d "<dataset-path>" enable -s ${siblingName}`
      })
    }

    if (warnings.length === 0 && commandName === 'cloneInstall' && !runResult.failed) {
      const meaningfulLines = stderr.split(/\r?\n/).filter((l) => l.trim() && !/^\[INFO\]/i.test(l.trim()))
      if (meaningfulLines.length > 0) {
        warnings.push({
          code: 'CLONE_STDERR_OUTPUT',
          severity: 'info',
          message: 'Clone completed with additional command output in stderr. Review details if needed.'
        })
      }
    }

    return warnings
  }

  // Which dataset a save records into, and which paths it names. Decided before the command is built because it
  // needs two read-only git calls.
  //  - datasetRoot: the repository top level (`-d .` alone fails when the opened folder is a subfolder).
  //  - "save everything" (no paths): naming the changed top-level entries keeps `save -r` from inspecting every
  //    nested dataset (~0.12 s each, measured: 12 s for 100 empty ones). Anything that could make that list wrong
  //    (staged or renamed entries, conflicts, a very long list for Windows' command-line limit, an unreadable status)
  //    falls back to a plain recursive save; a clean project skips the recursion altogether.
  async #resolveSaveScope(request) {
    const top = await this.runner.run('git', ['-C', request.projectPath, 'rev-parse', '--show-toplevel', '--show-prefix'])
    const [toplevel = '', prefix = ''] = top.failed ? [] : (top.stdout ?? '').split(/\r?\n/)
    const datasetRoot = toplevel.trim() || '.'
    const given = request.paths ?? []
    // From a subfolder `git status` reports root-relative paths but `save` reads them relative to the folder, so the
    // status shortcut is only used at the top level (the prefix is empty there).
    if (given.length > 0 || prefix.trim() !== '') {
      return { datasetRoot, paths: given, recursive: true }
    }
    try {
      const status = await this.#readGitStatus(request.projectPath)
      if (status.clean) {
        return { datasetRoot, paths: [], recursive: false }
      }
      const risky = status.files.length > SAVE_PATHS_LIMIT || status.files.some((file) => file.staged || file.conflicted || file.status === 'renamed')
      return { datasetRoot, paths: risky ? [] : status.files.map((file) => file.path), recursive: true }
    } catch {
      return { datasetRoot, paths: [], recursive: true }
    }
  }

  #buildCommand(commandName, request, saveScope = null) {
    switch (commandName) {
      case 'cloneInstall': {
        // `datalad clone` has no -r/--recursive flag; recursive subdataset
        // install requires the `install` command, which in turn requires
        // -s to take an explicit destination path (otherwise a bare
        // positional after the source is treated as a get target within
        // an already-resolved dataset, not as the clone destination).
        return {
          command: 'datalad',
          args: ['install', '-r', '-s', request.source, '--', request.targetPath],
          options: {}
        }
      }
      case 'createProject': {
        // `procedure`/`force` are optional (BIDS mode); omitted, they add no args.
        const args = ['create']
        if (request.procedure) {
          args.push('-c', request.procedure)
        }
        if (request.force) {
          args.push('--force')
        }
        args.push('--', request.targetPath)
        // datalad create has no option for the first branch's name; the tutorials and docs say "main", while a
        // machine's git default may still be "master" (Git for Windows). The runner appends its own settings after these.
        const env = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'init.defaultBranch', GIT_CONFIG_VALUE_0: 'main' }
        return { command: 'datalad', args, options: { env } }
      }
      case 'createSubdataset': {
        const parentPath = request.projectPath
        const relativePath = request.relativePath
        if (!isSafeRelativeSubdatasetPath(relativePath)) {
          throw new Error(`Invalid subdataset path: ${relativePath}`)
        }
        const args = ['create', '-d', parentPath]
        if (request.procedure) {
          args.push('-c', request.procedure)
        }
        if (request.force) {
          args.push('--force')
        }
        args.push('--', relativePath)
        return { command: 'datalad', args, options: { cwd: parentPath } }
      }
      case 'get': {
        const projectPath = request.projectPath
        const paths = request.paths ?? []
        return {
          command: 'datalad',
          // No paths = everything in this dataset. A bare `datalad get` is rejected by DataLad ("Neither dataset nor
          // target path(s) provided"), so name the dataset. -r: participant folders and other nested ones too.
          args: paths.length > 0 ? ['-C', projectPath, 'get', '--', ...paths] : ['-C', projectPath, 'get', '-d', '.', '-r', '.'],
          options: { cwd: projectPath }
        }
      }
      case 'save': {
        const projectPath = request.projectPath
        const message = request.message
        const { datasetRoot, paths, recursive } = saveScope ?? { datasetRoot: '.', paths: request.paths ?? [], recursive: true }
        // `--message=<value>` binds the whole value as one token, so a message that happens to look
        // like a flag (e.g. "--amend") can't be misparsed the way `-m <value>` can.
        // -r saves nested datasets too. -d names the project's dataset to record into: without it a path inside a
        // nested dataset is saved there only and the root keeps showing " M sub" (measured with real DataLad;
        // with both flags root and nested end up clean for every selection).
        return {
          command: 'datalad',
          args: [
            '-C', projectPath, 'save', '-d', datasetRoot, ...(recursive ? ['-r'] : []), `--message=${message}`,
            ...(paths.length > 0 ? ['--', ...paths] : [])
          ],
          options: { cwd: projectPath }
        }
      }
      case 'run': {
        const { projectPath, message, command } = request
        return {
          command: 'datalad',
          args: [
            '-C', projectPath, 'run', `--message=${message}`,
            ...(request.inputs ?? []).map((value) => `--input=${value}`),
            ...(request.outputs ?? []).map((value) => `--output=${value}`),
            // Plain last argument: after "--" datalad would take the string as one program name, not a shell line.
            // schema.js refuses a command starting with "-", which datalad would parse as an option. Braces are
            // datalad placeholders ({inputs}, ...) and a run with a stray one is refused: double them, so that what
            // the person typed (awk '{print $1}', ${VAR}) is what runs.
            command.replaceAll('{', '{{').replaceAll('}', '}}')
          ],
          options: { cwd: projectPath, retryOnLock: false }
        }
      }
      case 'push': {
        const projectPath = request.projectPath
        // -r: nested subject datasets keep their own commits; without it the project is sent but the subjects stay local.
        const args = ['-C', projectPath, 'push', '-r']
        if (request.remoteName) {
          assertSafeRemoteName(request.remoteName)
          args.push('--to', request.remoteName)
        }
        return { command: 'datalad', args, options: { cwd: projectPath } }
      }
      case 'addRemote': {
        const { projectPath, remoteName, url } = request
        assertSafeRemoteName(remoteName)
        return {
          command: 'datalad',
          args: ['siblings', 'add', '-d', projectPath, '-s', remoteName, '--url', url],
          options: { cwd: projectPath }
        }
      }
      case 'fetchRemote': {
        const { projectPath, remoteName } = request
        assertSafeRemoteName(remoteName)
        return {
          command: 'git',
          args: ['-C', projectPath, ...SAFE_FETCH_SETTINGS.flatMap((setting) => ['-c', setting]),
            'fetch', '--quiet', '--no-tags', '--no-recurse-submodules', '--refmap=', '--', remoteName, `+refs/heads/*:refs/remotes/${remoteName}/*`],
          options: { cwd: projectPath, env: CHECK_ENV, timeoutMs: FETCH_TIMEOUT_MS }
        }
      }
      case 'disconnectRemote': {
        const projectPath = request.projectPath
        const remoteName = request.remoteName
        assertSafeRemoteName(remoteName)
        return {
          command: 'datalad',
          args: ['siblings', 'remove', '-d', projectPath, '-s', remoteName],
          options: { cwd: projectPath }
        }
      }
      case 'createBranch': {
        const projectPath = request.projectPath
        const branchName = request.branchName
        return {
          command: 'git',
          args: ['-C', projectPath, 'checkout', '-b', branchName],
          options: { cwd: projectPath }
        }
      }
      case 'switchBranch': {
        const projectPath = request.projectPath
        const branchName = request.branchName
        return {
          command: 'git',
          args: ['-C', projectPath, 'checkout', branchName, '--'],
          options: { cwd: projectPath }
        }
      }
      case 'createBranchAt': {
        const projectPath = request.projectPath
        const branchName = request.branchName
        const startPoint = request.startPoint
        if (!COMMIT_HASH_PATTERN.test(startPoint)) {
          throw new Error(`Invalid start point format: ${startPoint}`)
        }
        return {
          command: 'git',
          args: ['-C', projectPath, 'checkout', '-b', branchName, startPoint],
          options: { cwd: projectPath }
        }
      }
      case 'merge': {
        return {
          command: 'git',
          args: ['-C', request.projectPath, 'merge', '--no-edit', '--', request.branchName],
          options: { cwd: request.projectPath }
        }
      }
      case 'finishMerge': {
        return {
          command: 'git',
          args: ['-C', request.projectPath, 'commit', '--no-edit'],
          options: { cwd: request.projectPath }
        }
      }
      case 'abortMerge': {
        return {
          command: 'git',
          args: ['-C', request.projectPath, 'merge', '--abort'],
          options: { cwd: request.projectPath }
        }
      }
      case 'restoreFileFromCommit': {
        const projectPath = request.projectPath
        const commitHash = request.commitHash
        if (!COMMIT_HASH_PATTERN.test(commitHash)) {
          throw new Error(`Invalid commit hash format: ${commitHash}`)
        }
        return {
          command: 'git',
          args: ['-C', projectPath, 'restore', `--source=${commitHash}`, '--worktree', '--', ...request.paths],
          options: { cwd: projectPath }
        }
      }
      case 'discardChanges': {
        const projectPath = request.projectPath
        // --staged --worktree returns the file fully to the last save point even if
        // something already staged it (datalad save stages as part of saving).
        return {
          command: 'git',
          args: ['-C', projectPath, 'restore', '--source=HEAD', '--staged', '--worktree', '--', ...request.paths],
          options: { cwd: projectPath }
        }
      }
      case 'unlock': {
        const projectPath = request.projectPath
        return {
          command: 'datalad',
          args: ['-C', projectPath, 'unlock', '--', ...request.paths],
          options: { cwd: projectPath }
        }
      }
      case 'createTag': {
        const { projectPath, tagName, message, commitHash } = request
        if (!isSafeName(tagName)) {
          throw new Error(`Invalid version name: ${tagName}. Use letters, digits, dot, dash or underscore.`)
        }
        if (!COMMIT_HASH_PATTERN.test(commitHash)) {
          throw new Error(`Invalid commit hash format: ${commitHash}`)
        }
        return {
          command: 'git',
          args: ['-C', projectPath, 'tag', '-a', `--message=${message}`, tagName, commitHash],
          options: { cwd: projectPath }
        }
      }
      case 'pushTags': {
        // A path or URL here would push to a repository the trust re-check never looked at.
        assertSafeRemoteName(request.remoteName)
        // Only the named versions, never --tags: that would also republish tags that came from a collaborator.
        for (const tagName of request.tagNames) {
          if (!isSafeName(tagName)) {
            throw new Error(`Invalid version name: ${tagName}. Use letters, digits, dot, dash or underscore.`)
          }
        }
        return {
          command: 'git',
          args: ['-C', request.projectPath, 'push', request.remoteName, ...request.tagNames.map((t) => `refs/tags/${t}`)],
          options: { cwd: request.projectPath }
        }
      }
      case 'verify': {
        // One dataset; #verify goes through the nested ones.
        return {
          command: 'git',
          args: ['-C', request.projectPath, 'annex', 'fsck', '--json', '--in=here'],
          options: { cwd: request.projectPath }
        }
      }
      case 'drop': {
        // datalad refuses to drop the last verified copy by itself. Reckless exists only as the separate dropReckless command.
        const projectPath = request.projectPath
        const paths = request.paths ?? []
        return {
          command: 'datalad',
          args: paths.length > 0 ? ['-C', projectPath, 'drop', '--what', 'filecontent', '--', ...paths] : ['-C', projectPath, 'drop', '--what', 'filecontent'],
          options: { cwd: projectPath }
        }
      }
      case 'dropReckless': {
        // Skips datalad's check that another copy exists. Only reachable after the typed word and the native confirmation.
        return {
          command: 'datalad',
          args: ['-C', request.projectPath, 'drop', '--what', 'filecontent', '--reckless', 'kill', '--', ...request.paths],
          options: { cwd: request.projectPath }
        }
      }
      default:
        throw new Error(`Unsupported command: ${commandName}`)
    }
  }
}

// lstat, not access/stat — existence must not depend on a symlink resolving.
// A git-annex file that's been cloned but not yet `get`'d is a symlink whose
// target doesn't exist locally; it still very much exists as a tracked path
// (e.g. for isBids's dataset_description.json check), so following the link
// would incorrectly report it as missing.
// A .gitignore that is a symlink (e.g. committed as -> .git/config) would be
// followed on write, so anything but a plain file is refused.
async function gitignoreExists(path) {
  try {
    const info = await lstat(path)
    if (!info.isFile()) {
      throw new Error(`${path} is not a regular file`)
    }
    return true
  } catch (error) {
    if (error.code === 'ENOENT') {
      return false
    }
    throw error
  }
}

// Origins the app may repoint: relative ones (./sub-134001) and ssh:// ones on the project's own server in the
// project's own folder (a renamed subject). Everything else was set on purpose and is kept.
function isDriftedOrigin(url, project) {
  const parsed = parseSshAddress(url)
  if (parsed) {
    const parent = (path) => path.slice(0, path.lastIndexOf('/')) || '/'
    return parsed.host.toLowerCase() === project.host.toLowerCase() && parent(parsed.path) === project.path
  }
  return !/[:]/.test(url) && !/^[/\\]/.test(url)
}

// An address that may be written into a second repository: no option look-alike, no helper program ("x::..."), no
// "~" (git reads it as the home folder, a relative folder otherwise), no control character such as a second line, and
// no password or token (it would be stored a second time).
export function isCopyableRemoteUrl(url) {
  return !/^[-~]|[\u0000-\u001f\u007f]/.test(url) && !/^[\w+.-]+::/.test(url) && !/^https?:\/\/[^/]*@/i.test(url) && !/^[\w+.-]+:\/\/[^/@]*:[^/@]*@/.test(url)
}

async function fileExists(path) {
  try {
    await lstat(path)
    return true
  } catch {
    return false
  }
}

function prefixFsckFiles(stdout, prefix) {
  return (stdout ?? '').split(/\r?\n/).map((line) => {
    try {
      const entry = JSON.parse(line)
      return entry?.file ? JSON.stringify({ ...entry, file: prefix + entry.file }) : line
    } catch {
      return line
    }
  }).join('\n')
}

// The trust check (folder-trust.js) does not look inside .git and does not follow links. ".git.", "git~1" and
// ".git::$INDEX_ALLOCATION" are .git on Windows; older Mac disks ignore invisible characters in a name.
async function isSeenByTrustCheck(root, relativePath) {
  let folder = root
  for (const segment of relativePath.split(/[\\/]+/)) {
    const name = segment.replace(/\p{Cf}/gu, '').replace(/:.*$/, '').replace(/[. ]+$/, '').toLowerCase()
    if (name === '.git' || /^git~\d+$/.test(name)) return false
    folder = join(folder, segment)
    const info = await lstat(folder).catch(() => null)
    if (info?.isSymbolicLink()) return false
  }
  return true
}

// .gitmodules `path =` values come from repository content, which may belong to a cloned/untrusted
// dataset. Every consumer joins this value onto a filesystem path, so a `../` or absolute path here
// would let a malicious dataset make the app read or write outside the project directory.
export function isSafeRelativeSubdatasetPath(relativePath) {
  if (typeof relativePath !== 'string' || relativePath.length === 0) {
    return false
  }

  if (relativePath.startsWith('/') || relativePath.startsWith('\\') || /^[a-zA-Z]:/.test(relativePath)) {
    return false
  }

  const segments = relativePath.split(/[\\/]+/)
  return segments.every((segment) => segment !== '' && segment !== '.' && segment !== '..')
}