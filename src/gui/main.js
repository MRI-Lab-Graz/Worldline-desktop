import { app, BrowserWindow, dialog, ipcMain, nativeImage, shell } from 'electron'
import { access, stat } from 'node:fs/promises'
import { basename, dirname, join, resolve } from 'node:path'
import { fileURLToPath, pathToFileURL } from 'node:url'
import { DataLadAdapter } from '../datalad/adapter.js'
import { getGitIdentity, setGitIdentity } from '../datalad/git-identity.js'
import { createEnsureGuard, describeEnvFailure, ensureEnv, envBin, envStatus, resolveUv } from '../datalad/managed-env.js'
import { afterSave, checkProject, gateSave, gateSend, inspectProject } from '../datalad/prism-gate.js'
import { ProcessRunner } from '../datalad/process-runner.js'
import { inAnalysisFolder } from '../datalad/analysis.js'
import { pushRefusal } from '../datalad/sourcedata-guard.js'
import { emptiedFolderRefusal } from '../datalad/nest-guard.js'
import { assertCommandRequest } from '../datalad/schema.js'
import { createResultCounter } from '../datalad/result-counter.js'
import { createProjectWatcher } from './fs-watch.js'
import { assertDeletableProject, assertOnLocalDisk, deleteProjectFolder, folderSize, projectNameMatches } from './delete-project.js'
import { listDirectory } from './list-directory.js'
import { previewPaths } from './renderer/reckless-preview.js'
import { initialAuthorizedRoots, isUnsafeBackupLocation, isWithinRoots } from './path-confinement.js'
import { loadPolicy, policyFiles } from './policy.js'
import { guardedHandler } from './ipc-guard.js'
import { findExecVectors, findRemoteVectors, localPath, localRemotePaths } from './folder-trust.js'
import { createTrustStore } from './trust-store.js'
import { createTrustGate, describeTrustPrompt, folderState, isEmptyOrMissing } from './trust-gate.js'
import { isAllowedExternalUrl } from './external-links.js'
import { launchProjectPath } from './launch-path.js'
import { createLatestLineThrottle, createLineBatcher, createRunRegistry } from './run-registry.js'
import { withCommandLog } from '../datalad/command-log.js'
import { createAppUpdateChecks, createBusyCounter, runUnlessBusy } from './update-runner.js'
import { parseVersion, repairEnvDir } from '../datalad/validator-update.js'
import { skipNotice } from '../datalad/tool-notices.js'
import { listSshFolders, runSsh } from './ssh-browse.js'
import { createAnalysisActions } from './analysis-actions.js'
import { createCheckCache } from './check-cache.js'

const __filename = fileURLToPath(import.meta.url)
const __dirname = dirname(__filename)

const adapter = new DataLadAdapter()
const toolRunner = new ProcessRunner()
const runRegistry = createRunRegistry()
const ensureGuard = createEnsureGuard()
// Packaged: electron-builder copies build/uv to <resources>/uv; dev: build/uv in the repo.
const uvBaseDir = () => (app.isPackaged ? process.resourcesPath : join(__dirname, '..', '..', 'build'))
const managedEnvDir = () => join(app.getPath('userData'), 'env')

let activeProjectWatcher = null
const policy = loadPolicy({
  files: policyFiles({ resourcesDir: app.isPackaged ? process.resourcesPath : join(__dirname, '..', '..', 'build') })
})
// Background update checks, once per start (see update-runner.js). Off by policy = no network request at all.
const validatorUse = createBusyCounter()
const updateChecks = createAppUpdateChecks({
  disabled: policy.updateCheckDisabled,
  guard: ensureGuard,
  isBusy: validatorUse.isBusy,
  runner: toolRunner,
  paths: () => ({ uvPath: resolveUv(uvBaseDir()), envDir: managedEnvDir(), userDataDir: app.getPath('userData') }),
  isPackaged: app.isPackaged,
  feedOverride: process.env.DLAD_UPDATE_FEED
})
// fs:* handlers only operate inside roots the user has legitimated: the
// workspace the app started in, folders picked via the native dialog, and
// paths that passed project detection or were created by clone/create.
const authorizedRoots = initialAuthorizedRoots({ cwd: process.cwd(), isPackaged: app.isPackaged })
const APP_NAME = 'Worldline Desktop'
const APP_ICON_PATH = join(__dirname, 'assets', 'icons', 'worldline_desktop.png')
// macOS Dock icons need transparent padding around a smaller squircle (Apple's
// grid), unlike the full-bleed source PNG used for the window/Windows/Linux icon.
const APP_DOCK_ICON_PATH_DARWIN = join(__dirname, 'assets', 'icons', 'worldline_desktop_macos.png')
const APP_RENDERER_URL = pathToFileURL(join(__dirname, 'renderer', 'index.html')).toString()
// Every IPC channel goes through here so only the app's own page can call it.
const handle = (channel, fn) => ipcMain.handle(channel, guardedHandler(APP_RENDERER_URL, fn))
// Runs `run({ signal, onOutput })` as a cancellable, observable run when the
// renderer supplied a runId; otherwise runs it plain, as before.
async function runWithHandle(event, runId, run, { progress = false } = {}) {
  if (runId === undefined) {
    return run({})
  }

  const signal = runRegistry.register(runId)
  const send = (channel, payload) => {
    if (!event.sender.isDestroyed()) {
      event.sender.send(channel, payload)
    }
  }
  const activity = createLatestLineThrottle((line) => send('command:activity', { runId, line }))
  // The throttle only ever sends the newest value, which is what a running count needs.
  const counted = progress ? createLatestLineThrottle((done) => send('command:progress', { runId, done })) : null
  const counter = progress ? createResultCounter() : null
  const folders = progress ? createLatestLineThrottle((count) => send('command:progress', { runId, folders: count })) : null
  const log = createLineBatcher((lines) => send('command:log', lines))
  try {
    return await withCommandLog(log.push, () => run({
      signal,
      onOutput: activity.push,
      ...(counted ? { onData: (chunk) => counted.push(counter.push(chunk)), onFolders: folders.push } : {})
    }))
  } finally {
    log.flush()
    activity.stop()
    counted?.stop()
    folders?.stop()
    runRegistry.finish(runId)
  }
}

