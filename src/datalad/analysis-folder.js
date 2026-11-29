// Each analysis opens in a folder of its own next to the raw data folder. It is made from that folder (unsent saves
// included) and then pointed at the server; nothing is sent and no data is fetched. Existing folders are never reused,
// changed or deleted, and the raw data folder is only read.
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises'
import { basename, dirname, isAbsolute, join, resolve, sep } from 'node:path'
import { localPath } from '../gui/folder-trust.js'
import { isCopyableRemoteUrl, isSafeRelativeSubdatasetPath } from './adapter.js'
import {
  LABEL_FILE, analysisInfo, analysisRefusal, bringsAnalysisWork, findRawBranch, isAdjustedCommitOn, isAnalysisBranchName,
  isEmptyFolder, leftFromRaw, listed, parseLabel, readjust
} from './analysis.js'
import { IGNORED_FILE_NAMES } from '../gui/watch-ignore.js'
import { ADJUSTED_BRANCH_PATTERN } from './branch-pattern.js'
import { redactUrlCredentials } from './redact.js'

const MAX_NESTED_DEPTH = 8
const WINDOWS_DEVICE = /^(con|prn|aux|nul|com[0-9¹²³]|lpt[0-9¹²³]|conin\$|conout\$)(?=\.|$)/i
// For an address a dataset names itself: no other transport, so no helper program and no folder of this computer.
const NETWORK_ONLY = { GIT_ALLOW_PROTOCOL: 'https:http:ssh:git' }

export function analysisFolderName(projectPath, branch) {
  return `${basename(projectPath)}-${branch.replace(/^analysis\//, '')}`
    .replace(/[. ]+$/, '')
    .replace(/[^\p{L}\p{M}\p{N}._-]/gu, '-')
    .replace(WINDOWS_DEVICE, '$&_')
}

const unfinished = (path) => `An unfinished folder is in the way: ${path}. Delete or rename it, then choose Open again.`
const NOT_CONNECTED = 'The raw data is not connected to its server. Send it once from the raw data folder, then try again.'
const somethingElse = (path) => `There is already something else at ${path}. Rename or move it, then try again.`

