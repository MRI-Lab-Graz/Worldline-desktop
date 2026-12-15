// What the analysis:* handlers do once main.js has checked that the folder is an opened one. Everything else the
// page sends is checked here, and the page never names a folder to create.
import * as analysis from '../datalad/analysis.js'
import * as folders from '../datalad/analysis-folder.js'
import { rawDataClosed } from '../datalad/closed-raw.js'
import { cleanPath } from './trust-gate.js'

const MAX_NAME = 200
const NOT_HERE = { ok: false, reason: 'This folder is for one analysis. Open the raw data folder first.' }

function assertBranch(name) {
  if (typeof name !== 'string' || name.length > MAX_NAME || !analysis.isAnalysisBranchName(name)) {
    throw new Error('This is not a usable name. Leave out spaces and special characters like : ? *')
  }
}

function assertRunId(runId) {
  if (runId !== undefined && typeof runId !== 'string') {
    throw new Error('Invalid run.')
  }
}

export function createAnalysisActions({ adapter, trustGate, confirm, run, lib = { ...analysis, ...folders } }) {
  const { runner } = adapter
  // A folder the app made for an analysis. Cannot tell: yes.
  const inAnalysisFolder = async (path) =>
    (await runner.run('git', ['-C', path, 'config', '--local', '--get', 'worldline.rawfolder'])).exitCode !== 1

  return {
    async info(path) {
      // `closed` is for the banner only: the guards read the info without it.
      return {
        ...(await lib.analysisInfo(runner, path)),
        closed: await rawDataClosed(runner, path).catch(() => false),
        inAnalysisFolder: await inAnalysisFolder(path)
      }
    },

    async start(path, name) {
      assertBranch(name)
      return (await inAnalysisFolder(path)) ? NOT_HERE : lib.startAnalysis(runner, path, { name })
    },

    async mark(path, branch, on) {
      assertBranch(branch)
      if (typeof on !== 'boolean') {
        throw new Error('The switch must be on or off.')
      }
      if (await inAnalysisFolder(path)) {
        return NOT_HERE
      }
      const result = await lib.setAnalysisMark(runner, path, { branch, on })
      // A folder made for this analysis earlier does not get the new mark: the page must not say otherwise.
      return on && result.ok && (await lib.planAnalysisFolder(runner, path, branch)).state === 'ready'
        ? { ...result, folderExists: true }
        : result
    },

    // "Raw data" in an analysis folder. The page names no folder: it is the one this folder was made from, and it
    // passes the same trust check as any folder that is opened.
    async openRaw(event, path) {
      await trustGate().require(path, { event })
      return lib.findRawFolder(runner, path, (raw) => trustGate().require(raw, { event }))
    },

    // Opens the analysis in its own folder, making it first if need be.
    async open(event, path, branch, runId) {
      assertBranch(branch)
      assertRunId(runId)
      if (await inAnalysisFolder(path)) {
        return NOT_HERE
      }
      const plan = await lib.planAnalysisFolder(runner, path, branch)
      if (plan.state === 'new') {
        const confirmed = await confirm(event, {
          title: 'Open this analysis?',
          message: `Create ${cleanPath(plan.path)}?`,
          detail: 'The analysis gets a folder of its own next to the raw data. Nothing is sent, and data files are downloaded only when you ask.',
          confirmLabel: 'Create folder'
        })
        if (!confirmed) {
          return { ok: false, cancelled: true }
        }
      }
      return run(event, runId, async (runOptions) => {
        // The copy may download from the addresses of this project: look at it again first.
        await trustGate().require(path, { event })
        const result = await lib.createAnalysisFolder(adapter, path, branch, runOptions)
        if (result.ok) {
          // Only a folder made just now is the app's own work; one that was there is checked like any other.
          if (result.created === true) {
            trustGate().createdByApp(result.path)
          } else {
            await trustGate().require(result.path, { event })
          }
        }
        return result
      })
    },

    async getRaw(event, path, runId) {
      assertRunId(runId)
      return run(event, runId, async (runOptions) => {
        await trustGate().require(path, { event })
        return lib.getNewRawData(adapter, path, runOptions)
      })
    }
  }
}