// Folders the user picked in the native dialog that were empty: only a place for a new project, never a root.
const pickedLocations = new Set()

// E2E has no human: an unpackaged app started by the e2e driver answers "this folder" itself;
// a packaged app never does.
async function askToTrust({ path, kind, vectors, event }) {
  if (!app.isPackaged && process.env.WORLDLINE_DESKTOP_E2E_CONFIRM === '1') {
    return 'folder'
  }
  const prompt = describeTrustPrompt({ path, kind, vectors })
  const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
    type: 'warning',
    buttons: prompt.buttons,
    defaultId: 0,
    cancelId: 0,
    title: prompt.title,
    message: prompt.message,
    detail: prompt.detail
  })
  return ['cancel', 'folder', 'tree'][response]
}

// The only way a folder becomes a project root: the user said yes, an administrator listed its location,
// or the app created it empty. What the scan finds is advice for the prompt and change detection.
let gate
const trustGate = () =>
  (gate ??= createTrustGate({
    store: createTrustStore({ file: join(app.getPath('userData'), 'trusted-folders.json'), adminRoots: policy.trustedRoots }),
    scan: (path, kind) => (kind === 'remote' ? findRemoteVectors(toolRunner, path) : findExecVectors(path)),
    ask: askToTrust,
    authorize: authorizeRoot
  }))

// Native yes/no the renderer cannot answer. E2E drives the real app without a human, so an
// unpackaged build started by the e2e driver answers yes itself; a packaged app never does.
// What the page gets back when the person declines the native "Run this command?" question.
const runDeclinedResult = (commandName = 'run') => ({
  ok: false,
  commandName,
  command: 'datalad',
  args: [],
  exitCode: null,
  stdout: '',
  stderr: '',
  failed: true,
  cancelled: true,
  warnings: [],
  userError: {
    code: 'RUN_DECLINED',
    title: 'Not run',
    message: commandName === 'run' ? 'You chose not to run the command, so nothing was started.' : 'You chose not to go on, so nothing was deleted.',
    technicalDetails: ''
  }
})

async function confirmNative(event, { title, message, detail, confirmLabel }) {
  if (!app.isPackaged && process.env.WORLDLINE_DESKTOP_E2E_CONFIRM === '1') {
    return true
  }
  const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
    type: 'warning',
    buttons: ['Cancel', confirmLabel],
    defaultId: 0,
    cancelId: 0,
    title,
    message,
    detail
  })
  return response === 1
}


// A new project is created or cloned at a path the page typed. Outside every folder the user has
// opened, that could be anywhere (home, a login-items folder), so the main process asks.
async function confirmNewProjectLocation(event, targetPath) {
  const ok = await confirmNative(event, {
    title: 'Create a project here?',
    message: 'This folder is outside the projects you have opened.',
    detail: `${targetPath}\n\nFiles will be created or downloaded into it.`,
    confirmLabel: 'Create here'
  })
  if (!ok) {
    throw new Error('Not created: the location was not confirmed.')
  }
}

function authorizeRoot(rootPath) {
  if (typeof rootPath === 'string' && rootPath.trim()) {
    authorizedRoots.add(resolve(rootPath))
  }
}

function isWithinAuthorizedRoot(targetPath) {
  return isWithinRoots(targetPath, authorizedRoots)
}

// Every IPC handler that accepts a renderer-supplied path must call this
// before touching the filesystem — a handler that skips it is a path-
// confinement gap (see commit 2df927e's fs:* handlers for the pattern).
function requireAuthorizedRoot(targetPath) {
  if (!targetPath || typeof targetPath !== 'string' || !isWithinAuthorizedRoot(targetPath)) {
    throw new Error('This folder is not part of an opened project.')
  }
}

const analysisActions = createAnalysisActions({ adapter, trustGate, confirm: confirmNative, run: runWithHandle })

