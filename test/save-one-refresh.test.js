// After a command the window looks for changes once. What the watcher saw while the command ran is covered by the look
// that starts after it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { appFunctionSource, loadAppFunctions } from './helpers-app-fns.js'

async function run({ result = { ok: true }, throws = false, options = {}, openProject = '/p', command = 'update', lateChange = false, switchTo = null } = {}) {
  const looks = []
  const lists = []
  const asked = []
  const state = { pendingCommands: new Set(), watchRefreshPending: false, rootProjectPath: openProject, fileBrowserProject: openProject }
  const nothing = () => {}
  const fns = loadAppFunctions(['runWorkflowCommand', 'deferWatchedChange'], {
    state, elements: { commandOutput: {} }, BLUR_TEXT: {}, BUSY_LABEL_FILE_COUNT_THRESHOLD: 20,
    api: {
      runCommand: async () => {
        if (switchTo) state.rootProjectPath = switchTo // the person opened another project meanwhile
        else fns.deferWatchedChange() // files changed while it ran
        if (throws) throw new Error('boom')
        return result
      }
    },
    refreshWorkingTreeStatus: async (path) => { looks.push(path); return { projectPath: path } }, refreshFileBrowser: async (path) => { lists.push(path) },
    shouldBlockForIdentity: () => false, createRunId: () => 'run-1', actionLabel: (name) => name, renderCommandResult: () => '',
    cancelledResult: nothing, refreshGitIdentity: nothing, identityMissingResult: nothing, openIdentityDialog: nothing,
    setLastActionState: nothing, syncDisconnectGating: nothing, trackRun: nothing, setButtonBusy: nothing, setBlurRun: nothing,
    blurWhileSlow: nothing, refreshValidity: nothing, refreshPrismInspect: nothing, refreshLastCommitMeta: nothing,
    refreshBranchList: nothing, refreshProjectHealth: (path) => asked.push(path),
    buildSaveSummary: async () => { if (lateChange) fns.deferWatchedChange() }, addLockRecoveryAction: nothing,
    notSentText: nothing, hasAnalyses: nothing, clearBlurRun: nothing, untrackRun: nothing, syncAttentionRowGating: nothing,
    updateSaveButtonState: nothing, syncShown: () => false, checkServer: nothing, recheckView: nothing
  })
  state.statusLook = 'an older look'
  await fns.runWorkflowCommand(command, { projectPath: '/p' }, null, undefined, options)
  return { looks, lists, asked, state }
}

test('a command that worked looks once, and still redraws the file list', async () => {
  const { looks, lists } = await run()
  assert.deepEqual({ looks, lists }, { looks: ['/p'], lists: ['/p'] })
})

test('a command that failed looks once', async () => {
  assert.deepEqual((await run({ result: { ok: false } })).looks, ['/p'])
})

test('what the watcher saw is still looked at when the command did not look itself', async () => {
  assert.deepEqual((await run({ options: { skipBackgroundRefresh: true } })).looks, ['/p'])
  assert.deepEqual((await run({ throws: true })).looks, ['/p'])
})

test('a command on another folder does not stand in for the open project', async () => {
  assert.deepEqual((await run({ openProject: '/other' })).looks, ['/p', '/other'])
})

test('a change seen after the command looked is looked at again', async () => {
  assert.deepEqual((await run({ command: 'save', lateChange: true })).looks, ['/p', '/p'])
})

test('Save reads the files left behind from the look the command already started', async () => {
  const { state } = await run({ command: 'save' })
  assert.deepEqual(await state.statusLook, { projectPath: '/p' })
  const save = appFunctionSource('saveProject')
  const afterSave = save.slice(save.indexOf("runWorkflowCommand('save'"))
  assert.match(afterSave, /const afterSave = await state\.statusLook/)
  assert.doesNotMatch(afterSave, /WorkingTreeStatus\(/)
})

test('a command whose project was left refreshes nothing of it', async () => {
  for (const result of [{ ok: true }, { ok: false, cancelled: true }]) {
    const { looks, asked } = await run({ result, switchTo: '/other' })
    assert.deepEqual({ looks, asked }, { looks: [], asked: [] })
  }
})

test('a Save of a project that was left does not reuse an older look', async () => {
  const { state } = await run({ command: 'save', switchTo: '/other' })
  assert.equal(state.statusLook, null)
})
