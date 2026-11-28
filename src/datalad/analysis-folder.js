// Each analysis opens in a folder of its own next to the raw data folder. It is made from that folder (unsent saves
// included) and then pointed at the server; nothing is sent and no data is fetched. Existing folders are never reused,
// changed or deleted, and the raw data folder is only read.
import { lstat, mkdir, readdir, realpath } from 'node:fs/promises'
import { basename, dirname, join, resolve, sep } from 'node:path'
import { localPath } from '../gui/folder-trust.js'
import { isCopyableRemoteUrl, isSafeRelativeSubdatasetPath } from './adapter.js'
import { LABEL_FILE, analysisInfo, findRawBranch, isAnalysisBranchName, parseLabel } from './analysis.js'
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

const unfinished = (path) => `An unfinished folder is in the way: ${path}.`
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

// Where a nested folder that the raw data folder cannot give comes from: {url, env}, or null. What .gitmodules says is
// the dataset's own text: only a folder below the parent's address, or a plain server address.
async function addressInside(parentUrl, path, declared) {
  const below = declared === undefined ? path : declared.startsWith('./') ? declared.slice(2) : null
  if (below !== null) {
    // In a server that is a folder, a link below it could lead anywhere on this computer.
    const folder = localPath(parentUrl, '.')
    if (!isSafeRelativeSubdatasetPath(below) || (folder !== null && !(await realFolder(folder, below)))) {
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
async function installNested(copy, { target, source, url, rawPaths, prefix = '', depth = 0 }) {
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

  for (const { path, recorded } of links) {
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
      origin = await copyRepo(copy, { source: from, target: dir, server, branches: branch ? [[branch, recorded]] : [], head: branch, tip: recorded })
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