function createMainWindow() {
  const mainWindow = new BrowserWindow({
    width: 1240,
    height: 820,
    minWidth: 980,
    minHeight: 700,
    backgroundColor: '#eef6fb',
    title: APP_NAME,
    icon: APP_ICON_PATH,
    webPreferences: {
      preload: join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      devTools: !app.isPackaged
    }
  })

  mainWindow.webContents.session.setPermissionCheckHandler(() => false)
  mainWindow.webContents.session.setPermissionRequestHandler((_webContents, _permission, callback) => {
    callback(false)
  })

  mainWindow.webContents.on('will-attach-webview', (event) => {
    event.preventDefault()
  })

  mainWindow.webContents.once('did-finish-load', () =>
    setTimeout(() => void updateChecks.start(() => {
      for (const window of BrowserWindow.getAllWindows()) {
        if (!window.isDestroyed()) window.webContents.send('updates:changed')
      }
    }), 5000)
  )
  mainWindow.loadURL(APP_RENDERER_URL)

  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isAllowedExternalUrl(url)) {
      void shell.openExternal(new URL(url).href)
    }

    return { action: 'deny' }
  })

  mainWindow.webContents.on('will-navigate', (event, url) => {
    if (url !== APP_RENDERER_URL) {
      event.preventDefault()
      if (isAllowedExternalUrl(url)) {
        void shell.openExternal(new URL(url).href)
      }
    }
  })
}

function applyAppIcon() {
  if (process.platform !== 'darwin' || !app.dock) {
    return
  }

  const iconImage = nativeImage.createFromPath(APP_DOCK_ICON_PATH_DARWIN)
  if (iconImage.isEmpty()) {
    return
  }

  app.dock.setIcon(iconImage)
}

handle('adapter:checkEnvironment', async () => {
  return adapter.checkEnvironment()
})

handle('adapter:detectProject', async (event, projectPath) => {
  await trustGate().require(projectPath, { event })
  return adapter.detectProject(projectPath)
})

// Read-only probe of a folder that isn't (and may never become) a project —
// deliberately does not call authorizeRoot, unlike detectProject above.
handle('adapter:inspectBidsCandidate', async (_event, folderPath) => {
  return adapter.inspectBidsCandidate(folderPath)
})

handle('adapter:ensureBidsMarker', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  return adapter.ensureBidsMarker(payload.projectPath, payload.metadata)
})

handle('adapter:readDatasetDescription', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return adapter.readDatasetDescription(projectPath)
})

handle('adapter:readTopLevelDocs', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return adapter.readTopLevelDocs(projectPath)
})

handle('adapter:ensurePrismMarker', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  return adapter.ensurePrismMarker(payload.projectPath, payload.metadata)
})

handle('adapter:findUnnestedBidsCandidates', async (_event, projectPath, options) => {
  requireAuthorizedRoot(projectPath)
  const at = ['open', 'save'].includes(options?.at) ? options.at : undefined
  return adapter.findUnnestedBidsCandidates(projectPath, { onlyNew: options?.onlyNew === true, at })
})

handle('adapter:listDataFiles', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return adapter.listDataFiles(projectPath)
})

handle('adapter:linkSubdatasetSource', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  return adapter.linkSubdatasetSource(payload.projectPath, payload.relativePath)
})

handle('adapter:resolveConflict', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  return adapter.resolveConflict(payload.projectPath, payload.path, payload.side)
})

// create/clone targets do not exist yet (or are empty); see the trust rules in the handler below.
const COMMANDS_CREATING_A_NEW_PROJECT = new Set(['cloneInstall', 'createProject'])
// Everything that writes to a remote: a local-path remote runs its own hooks, so trust is re-checked first.
const PUSHES = new Set(['push', 'pushTags'])
// A fetch runs with the project's own git settings and reads a local-path remote: both are judged first, like a push.
const FETCHES = new Set(['fetchRemote'])

// The one check of the server that is running; Get updates and Send stop it, so that two fetches never meet.
let serverCheck = null
async function stopServerCheck() {
  const running = serverCheck
  running?.controller.abort()
  await running?.done
}

// Asking a server runs the folder's own settings. A check the app starts by itself only goes ahead while the folder is
// still trusted as it is; Check now (ask) may show the trust question.
async function mayContact(projectPath, ask, event) {
  if (ask === true) {
    await trustGate().require(projectPath, { event })
    return true
  }
  return trustGate().holds(projectPath)
}

handle('adapter:checkRemote', async (event, projectPath, ask) => {
  requireAuthorizedRoot(projectPath)
  await stopServerCheck()
  const controller = new AbortController()
  const work = (async () => {
    if (!(await mayContact(projectPath, ask, event))) {
      return { ok: false, reason: 'This folder’s settings changed since you trusted it. Press Check now to look at them.' }
    }
    return adapter.checkRemote(projectPath, { signal: controller.signal })
  })()
  serverCheck = { controller, done: work.catch(() => {}) }
  return work
})

