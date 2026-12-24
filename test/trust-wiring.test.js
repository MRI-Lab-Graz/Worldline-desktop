// main.js imports Electron, so its wiring is pinned by reading it. The rule (spec: trust before run): a folder
// becomes a project root only through the trust gate, i.e. after the user said yes, an administrator listed its
// location, or the app created it empty. Every handler that touches a folder already requires an authorized root.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// A Windows checkout has CRLF line endings; block() below looks for '\n})\n', and without it would return the rest of the file.
const main = readFileSync(new URL('../src/gui/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const block = (start) => {
  const at = main.indexOf(start)
  assert.ok(at !== -1, `missing ${start}`)
  return main.slice(at, main.indexOf('\n})\n', at))
}

test('the e2e auto-confirm seam is never active in a packaged app', () => {
  assert.match(main, /!app\.isPackaged && process\.env\.WORLDLINE_DESKTOP_E2E_CONFIRM === '1'/)
})

test('authorizeRoot is passed to the trust gate and called nowhere else', () => {
  assert.equal((main.match(/authorizeRoot\(/g) ?? []).length, 1, 'only the definition may mention authorizeRoot(')
  assert.match(main, /authorize: authorizeRoot/)
})

test('the old check and the old trust store are gone', () => {
  assert.doesNotMatch(main, /requireTrustedFolder/)
  assert.doesNotMatch(main, /folderTrust\(\)/)
})

test('detectProject goes through the gate before git runs in the folder', () => {
  const body = block("handle('adapter:detectProject'")
  const gate = body.search(/await trustGate\(\)\.require\(projectPath, \{ event \}\)/)
  assert.ok(gate !== -1 && gate < body.indexOf('adapter.detectProject'))
})

test('the folder picker authorizes only through the gate, and an empty folder is only a place for a new project', () => {
  const body = block("handle('dialog:pickDirectory'")
  assert.match(body, /isEmptyOrMissing\(picked\)/)
  assert.match(body, /pickedLocations\.add\(/)
  assert.match(body, /await trustGate\(\)\.require\(picked, \{ event: _event \}\)/)
  assert.ok(body.indexOf('isEmptyOrMissing(picked)') < body.indexOf('trustGate().require(picked'))
})

test('createProject trusts only an empty or missing target; adopting an existing folder asks first', () => {
  const body = block("handle('adapter:runCommand'")
  assert.match(body, /payload\.commandName === 'createProject'[\s\S]*?createdEmpty = await isEmptyOrMissing\(target\)/)
  assert.match(body, /if \(!createdEmpty\) \{\s*await trustGate\(\)\.require\(target, \{ event \}\)/)
  assert.match(body, /result\?\.ok && createdEmpty[\s\S]*?trustGate\(\)\.createdByApp\(/)
})

test('a clone is never trusted or authorized by the app: its first open asks', () => {
  const body = block("handle('adapter:runCommand'")
  assert.equal((body.match(/createdByApp\(/g) ?? []).length, 1)
  assert.doesNotMatch(body, /cloneInstall[\s\S]{0,200}createdByApp/)
})

test('a push re-checks the project and every local-path remote right before the command', () => {
  const body = block("handle('adapter:runCommand'")
  const project = body.search(/PUSHES\.has\(payload\.commandName\)[\s\S]{0,200}await trustGate\(\)\.require\(payload\.request\.projectPath, \{ event \}\)/)
  const remotes = body.search(/localRemotePaths\(toolRunner, payload\.request\.projectPath\)[\s\S]{0,200}kind: 'remote'/)
  assert.ok(project !== -1 && remotes !== -1)
  assert.ok(remotes < body.indexOf('adapter.runCommand('))
})

test('a create/clone target outside every opened folder still asks where, unless the user picked it in the native dialog', () => {
  const body = block("handle('adapter:runCommand'")
  assert.match(body, /!isWithinAuthorizedRoot\(target\) && !isWithinRoots\(target, pickedLocations\)/)
  assert.doesNotMatch(body, /isWithinAuthorizedRoot\(dirname\(/)
  const refuse = body.search(/typeof target !== 'string'/)
  assert.ok(refuse !== -1 && refuse < body.indexOf('confirmNewProjectLocation'))
})

// Review 5.
test('nesting a folder (createSubdataset) re-runs the gate on the project first, like push does', () => {
  const body = block("handle('adapter:runCommand'")
  const gate = body.search(/commandName === 'createSubdataset'[\s\S]{0,300}await trustGate\(\)\.require\(payload\.request\.projectPath, \{ event \}\)/)
  assert.ok(gate !== -1, 'createSubdataset no longer re-checks the project')
  assert.ok(gate < body.indexOf('adapter.runCommand('))
})

test('picking a clone SOURCE folder returns the path without asking to trust it and without authorizing it', () => {
  const body = block("handle('dialog:pickDirectory'")
  const purpose = body.search(/options\.purpose === 'source'/)
  assert.ok(purpose !== -1 && purpose < body.indexOf('trustGate().require(picked'))
  assert.ok(purpose < body.indexOf('pickedLocations.add('))
  const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(app, /wireFolderPicker\(elements\.pickGetRemoteNetworkPathButton[\s\S]{0,200}purpose: 'source'/)
  assert.match(app, /purpose: options\.purpose/)
})

test('createProject into an empty target ignores force, so a folder filled in between cannot be adopted unasked', () => {
  const body = block("handle('adapter:runCommand'")
  assert.match(body, /if \(createdEmpty\) \{\s*request = \{ \.\.\.request, force: false \}/)
})

// A new handler must be classified: guarded by the authorized-root check, behind the trust gate, taking no
// folder, or a documented read-only exception. Otherwise this test fails until someone decides.
test('every IPC handler is classified', () => {
  const handlers = [...main.matchAll(/handle\('([^']+)'/g)].map((m) => m[1])
  const guarded = ['adapter:ensureBidsMarker', 'adapter:ensurePrismMarker', 'adapter:findUnnestedBidsCandidates', 'adapter:linkSubdatasetSource', 'adapter:resolveConflict', 'prism:inspect', 'prism:check', 'adapter:listDatasets', 'adapter:ignoreOsNoiseFiles', 'adapter:readGitignore', 'adapter:addIgnorePatterns', 'adapter:leaveOutOfCheck', 'adapter:listBranches', 'adapter:getLastCommit', 'adapter:getWorkingTreeStatus', 'adapter:listRecentCommits', 'adapter:getCommitDetails', 'adapter:getLastSaveOfFile', 'adapter:getFileDiff', 'adapter:listChangesSince', 'adapter:listDataFiles', 'adapter:getProjectHealth', 'adapter:clearRepositoryLock', 'adapter:listOwnTags', 'adapter:readDatasetDescription', 'adapter:readTopLevelDocs', 'watch:setActiveProject', 'fs:listEntries', 'fs:revealPath', 'adapter:trackRemote', 'adapter:setSourceAccepts', 'adapter:clearSourceAccepts', 'adapter:getDeletionPreview', 'adapter:deleteProject', 'analysis:info', 'analysis:start', 'analysis:mark', 'analysis:open', 'analysis:openRaw', 'analysis:getRaw', 'adapter:checkRemote']
  const gated = ['adapter:detectProject', 'dialog:pickDirectory', 'adapter:runCommand', 'adapter:prepareSubjectRemotes']
  const noFolder = ['adapter:checkEnvironment', 'adapter:cancelCommand', 'env:status', 'app:version', 'env:ensure', 'app:capabilities', 'identity:get', 'identity:set', 'app:getWorkspaceRoot', 'updates:status', 'updates:skip', 'ssh:listFolders', 'launch:takePending']
  const readOnlyException = ['adapter:inspectBidsCandidate'] // lists marker names in a typed folder before it is authorized; runs no git
  const newEmptyFolder = ['adapter:prepareFolderRemote'] // writes only into an empty folder, confirmed unless picked (own test below)
  assert.deepEqual([...handlers].sort(), [...guarded, ...gated, ...noFolder, ...readOnlyException, ...newEmptyFolder].sort(), 'classify new handlers here')
  for (const name of guarded) {
    assert.match(block(`handle('${name}'`), /requireAuthorizedRoot\(|isWithinAuthorizedRoot\(/, `${name} does not check the authorized roots`)
  }
  for (const name of ['adapter:detectProject', 'dialog:pickDirectory', 'adapter:runCommand', 'adapter:prepareSubjectRemotes']) {
    assert.match(block(`handle('${name}'`), /trustGate\(\)/, `${name} does not use the gate`)
  }
})

// The re-check scans the project (seconds on a big one). It must happen INSIDE the registered run: a Stop pressed
// meanwhile would otherwise find nothing to cancel, and the command would then start anyway.
test('the push/nesting re-check runs inside the registered run, so a Stop pressed during it is honoured', () => {
  const body = block("handle('adapter:runCommand'")
  assert.match(body, /runWithHandle\(event, payload\.runId, async \(runOptions\) => \{\s*await recheckTrust\(\)\s*return adapter\.runCommand\(/)
  assert.match(body, /recheckTrust = async \(\) => \{\s*if \(PUSHES\.has\(payload\.commandName\) \|\| payload\.commandName === 'createSubdataset' \|\| payload\.commandName === 'nestSubdataset' \|\| payload\.commandName === 'nestSubdatasets'\) \{\s*await trustGate\(\)\.require\(payload\.request\.projectPath, \{ event \}\)[\s\S]*?localRemotePaths\(/)
})

test('sending versions to a remote re-checks trust exactly like Publish', () => {
  const body = block("handle('adapter:runCommand'")
  assert.match(main, /const PUSHES = new Set\(\['push', 'pushTags'\]\)/)
  const recheck = body.slice(body.indexOf('recheckTrust = async'), body.indexOf('} else {'))
  assert.match(recheck, /PUSHES\.has\(payload\.commandName\)/)
  assert.doesNotMatch(recheck, /payload\.commandName === 'push'/)
})

test('Get and Publish report file-count progress to the page', () => {
  assert.match(main, /'command:progress'/)
  const body = block("handle('adapter:runCommand'")
  assert.match(body, /progress: payload\.commandName === 'get' \|\| payload\.commandName === 'push'/)
})

test('a folder remote is only ever created in an empty folder, confirmed when not picked, then trusted as app-made', () => {
  const body = block("handle('adapter:prepareFolderRemote'")
  const name = body.indexOf('adapter.assertNewRemoteName(')
  const empty = body.indexOf('folderState(folderPath)')
  const prepare = body.indexOf('adapter.prepareFolderRemote')
  assert.ok(name !== -1 && name < empty, 'the remote name is checked before the folder is touched')
  assert.match(body, /requireAuthorizedRoot\(payload\.projectPath\)/)
  assert.ok(empty !== -1 && empty < prepare, 'emptiness is checked before anything is written')
  assert.match(body, /isWithinRoots\(folderPath, pickedLocations\)[\s\S]*?confirmNative\(/)
  assert.ok(body.indexOf('createdByApp(folderPath)') > prepare)
})

test('a retry on a folder the app already prepared writes nothing and is not trusted (Publish asks about it)', () => {
  const body = block("handle('adapter:prepareFolderRemote'")
  assert.match(body, /await adapter\.isPreparedFolderRemote\(folderPath\)[\s\S]*?return \{ ok: true, folderPath, alreadyPrepared: true \}/)
  assert.ok(body.indexOf('isPreparedFolderRemote') < body.indexOf('adapter.prepareFolderRemote'))
  assert.equal((body.match(/createdByApp\(/g) ?? []).length, 1)
})

test('trackRemote requires an opened project', () => {
  assert.match(block("handle('adapter:trackRemote'"), /requireAuthorizedRoot\(payload\.projectPath\)/)
})

test('adding a remote that is a local path (a share, a USB stick) trust-checks that path first', () => {
  const body = block("handle('adapter:runCommand'")
  assert.match(
    body,
    /payload\.commandName === 'addRemote'[\s\S]*?localPath\(payload\.request\.url, payload\.request\.projectPath\)[\s\S]*?trustGate\(\)\.require\([^)]*kind: 'remote'/
  )
})

// The list of commands that reach a remote is kept by hand in main.js. A new one that is forgotten there is a
// trust bypass (pushTags was, once), so the list is derived from what each command really runs.
test('every command that writes to a remote is re-checked in main.js', async () => {
  const { DataLadAdapter, CURATED_COMMANDS } = await import('../src/datalad/adapter.js')
  const request = {
    projectPath: '/p', paths: ['a'], message: 'm', branchName: 'b', startPoint: 'abc1234', commitHash: 'abc1234',
    tagName: 't', tagNames: ['t'], remoteName: 'r', url: '/x', targetPath: '/t', source: 's', relativePath: 'rel', relativePaths: ['rel'], command: 'echo hi'
  }
  const pushes = []
  const addsRemote = []
  const fetches = []
  for (const name of CURATED_COMMANDS) {
    let args = []
    const runner = { run: async (_command, a) => ((args = a), { command: 'x', args: a, exitCode: 0, stdout: '', stderr: '', failed: false }) }
    await new DataLadAdapter({ runner }).runCommand(name, request)
    if (args.includes('push')) pushes.push(name)
    if (args.includes('siblings') && args.includes('add')) addsRemote.push(name)
    if (args.includes('fetch')) fetches.push(name)
  }
  assert.deepEqual(pushes.sort(), ['push', 'pushTags'], 'a new command that pushes must join PUSHES in main.js')
  assert.deepEqual(addsRemote, ['addRemote'], 'a new command that adds a remote needs its own re-check in main.js')
  assert.deepEqual(fetches, ['fetchRemote'], 'a new command that fetches must join FETCHES in main.js')
  assert.match(main, /const FETCHES = new Set\(\['fetchRemote'\]\)/)

  const listed = /const PUSHES = new Set\(\[([^\]]*)\]\)/.exec(main)[1].match(/'([^']+)'/g).map((n) => n.slice(1, -1))
  assert.deepEqual(listed.sort(), pushes.sort())
})

test('a folder remote is refused at a drive root or the home folder before anything is checked or written', () => {
  const body = block("handle('adapter:prepareFolderRemote'")
  const unsafe = body.indexOf('isUnsafeBackupLocation(folderPath)')
  assert.ok(unsafe !== -1 && unsafe < body.indexOf('folderState(folderPath)'))
})

test('resolving a conflict is only for an authorized project root', () => {
  const body = block("handle('adapter:resolveConflict'")
  assert.match(body, /requireAuthorizedRoot\(payload\.projectPath\)/)
  assert.match(body, /adapter\.resolveConflict\(/)
})

test('setting up subject folders on the server (it writes to a remote) is authorized and trusted before the adapter runs', () => {
  const body = block("handle('adapter:prepareSubjectRemotes'")
  const root = body.indexOf('requireAuthorizedRoot(payload.projectPath)')
  const gate = body.indexOf('await trustGate().require(payload.projectPath, { event })')
  const call = body.indexOf('adapter.prepareSubjectRemotes(')
  assert.ok(root !== -1 && root < gate && gate < call, 'authorized root, then trust gate, then the adapter')
  assert.match(body, /runSsh/)
})

test('a fetch re-checks the project and every local-path remote right before the command', () => {
  const body = block("handle('adapter:runCommand'")
  const recheck = body.slice(body.indexOf('recheckTrust = async'), body.indexOf('} else {'))
  assert.match(recheck, /if \(FETCHES\.has\(payload\.commandName\)\) \{\s*await trustGate\(\)\.require\(payload\.request\.projectPath, \{ event \}\)\s*for \(const remote of await localRemotePaths\(toolRunner, payload\.request\.projectPath\)\) \{\s*await trustGate\(\)\.require\(remote\.path, \{ kind: 'remote', event \}\)/)
})

test('trackRemote passes only yes or no on, and keeps yes when nothing is said', () => {
  const body = block("handle('adapter:trackRemote'")
  assert.match(body, /const accepts = payload\.accepts \?\? 'yes'/)
  assert.match(body, /accepts !== 'yes' && accepts !== 'no'/)
  assert.match(body, /adapter\.trackRemote\(payload\.projectPath, payload\.remoteName, \{ accepts \}\)/)
  const preload = readFileSync(new URL('../src/gui/preload.js', import.meta.url), 'utf8')
  assert.match(preload, /trackRemote: \(projectPath, remoteName, accepts\) => ipcRenderer\.invoke\('adapter:trackRemote', \{ projectPath, remoteName, accepts \}\)/)
})

test('Check Data Integrity re-checks trust: it runs git inside nested folders', () => {
  const body = block("handle('adapter:runCommand'")
  const recheck = body.slice(body.indexOf('recheckTrust = async'), body.indexOf('} else {'))
  assert.match(recheck, /if \(payload\.commandName === 'verify'\) \{\s*await trustGate\(\)\.require\(payload\.request\.projectPath, \{ event \}\)/)
})

test('Save adds the gate warning to the result of a save that worked', () => {
  const handler = block("handle('adapter:runCommand'")
  assert.match(handler, /saveWarning = gate\.warning/)
  assert.match(handler, /result\?\.ok && saveWarning[\s\S]*?result\.warnings = \[\.\.\.\(result\.warnings \?\? \[\]\), saveWarning\]/)
})

test('commands that now run git inside nested folders re-check trust: a folder may have been dropped in since', () => {
  const body = block("handle('adapter:runCommand'")
  const recheck = body.slice(body.indexOf('recheckTrust = async'), body.indexOf('} else {'))
  const rule = /if \((\[[^\]]*\])\.includes\(payload\.commandName\)\) \{\s*await trustGate\(\)\.require\(payload\.request\.projectPath, \{ event \}\)\s*for \(const remote of await localRemotePaths/.exec(recheck)
  assert.deepEqual(rule && JSON.parse(rule[1].replaceAll("'", '"')), ['update', 'get', 'restoreFileFromCommit'])
})