const lookIn = (runner, repo) => (...args) => runner.run('git', ['-C', repo, ...args])
// The text of a git answer, or null if there is none.
const answer = async (git, ...args) => {
  const result = await git(...args)
  return result.failed ? null : result.stdout.replace(/\r?\n$/, '')
}
const currentBranch = async (git) => {
  const head = await answer(git, 'symbolic-ref', '-q', 'HEAD')
  const name = head?.replace(/^refs\/heads\//, '')
  return name ? ADJUSTED_BRANCH_PATTERN.exec(name)?.[1] ?? name : null
}
const real = (path) => realpath(path).catch(() => null)
const sameFolder = async (a, b) => {
  const one = a && await real(a)
  return Boolean(one) && one === await real(b)
}

// What is at `path`: nothing, this analysis of this project, an unfinished try, or something else.
async function folderAt(runner, projectPath, branch, path) {
  let info
  try {
    info = await lstat(path)
  } catch (error) {
    return error.code === 'ENOENT' ? 'new' : 'other'
  }
  if (!info.isDirectory()) {
    return 'other'
  }
  if (!(await lstat(join(path, '.git')).catch(() => null))?.isDirectory()) {
    return (await readdir(path).catch(() => null))?.length === 0 ? 'unfinished' : 'other'
  }
  const git = lookIn(runner, path)
  const note = (key) => answer(git, 'config', '--local', '--get', `worldline.${key}`)
  if (!(await sameFolder(await note('rawfolder'), projectPath))) {
    return 'other'
  }
  if ((await note('ready')) !== 'true') {
    return 'unfinished'
  }
  return (await currentBranch(git)) === branch ? 'ready' : 'other'
}

const folderPath = (projectPath, branch) => join(dirname(resolve(projectPath)), analysisFolderName(resolve(projectPath), branch))

export async function planAnalysisFolder(runner, projectPath, branch) {
  const path = folderPath(projectPath, branch)
  const found = await folderAt(runner, projectPath, branch, path)
  return { path, state: found === 'new' || found === 'ready' ? found : 'occupied' }
}

// The raw data folder an analysis folder was made from: {ok, path} or {ok: false, reason}. The note is only a setting
// of the analysis folder, so it counts only if this folder is the one that raw folder has for the analysis open here.
// trust(raw) is awaited before any git runs in the raw folder: git there reads that folder's own settings.
export async function findRawFolder(runner, folder, trust) {
  const dir = resolve(folder)
  const git = lookIn(runner, dir)
  const note = (key) => answer(git, 'config', '--local', '--get', `worldline.${key}`)
  const refused = { ok: false, reason: 'The raw data folder of this analysis could not be found. Open it from Latest Projects or Open Project.' }
  const raw = await note('rawfolder')
  const branch = await currentBranch(git)
  if (!raw || !isAbsolute(raw) || !branch || (await note('ready')) !== 'true' || !(await sameFolder(dir, folderPath(raw, branch)))) {
    return refused
  }
  if (!(await lstat(join(raw, '.git')).catch(() => null))) {
    return refused // nothing to ask about
  }
  await trust(resolve(raw))
  // The main folder of a project that is no analysis folder itself; anything that cannot be told is refused.
  const there = lookIn(runner, raw)
  const isMain = (await answer(there, 'rev-parse', '--show-prefix')) === ''
  return isMain && (await there('config', '--local', '--get', 'worldline.rawfolder')).exitCode === 1
    ? { ok: true, path: resolve(raw) }
    : refused
}

// The server of the repository `repo`: its name, or null if it has none. Never a guess in favour of the folder itself:
// throws if there are servers and none can be told to be the one. commit: a nested folder's recorded version.
async function serverName(git, branch, commit) {
  // "download-only-…" is what nesting adds to a subject to fetch from; nothing is ever sent there.
  const names = [...((await answer(git, 'config', '--get-regexp', '^remote\\..*\\.url$')) ?? '').matchAll(/^remote\.(.+)\.url /gm)]
    .map((match) => match[1]).filter((name) => !name.startsWith('download-only-'))
  const configured = branch && await answer(git, 'config', '--get', `branch.${branch}.remote`)
  if (names.includes(configured)) {
    return configured
  }
  const origin = names.includes('origin') ? 'origin' : null
  const withDefault = []
  for (const name of names) {
    if ((await answer(git, 'symbolic-ref', '-q', `refs/remotes/${name}/HEAD`)) !== null) {
      withDefault.push(name)
    }
  }
  // A folder on no branch: its origin, as a download leaves it.
  let found = (!branch && origin) || (withDefault.length === 1 ? withDefault[0] : origin)
  if (!found && commit) {
    const holding = ((await answer(git, 'for-each-ref', '--contains', commit, '--format=%(refname)', 'refs/remotes')) ?? '').split(/\r?\n/)
    const holders = names.filter((name) => holding.some((ref) => ref.startsWith(`refs/remotes/${name}/`)))
    found = holders.length === 1 ? holders[0] : null
  }
  if (!found && (names.length > 0 || (configured && configured !== '.'))) {
    throw new Error(NOT_CONNECTED)
  }
  return found
}

// Where the repository `repo` sends to: {remote, url, pushurl}, null for nowhere. Throws if that cannot be told, or if
// the address must not be written into a second folder.
async function addressOf(runner, repo, branch, commit) {
  const git = lookIn(runner, repo)
  const remote = await serverName(git, branch, commit)
  if (!remote) {
    return null
  }
  const url = remote.startsWith('-') ? null : await answer(git, 'remote', 'get-url', remote)
  if (!url) {
    throw new Error(NOT_CONNECTED)
  }
  const pushurl = await answer(git, 'config', '--get', `remote.${remote}.pushurl`)
  const root = await realpath(repo)
  const absolute = (address) => {
    if (!isCopyableRemoteUrl(address) || address !== address.trim()) {
      throw new Error('The server address of this project cannot be copied (it holds a password or is not a plain address).')
    }
    // A relative folder is relative to the repository it was set in.
    return /^file:/i.test(address) ? address : localPath(address, root) ?? address
  }
  return { remote, url: absolute(url), pushurl: pushurl && absolute(pushurl) }
}

// One git step of the copy. Stop and any failure end the whole copy.
function steps(runner, runOptions) {
  return async (repo, args, env) => {
    const result = await runner.run('git', ['-C', repo, ...args], { ...runOptions, env })
    if (result.failed) {
      throw new Error(redactUrlCredentials((result.stderr || result.stdout).trim().split(/\r?\n/).at(-1)))
    }
    return result.stdout
  }
}

// A new repository in the empty folder `target` with what `source` holds, never changing `source`. Made step by step,
// not with `git clone`: origin must say what the server has, and a stopped copy must stay behind, marked as ours.
// server: where `source` sends to (null: `source` itself is origin). branches: [name, commit] to make here.
async function copyRepo({ runner, run }, { source, target, server, branches, head, tip, wanted = [], notes = {} }) {
  const from = lookIn(runner, source)
  await run(target, ['init', '-q', `--object-format=${await answer(from, 'rev-parse', '--show-object-format') ?? 'sha1'}`])
  const set = (key, value) => run(target, ['config', key, value])
  await set('core.longpaths', 'true') // Windows
  for (const [key, value] of Object.entries(notes)) {
    await set(`worldline.${key}`, value)
  }
  await run(target, ['remote', 'add', '--', 'origin', server?.url ?? source])
  if (server?.pushurl) {
    await set('remote.origin.pushurl', server.pushurl)
  }
  const own = (await answer(from, 'for-each-ref', '--format=%(refname)', 'refs/heads'))?.split(/\r?\n/).filter(Boolean) ?? []
  const annex = own.includes('refs/heads/git-annex')
  const mapped = server
    ? [`+refs/remotes/${server.remote}/*:refs/remotes/origin/*`, `^refs/remotes/${server.remote}/HEAD`,
        `^refs/remotes/${server.remote}/git-annex`, ...(annex ? ['+refs/heads/git-annex:refs/remotes/origin/git-annex'] : [])]
    : ['+refs/heads/*:refs/remotes/origin/*', '^refs/heads/adjusted/*']
  // The refs without a target only bring their commits along.
  await run(target, ['fetch', '-q', '--no-tags', '--', source, '+refs/tags/*:refs/tags/*', ...mapped,
    ...own.filter((ref) => ref !== 'refs/heads/git-annex' && !ref.startsWith('refs/heads/adjusted/')), ...wanted])
  for (const [name, commit] of branches) {
    await run(target, ['update-ref', `refs/heads/${name}`, commit])
    await set(`branch.${name}.remote`, 'origin')
    await set(`branch.${name}.merge`, `refs/heads/${name}`)
  }
  await run(target, head ? ['symbolic-ref', 'HEAD', `refs/heads/${head}`] : ['update-ref', '--no-deref', 'HEAD', tip])
  await run(target, ['reset', '-q', '--hard'])
  if (annex) {
    // No special remote is switched on by itself: what the dataset says about them is not trusted here.
    await run(target, ['annex', 'init', '-q', '--no-autoenable'])
  }
  return server?.url ?? source
}

// Inside `top`, every part of `path` a real folder, none a link.
async function realFolder(top, path) {
  let dir = top
  for (const part of path.split(sep === '/' ? '/' : /[\\/]+/)) {
    dir = join(dir, part)
    if (!(await lstat(dir).catch(() => null))?.isDirectory()) {
      return false
    }
  }
  return true
}

const gitlinks = (listing) => [...listing.matchAll(/(?<=^|\0)160000 (?:commit )?([0-9a-f]+)(?: \d)?\t([^\0]+)/g)]
  .map(([, recorded, path]) => ({ recorded, path }))

// git also tries "<path>.git" when <path> is no repository itself, and that could be a link to anywhere.
async function isRepository(dir) {
  const at = (name) => lstat(join(dir, name)).catch(() => null)
  return Boolean((await at('.git'))?.isDirectory() || ((await at('HEAD'))?.isFile() && (await at('objects'))?.isDirectory()))
}

// Where a nested folder that the raw data folder cannot give comes from: {url, env}, or null. What .gitmodules says is
// the dataset's own text: only a folder below the parent's address, or a plain server address.
async function addressInside(parentUrl, path, declared) {
  const below = declared === undefined ? path : declared.startsWith('./') ? declared.slice(2) : null
  if (below !== null) {
    // In a server that is a folder, a link below it could lead anywhere on this computer.
    const folder = localPath(parentUrl, '.')
    if (!isSafeRelativeSubdatasetPath(below) || (folder !== null && !((await realFolder(folder, below)) && (await isRepository(join(folder, below)))))) {
      return null
    }
    return { url: `${parentUrl.replace(/[\\/]+$/, '')}/${below}` }
  }
  const network = isCopyableRemoteUrl(declared) && localPath(declared, '.') === null &&
    /^((https?|ssh|git):\/\/|[\w.@-]{2,}:(?!:))/.test(declared)
  return network ? { url: declared, env: NETWORK_ONLY } : null
}

// A nested folder from an address. false: it could not be had at the recorded version.
async function cloneNested({ runner, runOptions, run }, { url, env }, target, recorded) {
  const cloned = await runner.run('git', ['clone', '-q', '--no-hardlinks', '-c', 'core.longpaths=true', '--', url, target],
    { ...runOptions, env })
  if (cloned.failed) {
    if (cloned.cancelled) {
      throw new Error('Stopped.')
    }
    return false
  }
  const git = lookIn(runner, target)
  const branch = await currentBranch(git)
  const moved = await runner.run('git', ['-C', target, 'checkout', '-q', ...(branch ? ['-B', branch] : ['--detach']), recorded], runOptions)
  if ((await answer(git, 'rev-parse', '--verify', '-q', 'refs/remotes/origin/git-annex')) !== null) {
    await run(target, ['annex', 'init', '-q', '--no-autoenable'])
  }
  return !moved.failed
}

// Installs the nested folders of `target`: from `source` (the same folder in the raw data) where it has the recorded
// version, else from the address. rawPaths: those of the raw data; one of them that was never installed stays so.
// only: just these paths.
async function installNested(copy, { target, source, url, rawPaths, only, prefix = '', depth = 0 }) {
  const { runner, run, missed } = copy
  const links = gitlinks(await run(target, ['ls-files', '-s', '-z']))
  if (links.length === 0) {
    return
  }
  const git = lookIn(runner, target)
  const settings = async (key) => new Map(
    ((await answer(git, 'config', '--blob', 'HEAD:.gitmodules', '-z', '--get-regexp', `^submodule\\..*\\.${key}$`)) ?? '')
      .split('\0').filter(Boolean).map((entry) => {
        const at = entry.indexOf('\n')
        return [entry.slice('submodule.'.length, at - key.length - 1), entry.slice(at + 1)]
      }))
  const nameOf = new Map([...(await settings('path'))].map(([name, path]) => [path, name]))
  const urls = await settings('url')

  for (const { path, recorded } of links.filter((link) => !only || only.has(link.path))) {
    const label = `${prefix}${path}`
    const dir = join(target, path)
    if (depth >= MAX_NESTED_DEPTH || !isSafeRelativeSubdatasetPath(path) || !(await realFolder(target, path))) {
      missed.push(label)
      continue
    }
    const there = source && await realFolder(source, path) && await lstat(join(source, path, '.git')).catch(() => null)
      ? join(source, path)
      : null
    const from = there && (await answer(lookIn(runner, there), 'cat-file', '-t', recorded)) === 'commit' ? there : null
    const name = nameOf.get(path) ?? path
    let origin
    if (from) {
      const branch = await currentBranch(lookIn(runner, from))
      let server
      try {
        server = await addressOf(runner, from, branch, recorded)
      } catch {
        missed.push(label) // never quietly pointed at the folder here instead of its server
        continue
      }
      origin = await copyRepo(copy, { source: from, target: dir, server, branches: branch ? [[branch, recorded]] : [], head: branch, tip: recorded, wanted: [recorded] })
    } else if (!there && rawPaths?.has(path)) {
      continue
    } else {
      const address = await addressInside(url, path, urls.get(name))
      if (!address || !(await cloneNested(copy, address, dir, recorded))) {
        missed.push(label)
        continue
      }
      origin = address.url
    }
    await run(target, ['config', `submodule.${name}.url`, origin])
    await run(target, ['config', `submodule.${name}.active`, 'true'])
    // Below a folder of the raw data everything is raw data too.
    await installNested(copy, { target: dir, source: from, url: origin, rawPaths: from ? { has: () => true } : undefined, prefix: `${label}/`, depth: depth + 1 })
  }
}

// What to take from the raw data folder, or the reason not to. Only reads.
async function whatToCopy(runner, project, branch) {
  const git = lookIn(runner, project)
  const raw = await findRawBranch(runner, project)
  const refs = ((await answer(git, 'for-each-ref', '--format=%(refname) %(objectname)', 'refs/heads', 'refs/remotes')) ?? '')
    .split(/\r?\n/).map((line) => line.split(' '))
  const server = raw && await addressOf(runner, project, raw)
  // The branch here, and its copies from servers, the raw data's server first.
  const find = (name) => {
    const local = refs.find(([ref]) => ref === `refs/heads/${name}`)
    const away = refs.filter(([ref]) => /^refs\/remotes\/[^/]+\//.test(ref) && ref.replace(/^refs\/remotes\/[^/]+\//, '') === name)
    const rank = ([ref]) => [server?.remote, 'origin'].findIndex((remote) => ref.startsWith(`refs/remotes/${remote}/`)) >>> 0
    return { local, remote: away.sort((a, b) => rank(a) - rank(b))[0] }
  }
  const analysis = find(branch)
  let [ref, tip] = analysis.local ?? analysis.remote ?? []
  // Only behind the server: the server's version, which may be the only one marked.
  if (analysis.local && analysis.remote && !(await git('merge-base', '--is-ancestor', tip, analysis.remote[1])).failed) {
    ;[ref, tip] = analysis.remote
  }
  const text = tip && await answer(git, 'cat-file', 'blob', `${tip}:${LABEL_FILE}`)
  if (!raw || !text || parseLabel(text, branch)?.rawBranch !== raw) {
    return { reason: `${branch} is not an analysis of this project.` }
  }
  const rawFound = find(raw)
  const [rawName, rawTip] = rawFound.local ?? rawFound.remote ?? []
  if (!rawName) {
    return { reason: 'The raw data branch of this project cannot be found.' }
  }
  return { raw, rawTip, tip, server, wanted: [ref, rawName], onServer: analysis.remote?.[0] }
}

// Makes the folder for one analysis: {ok, path, created?, reason?}. created: false means it was there already, so it
// is to be checked like any folder; only a folder made now is the app's own work. With ok, `reason` names nested
// folders that could not be downloaded. The raw data folder is only read.
export async function createAnalysisFolder(adapter, projectPath, branch, runOptions = {}) {
  const { runner } = adapter
  const project = resolve(projectPath)
  if (!isAnalysisBranchName(branch)) {
    return { ok: false, path: null, reason: 'This is not a usable branch name.' }
  }
  const path = folderPath(project, branch)
  const refuse = (reason) => ({ ok: false, path, reason })
  const git = lookIn(runner, project)
  if ((await answer(git, 'rev-parse', '--show-prefix')) !== '' || dirname(project) === project) {
    return refuse('Choose the main folder of the project first.')
  }
  if ((await git('config', '--local', '--get', 'worldline.rawfolder')).exitCode !== 1) {
    return refuse('Open analyses from the raw data folder.')
  }
  const found = await folderAt(runner, project, branch, path)
  if (found !== 'new') {
    return found === 'ready' ? { ok: true, path, created: false } : refuse(found === 'unfinished' ? unfinished(path) : somethingElse(path))
  }

  let plan
  try {
    plan = await whatToCopy(runner, project, branch)
  } catch (error) {
    return refuse(error.message)
  }
  if (plan.reason) {
    return refuse(plan.reason)
  }
  if (runOptions.signal?.aborted) {
    return refuse('Stopped.')
  }
  try {
    await mkdir(path) // fails if anything is there by now: nothing is ever reused
  } catch (error) {
    return refuse(error.code === 'EEXIST' ? somethingElse(path) : `The folder ${path} could not be created (${error.code}).`)
  }

  const copy = { runner, runOptions, run: steps(runner, runOptions), missed: [] }
  const { raw, rawTip, tip, server, wanted, onServer } = plan
  try {
    const url = await copyRepo(copy, {
      source: project, target: path, server, wanted, head: branch, tip,
      branches: [[raw, rawTip], [branch, tip]], notes: { rawfolder: project }
    })
    // Without a server's copy of this analysis nothing may claim it was sent.
    if (server && !onServer?.startsWith(`refs/remotes/${server.remote}/`)) {
      await copy.run(path, ['update-ref', '-d', `refs/remotes/origin/${branch}`])
    }
    if ((await answer(lookIn(runner, path), 'rev-parse', '--verify', '-q', `refs/remotes/origin/${raw}`)) !== null) {
      await copy.run(path, ['remote', 'set-head', 'origin', raw])
    }
    await copy.run(path, ['config', 'worldline.rawbranch', raw])
    const rawPaths = new Set(gitlinks(await copy.run(path, ['ls-tree', '-r', '-z', '--full-tree', rawTip])).map((link) => link.path))
    await installNested(copy, { target: path, source: project, url, rawPaths })
    if ((await analysisInfo(runner, path)).kind !== 'analysis') {
      throw new Error('The new folder could not be recognised as an analysis.')
    }
    await copy.run(path, ['config', 'worldline.ready', 'true']) // last: only now is the folder usable
  } catch (error) {
    return refuse(runOptions.signal?.aborted ? unfinished(path) : `${error.message} ${unfinished(path)}`)
  }
  const reason = copy.missed.length > 0 ? `Not downloaded: ${copy.missed.join(', ')}.` : undefined
  return { ok: true, path, created: true, ...(reason ? { reason } : {}) }
}

// Get new raw data: the raw data branch from the analysis folder's origin into the analysis, nested folders included.
// Never the other way, and never data content.

const refused = (message) => ({ ok: false, warnings: [{ message }] })
const STOPPED_EARLY = 'Stopped. Nothing was brought in.'
const STOPPED_LATE = 'Stopped. The new raw data came in, but not every subject folder. Choose Get new raw data again.'
const NO_RECURSE = ['-c', 'submodule.recurse=false']
const lastLine = (result) => redactUrlCredentials((result.stderr || result.stdout).trim().split(/\r?\n/).at(-1))
const holds = async (git, commit, ref) => !(await git('merge-base', '--is-ancestor', commit, ref)).failed

// Unsaved, new and ignored files: {state, path}. null: cannot tell. Nested folders are looked at one by one.
async function unsaved(git) {
  const status = await git('--no-optional-locks', 'status', '--porcelain', '-z', '--no-renames', '--untracked-files=all', '--ignored',
    '--ignore-submodules=all')
  return status.failed
    ? null
    : status.stdout.split('\0').filter(Boolean)
      .map((entry) => ({ state: entry.slice(0, 2), path: entry.slice(3).replace(/\/$/, '') }))
      .filter(({ path }) => !IGNORED_FILE_NAMES.has(basename(path)))
}

// Is one of these the other, or inside it? Any case: Windows keeps "A" and "a" in one file.
const overlap = (a, b) => {
  const [one, other] = [a.toLowerCase(), b.toLowerCase()]
  return one === other || one.startsWith(`${other}/`) || other.startsWith(`${one}/`)
}

// One installed nested folder to the version `recorded`: 'ok', 'left' (own saves or changes) or 'missed'.
async function moveNested({ runner, runOptions }, dir, recorded) {
  const git = lookIn(runner, dir)
  const head = (await answer(git, 'symbolic-ref', '-q', 'HEAD'))?.replace(/^refs\/heads\//, '')
  const adjusted = head && ADJUSTED_BRANCH_PATTERN.exec(head)?.[1]
  const version = await answer(git, 'rev-parse', '--verify', '-q', adjusted ? `refs/heads/${adjusted}` : 'HEAD')
  const own = !version || (adjusted && !(await isAdjustedCommitOn(runner, dir, version)))
  if (!own && version === recorded) {
    return 'ok'
  }
  const changes = own ? null : await unsaved(git)
  if (!changes || changes.some(({ state }) => state !== '!!')) {
    return 'left'
  }
  const fetch = (...what) => runner.run('git', ['-C', dir, 'fetch', '-q', '--no-tags', '--no-recurse-submodules', 'origin', ...what], runOptions)
  await fetch('+refs/heads/*:refs/remotes/origin/*', '^refs/heads/adjusted/*')
  const here = async () => (await answer(git, 'cat-file', '-t', recorded)) === 'commit'
  if (!(await here()) && ((await fetch(recorded)).failed || !(await here()))) {
    return 'missed'
  }
  const brings = await git('diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=none', version, recorded, '--')
  // git writes over ignored files without asking.
  const written = brings.failed ? null : brings.stdout.split('\0').filter(Boolean)
  if (!written || !(await holds(git, version, recorded)) || changes.some(({ path }) => written.some((other) => overlap(path, other)))) {
    return 'left'
  }
  // A plain fast-forward. git-annex does it on its adjusted branch, where git itself cannot.
  const args = adjusted
    ? [...NO_RECURSE, 'annex', 'merge', recorded]
    : head ? [...NO_RECURSE, 'merge', '-q', '--ff-only', recorded] : [...NO_RECURSE, 'checkout', '-q', '--detach', recorded]
  const moved = await git(...args)
  return !moved.failed && (await answer(git, 'rev-parse', adjusted ? `refs/heads/${adjusted}` : 'HEAD')) === recorded ? 'ok' : 'left'
}

// Brings the nested folders of `target` to the recorded versions and installs the new ones. only: just these paths.
// before: the commit of `target` from before the merge, which says what is new (null: all of it; one that was there
// and is not installed stays so).
async function updateNested(copy, { target, source, url, only, before, prefix = '', depth = 0 }) {
  const { runner, runOptions, run, missed, left } = copy
  const git = lookIn(runner, target)
  const earlier = before === null ? '' : before ? await answer(git, 'ls-tree', '-r', '-z', '--full-tree', before) : null
  const old = earlier === null ? null : new Map(gitlinks(earlier).map((link) => [link.path, link.recorded]))
  const links = gitlinks(await run(target, ['ls-files', '-s', '-z']))
  // Inside a subject; the project's own are looked up in all of the raw data's history.
  for (const path of depth > 0 && old ? old.keys() : []) {
    if (!links.some((link) => link.path === path) && !(await isEmptyFolder(join(target, path)))) {
      copy.gone.push(`${prefix}${path}`)
    }
  }
  for (const { path, recorded } of links) {
    if (only && !only.has(path)) {
      continue
    }
    if (runOptions.signal?.aborted) {
      throw new Error('Stopped.')
    }
    const label = `${prefix}${path}`
    const dir = join(target, path)
    if (depth >= MAX_NESTED_DEPTH || !isSafeRelativeSubdatasetPath(path) || !(await realFolder(target, path))) {
      missed.push(label)
      continue
    }
    if (!(await lstat(join(dir, '.git')).catch(() => null))) {
      if (old && !old.has(path)) {
        // Only into an empty folder: nothing of the person's is ever written over.
        if (await isEmptyFolder(dir)) {
          await installNested(copy, { target, source, url, only: new Set([path]), prefix, depth })
        } else {
          missed.push(label)
        }
      }
      continue
    }
    const state = await moveNested(copy, dir, recorded)
    if (state !== 'ok') {
      ;(state === 'left' ? left : missed).push(label)
      continue
    }
    await updateNested(copy, {
      target: dir, source: source && join(source, path), url: (await answer(lookIn(runner, dir), 'remote', 'get-url', 'origin')) ?? '',
      before: old ? old.get(path) ?? null : undefined, prefix: `${label}/`, depth: depth + 1
    })
  }
}

// Saves of the raw data folder that its server does not have: they cannot come from there.
async function unsentWarning(runner, rawFolder, raw, url) {
  if (await sameFolder(url, rawFolder)) {
    return []
  }
  const server = await addressOf(runner, rawFolder, raw).catch(() => null)
  const count = server && Number(await answer(lookIn(runner, rawFolder), 'rev-list', '--count', `refs/heads/${raw}`, '--not', `--remotes=${server.remote}`))
  if (!count) {
    return []
  }
  const [saves, are, they] = count === 1 ? ['save', 'is', 'it is'] : ['saves', 'are', 'they are']
  return [{ message: `${count} ${saves} in your raw data folder ${are} not sent yet, so ${they} not included.` }]
}

// Merges the fetched commit `id` into the analysis branch: null when done, else the result to give back.
async function mergeRawData(adapter, dir, { branch, adjusted, tip, id, raw }, runOptions) {
  const { runner } = adapter
  const git = lookIn(runner, dir)
  if (await bringsAnalysisWork(runner, dir, id)) {
    return refused('The raw data holds analysis work, so nothing was brought in.')
  }
  const refusal = await analysisRefusal(runner, 'update', { projectPath: dir, incoming: [{ ref: id, name: `refs/remotes/origin/${raw}` }] })
  if (refusal) {
    return refused(refusal.message)
  }
  const incoming = await git('diff', '--name-only', '-z', '--no-renames', '--ignore-submodules=none', `${tip}...${id}`, '--')
  const changes = await unsaved(git)
  // Exit 1: the two do not fit together; the names of the files follow the new tree.
  const trial = await git('merge-tree', '--write-tree', '--name-only', '--no-messages', '-z', tip, id)
  if (incoming.failed || !changes || (trial.failed && trial.exitCode !== 1)) {
    return refused('Nothing was brought in: this folder could not be compared with the new raw data.')
  }
  const touched = incoming.stdout.split('\0').filter(Boolean)
  // git writes over ignored files without asking, so those count too. A conflict on an adjusted branch means leaving
  // that branch, which wants everything saved.
  const leaves = adjusted && trial.failed
  const inTheWay = changes.filter(({ state, path }) =>
    (state !== '!!' && (leaves || (state[0] !== ' ' && state !== '??'))) || touched.some((other) => overlap(path, other)))
  if (inTheWay.length > 0) {
    return refused(`Nothing was brought in. Save your work first: ${listed(inTheWay.map(({ path }) => path))}.`)
  }
  if (runOptions.signal?.aborted) {
    return refused(STOPPED_EARLY)
  }

  const set = (key, value) => git('config', '--local', `worldline.${key}`, value)
  if ((await answer(git, 'config', '--local', '--get', 'worldline.rawfrom')) === null) {
    await set('rawfrom', tip)
  }
  // No Stop signal from here on: a merge killed halfway leaves a folder nobody can tidy up in the app.
  const message = `Merge remote-tracking branch 'origin/${raw}'`
  let merged
  if (adjusted && !leaves) {
    merged = await git(...NO_RECURSE, 'annex', 'merge', id) // merges into the branch underneath and into the adjusted one
  } else {
    // On a conflict git-annex would rename files by itself and leave nothing to finish or cancel, and a merge saved on
    // the adjusted branch cannot be carried back. So that merge happens on the analysis branch itself.
    if (leaves) {
      await set('readjust', 'true')
      const left = await git(...NO_RECURSE, 'checkout', '-q', branch)
      if (left.failed) {
        return refused(`Nothing was brought in: ${lastLine(left)}`)
      }
    }
    merged = await git(...NO_RECURSE, 'merge', '--no-edit', '--ff', '-m', message, id)
  }
  // Should a conflict not have been predicted, git-annex resolves it by renaming files: never passed over.
  if (adjusted && !leaves) {
    const added = async (from) => (await answer(git, 'diff', '--name-only', '-z', '--no-renames', '--diff-filter=A', from, `refs/heads/${branch}`) ?? '')
      .split('\0').filter((path) => /\.variant-[0-9a-f]+(\.|$)/.test(path))
    const theirs = new Set(await added(id))
    const renamed = (await added(tip)).filter((path) => theirs.has(path))
    if (renamed.length > 0) {
      return refused(`The new raw data came in, but git-annex renamed files by itself: ${listed(renamed)}. Check them before you save or send.`)
    }
  }
  if ((await answer(git, 'rev-parse', '-q', '--verify', 'MERGE_HEAD')) !== null) {
    const unmerged = await answer(git, 'diff', '--name-only', '-z', '--diff-filter=U') ?? ''
    const files = listed(unmerged.split('\0').filter(Boolean))
    return {
      ok: true,
      conflicts: true,
      warnings: [{ message: `Your results and the new raw data both have: ${files}. Keep the raw data's version, or cancel the merge, rename your files, save and try again.` }]
    }
  }
  const came = await holds(git, id, `refs/heads/${branch}`)
  if (!(await readjust(runner, dir)) || !came || merged.failed) {
    return refused(`${came ? 'The new raw data came in, but the folder could not be updated' : 'Nothing was brought in'}: ${lastLine(merged)}`)
  }
  return null
}

// {ok, warnings, conflicts?}. conflicts: a merge is open, to be finished or cancelled like any other.
export async function getNewRawData(adapter, folder, runOptions = {}) {
  const { runner } = adapter
  const dir = resolve(folder)
  const git = lookIn(runner, dir)
  const note = (key) => answer(git, 'config', '--local', '--get', `worldline.${key}`)
  const rawFolder = (await answer(git, 'rev-parse', '--show-prefix')) === '' ? await note('rawfolder') : null
  if (!rawFolder || (await note('ready')) !== 'true') {
    return refused('Open an analysis folder first.')
  }
  const info = await analysisInfo(runner, dir)
  const branch = info.current
  // The folder made for this analysis, found the way "Open" finds it: no other one.
  if (info.kind !== 'analysis' || !(await sameFolder(dir, folderPath(rawFolder, branch)))) {
    return refused('This folder is not on its analysis any more, so nothing was brought in.')
  }
  for (const open of ['MERGE_HEAD', 'CHERRY_PICK_HEAD', 'REVERT_HEAD']) {
    if ((await answer(git, 'rev-parse', '-q', '--verify', open)) !== null) {
      return refused('A merge is unfinished here. Finish the merge or cancel it first.')
    }
  }
  if (!(await readjust(runner, dir))) {
    return refused('The folder could not be set back to how it was.')
  }

  const raw = info.rawBranch
  if (runOptions.signal?.aborted) {
    return refused(STOPPED_EARLY)
  }
  // The raw data branch and git-annex's records of where files are (a pattern, so that none is no error). Nothing else.
  const fetched = await runner.run('git', ['-C', dir, 'fetch', '-q', '--no-tags', '--no-recurse-submodules', 'origin',
    `+refs/heads/${raw}:refs/remotes/origin/${raw}`, '+refs/heads/git-annex*:refs/remotes/origin/git-annex*'], runOptions)
  if (runOptions.signal?.aborted) {
    return refused(STOPPED_EARLY)
  }
  const id = fetched.failed ? null : await answer(git, 'rev-parse', '--verify', '-q', `refs/remotes/origin/${raw}^{commit}`)
  if (!id) {
    return refused(`The new raw data could not be fetched: ${lastLine(fetched)}`)
  }

  const head = (await answer(git, 'symbolic-ref', '-q', 'HEAD'))?.replace(/^refs\/heads\//, '') ?? ''
  const adjusted = ADJUSTED_BRANCH_PATTERN.test(head)
  if (adjusted && !head.endsWith('(unlocked)')) {
    return refused('This folder is on a kind of branch that cannot take new raw data here.')
  }
  const tipNow = () => answer(git, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`)
  // Saves made by hand on the adjusted branch go to the analysis branch first, or they would not be compared.
  if (adjusted && !(await isAdjustedCommitOn(runner, dir, await tipNow())) &&
    (await git(...NO_RECURSE, 'annex', 'merge', `refs/heads/${branch}`)).failed) {
    return refused('Nothing was brought in: your saves could not be put in order. Save your work, then try again.')
  }
  const tip = await tipNow()
  const url = await answer(git, 'remote', 'get-url', 'origin') ?? ''
  const unsent = await unsentWarning(runner, rawFolder, raw, url)

  if (!(await holds(git, id, tip))) {
    const result = await mergeRawData(adapter, dir, { branch, adjusted, tip, id, raw }, runOptions)
    if (result) {
      return { ...result, warnings: [...result.warnings, ...unsent] }
    }
  }
  if (runOptions.signal?.aborted) {
    return refused(STOPPED_LATE)
  }

  // The copy itself ends before a Stop counts, so that no folder is left half made; a download can be stopped.
  const copy = { runner, runOptions, run: steps(runner, {}), missed: [], left: [], gone: [] }
  try {
    const only = new Set(gitlinks(await copy.run(dir, ['ls-tree', '-r', '-z', '--full-tree', id])).map((link) => link.path))
    await updateNested(copy, { target: dir, source: rawFolder, url, only, before: (await note('rawfrom')) ?? tip })
    copy.gone.push(...await leftFromRaw(runner, dir, raw))
  } catch (error) {
    return refused(runOptions.signal?.aborted ? STOPPED_LATE : `The new raw data came in, but not every subject folder: ${error.message}`)
  }
  const warnings = []
  const { left, missed } = copy
  if (left.length > 0) {
    const have = left.length === 1 ? 'It has its' : 'They have their'
    warnings.push({ message: `Not updated: ${listed(left)}. ${have} own saves or unsaved changes.` })
  }
  if (missed.length > 0) {
    warnings.push({ message: `Not downloaded: ${listed(missed)}.` })
  }
  // Kept until nothing is missing, whatever fails or is cancelled in between: it says which folders are still new.
  if (missed.length === 0 && left.length === 0) {
    await git('config', '--local', '--unset', 'worldline.rawfrom') // fails if there was nothing new
  }
  for (const path of copy.gone) {
    warnings.push({ message: `${path} is no longer in the raw data. It is still in this folder and is not saved or sent.` })
  }
  return { ok: true, warnings: [...warnings, ...unsent] }
}