handle('adapter:runCommand', (event, payload) => runCommand(event, payload))
// `internal` is for this file only (a Save that sends hands its verdict to the Send); the page's call passes two arguments.
async function runCommand(event, payload, internal = {}) {
  if (PUSHES.has(payload.commandName) || FETCHES.has(payload.commandName) || payload.commandName === 'update') await stopServerCheck()
  // The Send that follows such a save runs through this function again, with all its checks.
  const sendAfter = payload.commandName === 'save' && payload.request?.sendAfter === true
  if (sendAfter) assertCommandRequest('save', payload.request)
  const target = payload.request?.targetPath
  let createdEmpty = false
  let recheckTrust = async () => {}
  if (!COMMANDS_CREATING_A_NEW_PROJECT.has(payload.commandName)) {
    requireAuthorizedRoot(payload.request?.projectPath)
    // A push to a local-path remote (a share, a USB stick) runs that remote's own hooks and uses its config, and
    // the project or the remote may have changed since it was trusted: look again, right before. Nesting a folder
    // (createSubdataset) runs that folder's own settings, and it may have been dropped into an open project since.
    // This scans (seconds on a big project), so it runs inside the registered run below: a Stop pressed meanwhile
    // is honoured instead of finding nothing to cancel.
    recheckTrust = async () => {
      if (PUSHES.has(payload.commandName) || payload.commandName === 'createSubdataset' || payload.commandName === 'nestSubdataset' || payload.commandName === 'nestSubdatasets') {
        await trustGate().require(payload.request.projectPath, { event })
      }
      if (PUSHES.has(payload.commandName)) {
        for (const remote of await localRemotePaths(toolRunner, payload.request.projectPath)) {
          await trustGate().require(remote.path, { kind: 'remote', event })
        }
      }
      if (FETCHES.has(payload.commandName)) {
        await trustGate().require(payload.request.projectPath, { event })
        for (const remote of await localRemotePaths(toolRunner, payload.request.projectPath)) {
          await trustGate().require(remote.path, { kind: 'remote', event })
        }
      }
      // The integrity check runs git inside every nested folder, with that folder's own settings.
      if (payload.commandName === 'verify') {
        await trustGate().require(payload.request.projectPath, { event })
      }
      // Adding a remote that is a local path reads that repository (its config, its hooks folder): judge it first.
      if (payload.commandName === 'addRemote') {
        const local = localPath(payload.request.url, payload.request.projectPath)
        if (local) {
          await trustGate().require(local, { kind: 'remote', event })
        }
      }
    }
  } else {
    if (typeof target !== 'string' || !target.trim()) {
      throw new Error('Choose a folder first.')
    }
    if (!isWithinAuthorizedRoot(target) && !isWithinRoots(target, pickedLocations)) {
      await confirmNewProjectLocation(event, target)
    }
    // Only a new, empty project is the app's own. Adopting an existing folder (`create --force`) runs that
    // folder's own settings, and a clone brings content from elsewhere: those are asked about, a clone on its first open.
    if (payload.commandName === 'createProject') {
      createdEmpty = await isEmptyOrMissing(target)
      if (!createdEmpty) {
        await trustGate().require(target, { event })
      }
    }
  }

  if (payload.commandName === 'run') {
    if (policy.runDisabled) {
      throw new Error('Run & record has been disabled by your administrator.')
    }
    // Refuse a malformed request before anyone is asked about it, and show what will really run.
    assertCommandRequest('run', payload.request)
    const listed = (label, values) => (values?.length ? `\n${label}: ${values.join(', ')}` : '')
    // The command is typed into the page, so the page alone must never be enough to run it: ask, natively.
    const confirmed = await confirmNative(event, {
      title: 'Run this command?',
      message: `In ${payload.request.projectPath}:`,
      detail:
        `${payload.request.command}\n\n(${payload.request.command.trim().split('\n').length} line(s), ${payload.request.command.length} characters)` +
        listed('Reads', payload.request.inputs) +
        listed('Writes', payload.request.outputs) +
        '\n\nIt runs with your permissions, through your system shell, and DataLad records it as a save.',
      confirmLabel: 'Run'
    })
    if (!confirmed) {
      return runDeclinedResult()
    }
  }

  if (payload.commandName === 'dropReckless') {
    // The page's typed word is not enough: the main process asks too. Never reachable through plain `drop`.
    assertCommandRequest('dropReckless', payload.request)
    const count = payload.request.paths.length
    const confirmed = await confirmNative(event, {
      title: 'Delete without a safety check?',
      message: `In ${payload.request.projectPath}:`,
      detail:
        `${count} ${count === 1 ? 'file or folder' : 'files or folders'} will be removed from this computer WITHOUT checking that another copy exists. ` +
        'If there is no other copy, the data may be gone for good.\n' +
        previewPaths(payload.request.paths),
      confirmLabel: 'Delete'
    })
    if (!confirmed) {
      return runDeclinedResult('dropReckless')
    }
  }

  // What the page may add to a save (send afterwards, and where to) is read above and never reaches the adapter.
  let request = payload.request
  let sendRemote
  if (payload.commandName === 'save') {
    sendRemote = request.remoteName
    request = { ...request }
    delete request.sendAfter
    delete request.remoteName
  }
  let keepVerdict
  let saveWarning
  if (createdEmpty) {
    request = { ...request, force: false } // empty a moment ago: nothing to adopt, and nothing filled in since may be
  }
  // Display only: lets the Save button name the step it is on.
  const step = (name) => {
    if (!event.sender.isDestroyed()) event.sender.send('command:step', { runId: payload.runId, step: name })
  }
  if (payload.commandName === 'save') {
    const gate = await runWithHandle(event, payload.runId, (runOptions) =>
      validatorUse.track(() =>
        gateSave({
          runner: toolRunner,
          projectPath: request.projectPath,
          validatorBin: envBin(managedEnvDir(), 'prism-validator'),
          checkValidator: async () => (await envStatus({ runner: toolRunner, envDir: managedEnvDir() })).ready,
          onValidate: () => step('checking'),
          sendAfter,
          cache: checkCache(),
          ...runOptions
        })
      )
    )
    if (!gate.allow) {
      return gate.result
    }
    keepVerdict = gate.keep
    saveWarning = gate.warning
    step('saving')
    // The validator checked the whole project, so commit the whole project, whatever the UI selected.
    if (gate.saveAll) {
      request = { ...request, paths: [] }
    }
  }

  if (PUSHES.has(payload.commandName)) {
    // BIDS/PRISM data that is unsaved or not valid is not sent. Analysis folders hold results, not the study data.
    if (!(await inAnalysisFolder(toolRunner, request.projectPath))) {
      const gate = await runWithHandle(event, payload.runId, async (runOptions) => {
        // The check runs git and the validator in the folder, so look at trust first, as the push itself does.
        await recheckTrust()
        return validatorUse.track(() =>
          gateSend({
            runner: toolRunner,
            projectPath: request.projectPath,
            validatorBin: envBin(managedEnvDir(), 'prism-validator'),
            checkValidator: async () => (await envStatus({ runner: toolRunner, envDir: managedEnvDir() })).ready,
            cache: checkCache(),
            verdict: internal.verdict,
            commandName: payload.commandName,
            ...runOptions
          })
        )
      })
      if (!gate.allow) return gate.result
    }
    // Raw data in sourcedata/ goes to the internal lab server only: checked here, before anything is sent.
    const refusal = await pushRefusal({ runner: toolRunner, projectPath: request.projectPath, remoteName: request.remoteName })
    let refused = refusal && { code: 'SOURCEDATA_PUBLIC_TARGET', message: refusal }
    // A folder turned into a nested dataset must not vanish from the server's files.
    if (!refused && payload.commandName === 'push') {
      const message = await emptiedFolderRefusal({ runner: toolRunner, projectPath: request.projectPath, remoteName: request.remoteName, beforeContact: recheckTrust })
      refused = message && { code: 'WOULD_EMPTY_SERVER_FOLDER', message }
    }
    if (refused) {
      return {
        ok: false,
        commandName: payload.commandName,
        exitCode: 1,
        stdout: '',
        stderr: '',
        failed: true,
        warnings: [],
        userError: { ...refused, title: 'Not sent', technicalDetails: '' }
      }
    }
  }

  const result = await runWithHandle(event, payload.runId, async (runOptions) => {
    await recheckTrust()
    return adapter.runCommand(payload.commandName, request, runOptions)
  }, { progress: payload.commandName === 'get' || payload.commandName === 'push' })
  if (result?.ok && saveWarning) {
    result.warnings = [...(result.warnings ?? []), saveWarning]
  }
  // The badge need not run the check that just passed again. A Save that sends afterwards also learns here whether
  // that check judged exactly what was saved: then, and only then, the Send need not run the validator a second time.
  const after = result?.ok ? await afterSave({ warning: saveWarning, keep: keepVerdict }) : null
  if (sendAfter && after?.send) {
    step('sending')
    // The Send is the same one as the Send button's: every check and refusal of the block above applies to it.
    try {
      result.send = await runCommand(event, { commandName: 'push', request: { projectPath: request.projectPath, remoteName: sendRemote }, runId: payload.runId }, { verdict: after.verdict })
    } catch (error) {
      result.send = { ok: false, commandName: 'push', failed: true, userError: { code: 'SEND_FAILED', title: 'Not sent', message: error.message, technicalDetails: '' } } // the save is made and stays reported
    }
  }
  if (result?.ok && createdEmpty) {
    trustGate().createdByApp(request.targetPath)
  }
  return result
}

