// After a command the window looks for changes once. What the watcher saw while the command ran is covered by the look
// that starts after it.
import test from 'node:test'
import assert from 'node:assert/strict'
import { loadAppFunctions } from './helpers-app-fns.js'

async function run({ result = { ok: true }, throws = false, options = {}, openProject = '/p', command = 'update', lateChange = false } = {}) {
  const looks = []
  const lists = []
  const state = { pendingCommands: new Set(), watchRefreshPending: false, rootProjectPath: openProject, fileBrowserProject: openProject }
  const nothing = () => {}
  const fns = loadAppFunctions(['runWorkflowCommand', 'deferWatchedChange'], {
    state, elements: { commandOutput: {} }, BLUR_TEXT: {}, BUSY_LABEL_FILE_COUNT_THRESHOLD: 20,
    api: {
      runCommand: async () => {
        fns.deferWatchedChange() // files changed while it ran
        if (throws) throw new Error('boom')
        return result
      }
    },
    refreshWorkingTreeStatus: async (path) => { looks.push(path) }, refreshFileBrowser: async (path) => { lists.push(path) },
    shouldBlockForIdentity: () => false, createRunId: () => 'run-1', actionLabel: (name) => name, renderCommandResult: () => '',
    cancelledResult: nothing, refreshGitIdentity: nothing, identityMissingResult: nothing, openIdentityDialog: nothing,
    setLastActionState: nothing, syncDisconnectGating: nothing, trackRun: nothing, setButtonBusy: nothing, setBlurRun: nothing,
    blurWhileSlow: nothing, refreshValidity: nothing, refreshPrismInspect: nothing, refreshLastCommitMeta: nothing,
    refreshBranchList: nothing, refreshProjectHealth: nothing,
    buildSaveSummary: async () => { if (lateChange) fns.deferWatchedChange() }, addLockRecoveryAction: nothing,
    notSentText: nothing, hasAnalyses: nothing, clearBlurRun: nothing, untrackRun: nothing, syncAttentionRowGating: nothing,
    updateSaveButtonState: nothing, syncShown: () => false, checkServer: nothing, recheckView: nothing
  })
  await fns.runWorkflowCommand(command, { projectPath: '/p' }, null, undefined, options)
  return { looks, lists }
}

test('a command that worked looks once, and still redraws the file list', async () => {
  assert.deepEqual(await run(), { looks: ['/p'], lists: ['/p'] })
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