handle('prism:inspect', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return validatorUse.track(() =>
    inspectProject({
      runner: toolRunner,
      projectPath,
      checkValidator: async () => (await envStatus({ runner: toolRunner, envDir: managedEnvDir() })).ready
    })
  )
})

// Display only (the "valid / not valid" badge): the Save gate never relies on it. The page names a folder and a run id.
// The last badge answer per folder, kept across starts: reopening an unchanged folder is instant.
let checks = null
const checkCache = () => (checks ??= createCheckCache(join(app.getPath('userData'), 'data-checks.json')))
handle('prism:check', async (event, projectPath, runId, fresh) => {
  requireAuthorizedRoot(projectPath)
  return runWithHandle(event, runId, (runOptions) =>
    validatorUse.track(() =>
      checkProject({
        runner: toolRunner,
        projectPath,
        validatorBin: envBin(managedEnvDir(), 'prism-validator'),
        checkValidator: async () => (await envStatus({ runner: toolRunner, envDir: managedEnvDir() })).ready,
        signal: runOptions.signal,
        cache: checkCache(),
        fresh: fresh === true
      })
    )
  )
})

handle('adapter:cancelCommand', (_event, runId) => {
  return typeof runId === 'string' ? runRegistry.cancel(runId) : false
})

handle('app:version', () => app.getVersion())

// Folder names on a server, for the Browse button on ssh:// addresses. Read-only; the address is checked in ssh-browse.js.
handle('ssh:listFolders', async (_event, address) => listSshFolders(address))

handle('app:capabilities', () => ({ run: !policy.runDisabled }))

handle('env:status', () => envStatus({ runner: toolRunner, envDir: managedEnvDir() }))

handle('env:ensure', (event, runId) =>
  runUnlessBusy(ensureGuard, async () => {
    const uvPath = resolveUv(uvBaseDir())
    const result = await runWithHandle(event, runId, (runOptions) =>
      ensureEnv({
        runner: toolRunner,
        uvPath,
        envDir: managedEnvDir(),
        lockPath: join(uvBaseDir(), 'prism-requirements.txt'),
        ...runOptions
      })
    )
    if (result.ready) {
      return result
    }
    const { code, message } = describeEnvFailure({ failure: result.failure, cancelled: result.cancelled, uvPath })
    return { ready: false, cancelled: result.cancelled, code, message, technical: result.failure.stderr }
  }, { ready: false, code: 'BUSY', message: 'Another update or install is running. Please try again in a minute.' })
)

handle('updates:status', () => updateChecks.status())

// No arguments are read from the page: the click can only mean "update the validator now". The yes is asked
// here, not in the page, and only for a newer version this app already found.
handle('updates:validator-now', async (event) => {
  const newer = updateChecks.status().validator?.newer
  if (!newer) return { status: 'current' }
  const { response } = await dialog.showMessageBox(BrowserWindow.fromWebContents(event.sender), {
    type: 'question',
    buttons: ['Cancel', 'Update now'],
    defaultId: 0,
    cancelId: 0,
    title: 'Update the PRISM Validator?',
    message: `Install prism-validator ${newer} now?`,
    detail:
      'Normally the app waits 3 days after a new version comes out, in case a problem turns up. Updating now skips that wait. ' +
      'The new version is tested first; if it does not work, your current one stays.'
  })
  if (response !== 1) return { status: 'cancelled' }
  return updateChecks.updateNow(() => {
    for (const window of BrowserWindow.getAllWindows()) if (!window.isDestroyed()) window.webContents.send('updates:changed')
  }, newer) // exactly the version in the dialog, never "whatever is newest now"
})

handle('updates:skip', async (_event, { tool, version } = {}) => {
  if (tool !== 'datalad' && tool !== 'git-annex') {
    throw new Error('Unknown tool.')
  }
  if (typeof version !== 'string' || parseVersion(version) !== version) {
    throw new Error('Invalid version.')
  }
  await skipNotice({ userDataDir: app.getPath('userData'), tool, version })
  updateChecks.dropNotice(tool, version)
  return { ok: true }
})

handle('adapter:listDatasets', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return adapter.listDatasets(projectPath)
})

handle('adapter:ignoreOsNoiseFiles', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return adapter.ignoreOsNoiseFiles(projectPath)
})

handle('adapter:readGitignore', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  return adapter.readGitignore(payload.projectPath, payload.relativeDatasetPath)
})

handle('adapter:leaveOutOfCheck', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  return adapter.leaveOutOfCheck(payload.projectPath, payload.path)
})

handle('adapter:addIgnorePatterns', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  return adapter.addIgnorePatterns(payload.projectPath, payload.relativeDatasetPaths, payload.patterns)
})

handle('adapter:listBranches', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return adapter.listBranches(projectPath)
})

handle('adapter:getLastCommit', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return adapter.getLastCommit(projectPath)
})

handle('adapter:getWorkingTreeStatus', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return adapter.getWorkingTreeStatus(projectPath)
})

// What a delete would lose, shown in the page's dialog. Throws (so the page offers no delete) for a folder that may not be deleted.
handle('adapter:getDeletionPreview', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  const target = assertDeletableProject(projectPath, { roots: authorizedRoots })
  await assertOnLocalDisk(target)
  const [risk, size] = await Promise.all([adapter.getDeletionRisk(projectPath), folderSize(target)])
  return { projectPath: target, name: basename(target), risk, ...size }
})

// Deletes the whole project folder from this computer. Never touches a remote. The typed name is checked here, not
// only in the page, and the main process asks once more natively.
handle('adapter:deleteProject', async (event, payload = {}) => {
  const { projectPath, name } = payload
  requireAuthorizedRoot(projectPath)
  const target = assertDeletableProject(projectPath, { roots: authorizedRoots })
  await assertOnLocalDisk(target)
  if (!projectNameMatches(name, basename(target))) {
    throw new Error('The name does not match, so nothing was deleted.')
  }
  const confirmed = await confirmNative(event, {
    title: 'Delete this project?',
    message: `Delete this project from this computer?${previewPaths([basename(target)])}`,
    detail: `${previewPaths([target]).trim()}\n\nThe whole folder and everything in it will be deleted. This cannot be undone. Copies on a remote are not touched.`,
    confirmLabel: 'Delete project'
  })
  if (!confirmed) {
    return { deleted: false }
  }
  if (activeProjectWatcher) {
    activeProjectWatcher.stop()
    activeProjectWatcher = null
  }
  await deleteProjectFolder(target, { roots: authorizedRoots })
  authorizedRoots.delete(resolve(projectPath))
  authorizedRoots.delete(target) // a re-created folder at this path must be opened and trusted again
  return { deleted: true }
})

handle('adapter:listRecentCommits', async (_event, payload = {}) => {
  const projectPath = payload.projectPath
  const options = payload.options ?? {}
  requireAuthorizedRoot(projectPath)
  return adapter.listRecentCommits(projectPath, options)
})

handle('adapter:getCommitDetails', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  return adapter.getCommitDetails(payload.projectPath, payload.commitHash)
})

handle('adapter:getLastSaveOfFile', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  return adapter.getLastSaveOfFile(payload.projectPath, payload.relativePath)
})

handle('adapter:getFileDiff', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  return adapter.getFileDiff(payload.projectPath, payload.request)
})

handle('adapter:listChangesSince', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  return adapter.listChangesSince(payload.projectPath, payload.commitHash)
})

handle('adapter:listOwnTags', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return adapter.listOwnTags(projectPath)
})

handle('adapter:getProjectHealth', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return adapter.getProjectHealth(projectPath)
})

handle('adapter:clearRepositoryLock', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return adapter.clearRepositoryLock(projectPath)
})

// Writes a new repository into a folder the user chose (USB drive, share). Never into one with content.
handle('adapter:prepareFolderRemote', async (event, payload = {}) => {
  const { folderPath } = payload
  requireAuthorizedRoot(payload.projectPath)
  await adapter.assertNewRemoteName(payload.projectPath, payload.remoteName)
  if (typeof folderPath !== 'string' || !folderPath.trim()) {
    throw new Error('Choose a folder first.')
  }
  if (isUnsafeBackupLocation(folderPath)) {
    throw new Error('Choose a new folder for the copy, not a whole drive or your home folder (for example USB/my-study).')
  }
  const state = await folderState(folderPath)
  if (state === 'unreadable') {
    throw new Error('This folder cannot be read. Check its permissions, or choose another folder.')
  }
  if (state === 'has-files') {
    // A retry after a later step failed: nothing to write, and not trusted here, so Publish asks about it.
    if (await adapter.isPreparedFolderRemote(folderPath)) {
      return { ok: true, folderPath, alreadyPrepared: true }
    }
    throw new Error('Choose an empty folder: this one already has files in it.')
  }
  if (!isWithinRoots(folderPath, pickedLocations)) {
    const ok = await confirmNative(event, {
      title: 'Create a backup copy here?',
      message: 'This folder was typed, not picked.',
      detail: `${folderPath}\n\nA copy of the project will be stored in it.`,
      confirmLabel: 'Use this folder'
    })
    if (!ok) {
      throw new Error('Not created: the location was not confirmed.')
    }
  }
  const result = await adapter.prepareFolderRemote(folderPath)
  // Publish re-checks a local remote's trust; this one the app made itself, empty.
  trustGate().createdByApp(folderPath)
  return result
})

// Send creates the nested subjects' folders on the server or backup folder first. It writes to a remote, so the trust gate comes first.
handle('adapter:prepareSubjectRemotes', async (event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  await trustGate().require(payload.projectPath, { event })
  const favorites = (Array.isArray(payload.favorites) ? payload.favorites : [])
    .filter((f) => typeof f === 'string' && f.length <= 500)
    .slice(0, 50)
  return adapter.prepareSubjectRemotes(payload.projectPath, {
    remoteName: payload.remoteName,
    favorites,
    runSsh,
    // A backup folder is written into (one repository per participant folder): the same question as before a send.
    trustFolder: (folder) => trustGate().require(folder, { kind: 'remote', event }),
    madeFolder: (folder) => trustGate().createdByApp(folder)
  })
})

handle('adapter:trackRemote', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  const accepts = payload.accepts ?? 'yes'
  if (accepts !== 'yes' && accepts !== 'no') {
    throw new Error('The answer must be yes or no.')
  }
  return adapter.trackRemote(payload.projectPath, payload.remoteName, { accepts })
})

// Wording only (see adapter.getSourceAccepts): the answer never gates Publish.
handle('adapter:setSourceAccepts', async (_event, payload = {}) => {
  requireAuthorizedRoot(payload.projectPath)
  if (payload.value !== 'yes' && payload.value !== 'no') {
    throw new Error('The answer must be yes or no.')
  }
  return adapter.setSourceAccepts(payload.projectPath, payload.value)
})

handle('adapter:clearSourceAccepts', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return adapter.clearSourceAccepts(projectPath)
})

// Analyses (spec: raw data and analyses, kept apart). Names are checked in analysis-actions.js.
handle('analysis:info', async (_event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return analysisActions.info(projectPath)
})

handle('analysis:start', async (_event, projectPath, name) => {
  requireAuthorizedRoot(projectPath)
  return analysisActions.start(projectPath, name)
})

handle('analysis:mark', async (_event, projectPath, branch, on) => {
  requireAuthorizedRoot(projectPath)
  return analysisActions.mark(projectPath, branch, on)
})

handle('analysis:open', async (event, projectPath, branch, runId) => {
  requireAuthorizedRoot(projectPath)
  return analysisActions.open(event, projectPath, branch, runId)
})

handle('analysis:openRaw', async (event, projectPath) => {
  requireAuthorizedRoot(projectPath)
  return analysisActions.openRaw(event, projectPath)
})

handle('analysis:getRaw', async (event, projectPath, runId) => {
  requireAuthorizedRoot(projectPath)
  return analysisActions.getRaw(event, projectPath, runId)
})

handle('watch:setActiveProject', async (event, projectPath = null) => {
  if (activeProjectWatcher) {
    activeProjectWatcher.stop()
    activeProjectWatcher = null
  }

  if (!projectPath) {
    return { ok: true }
  }

  requireAuthorizedRoot(projectPath)

  const watcher = createProjectWatcher({
    onChange: (watchedPath) => {
      if (!event.sender.isDestroyed()) {
        event.sender.send('watch:changed', { projectPath: watchedPath, changedAt: Date.now() })
      }
    }
  })

  const result = watcher.start(projectPath)
  if (result.ok) {
    activeProjectWatcher = watcher
  }
  return result
})

// Global git config only (user.name/user.email); setGitIdentity validates its input.
handle('identity:get', () => getGitIdentity((command, args) => toolRunner.run(command, args)))
handle('identity:set', (_event, identity) =>
  setGitIdentity((command, args) => toolRunner.run(command, args), identity)
)

handle('app:getWorkspaceRoot', async () => {
  return app.isPackaged ? '' : process.cwd()
})

handle('dialog:pickDirectory', async (_event, options = {}) => {
  const ownerWindow = BrowserWindow.fromWebContents(_event.sender)
  const defaultPath = await resolveDialogDefaultPath(options.defaultPath)

  const result = await dialog.showOpenDialog(ownerWindow, {
    title: options.title ?? 'Select folder',
    defaultPath,
    properties: ['openDirectory', 'createDirectory']
  })

  if (result.canceled || result.filePaths.length === 0) {
    return null
  }

  const picked = result.filePaths[0]
  // A clone SOURCE is only read from: the user is not asked to trust it as a project, and it is not authorized.
  if (options.purpose === 'source') {
    return picked
  }
  // An empty folder has nothing to trust yet: it is only a place to create a project in.
  if (await isEmptyOrMissing(picked)) {
    pickedLocations.add(resolve(picked))
    return picked
  }
  try {
    await trustGate().require(picked, { event: _event })
  } catch {
    return null // the user declined to trust it: it is not authorized
  }
  return picked
})

handle('fs:listEntries', async (_event, payload = {}) => {
  const { rootPath, dirPath = rootPath } = payload

  for (const path of [rootPath, dirPath]) {
    if (!path || typeof path !== 'string') {
      throw new Error('rootPath is required for file listing')
    }
    if (!isWithinAuthorizedRoot(path)) {
      throw new Error('This folder is not part of an opened project.')
    }
  }

  return listDirectory({ rootPath, dirPath, run: (command, args) => toolRunner.run(command, args) })
})

handle('fs:revealPath', async (_event, targetPath) => {
  if (!targetPath || typeof targetPath !== 'string') {
    throw new Error('targetPath is required')
  }

  if (!isWithinAuthorizedRoot(targetPath)) {
    throw new Error('This path is not part of an opened project.')
  }

  const normalizedTargetPath = resolve(targetPath)
  await access(normalizedTargetPath)

  const targetStat = await stat(normalizedTargetPath)
  if (targetStat.isDirectory()) {
    shell.showItemInFolder(normalizedTargetPath)
    return true
  }

  shell.showItemInFolder(normalizedTargetPath)
  return true
})

async function resolveDialogDefaultPath(requestedPath) {
  const fallbackPath = process.cwd()
  if (!requestedPath || typeof requestedPath !== 'string') {
    return fallbackPath
  }

  const normalizedPath = requestedPath.trim()
  if (!normalizedPath) {
    return fallbackPath
  }

  try {
    await access(normalizedPath)
    return normalizedPath
  } catch {
    return fallbackPath
  }
}

// One window: a second start (`worldline /path/to/project`) hands its path to the running app.
// In a dev run (`electron .`) argv[1] is the app folder, not a project.
const launchArgs = (argv) => launchProjectPath(app.isPackaged ? argv : [argv[0], ...argv.slice(2)])
let pendingLaunchPath = launchArgs(process.argv)
if (!app.requestSingleInstanceLock()) {
  app.exit(0) // the running instance gets our argv; this process must not touch the validator env or open a window
}

// To the renderer when it is up; otherwise it asks for the path itself when it starts (`launch:takePending`).
function deliverLaunchPath(path) {
  if (!path) return
  const [win] = BrowserWindow.getAllWindows()
  if (win && !win.webContents.isLoading()) {
    if (win.isMinimized()) win.restore()
    win.focus()
    win.webContents.send('launch:open', path)
  } else {
    pendingLaunchPath = path
  }
}
app.on('second-instance', (_event, argv) => deliverLaunchPath(launchArgs(argv)))
app.on('open-file', (event, path) => { // macOS: a folder dropped on the Dock icon or `open -a Worldline <path>`
  event.preventDefault()
  deliverLaunchPath(path)
})
handle('launch:takePending', async () => {
  const path = pendingLaunchPath
  pendingLaunchPath = null
  return path
})

app.whenReady().then(async () => {
  app.setName(APP_NAME)
  applyAppIcon()
  // Every start, even with update checks off: undo a swap a crash interrupted, before anything uses the validator.
  await repairEnvDir({ envDir: managedEnvDir() })
  createMainWindow()

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0) {
      createMainWindow()
    }
  })
})

app.on('window-all-closed', () => {
  if (process.platform !== 'darwin') {
    app.quit()
  }
})

app.on('before-quit', () => {
  runRegistry.abortAll()
  if (activeProjectWatcher) {
    activeProjectWatcher.stop()
    activeProjectWatcher = null
  }
})