// Pure logic behind the analysis parts of the Branches panel. DOM wiring is in app.js. Branch names come from
// downloaded projects: untrusted.
import { ADJUSTED_BRANCH_PATTERN } from '../../datalad/branch-pattern.js'

const underneath = (name) => ADJUSTED_BRANCH_PATTERN.exec(name)?.[1] ?? name

// For showing only: no characters that hide or reorder text.
export const displayName = (name) => String(name).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')

// BIDS and PRISM call the analysis side derivatives; a flat project has no raw data folder to point at: its main
// branch is the original.
export const viewWords = (dataset) => dataset ? { raw: 'Raw data', analysis: 'Derivatives' } : { raw: 'Original', analysis: 'Analysis' }

export function branchRows(info, { dataset = false } = {}) {
  const words = viewWords(dataset)
  const locked = Boolean(info?.inAnalysisFolder)
  return (info?.branches ?? [])
    .filter(({ name }) => name !== 'git-annex' && !ADJUSTED_BRANCH_PATTERN.test(name))
    .map(({ name, kind }) => {
      const open = name === info.current
      const analysis = kind === 'analysis'
      const what = kind === 'raw' ? words.raw : analysis ? words.analysis : info.rawBranch ? 'Other branch' : 'Branch'
      // The mark of a branch that is open cannot be switched: say what to do instead.
      const stays = !locked && open && kind !== 'raw'
      return {
        name,
        label: displayName(name),
        what: open ? `${what}, open now` : what,
        switchState: locked || stays || kind === 'raw' ? 'disabled' : analysis ? 'on' : 'off',
        action: locked ? null : analysis ? 'Open' : open ? null : 'Switch',
        ...(stays && { switchNote: `To change this, switch to ${info.rawBranch ? (dataset ? 'the raw data' : 'the original') : 'another branch'} first.` })
      }
    })
}

// What the card, the line at the top and the Save area say. mode: the colour of the window. 'unknown' whenever it
// is not certain: it must never look like raw data or like an analysis. rawGoes: what the Raw data button has to do
// ('folder': open the raw data folder, 'switch': switch this folder to the raw data branch; null: already there).
// dataset: a BIDS or PRISM project, where analyses are expected (derivatives).
export function describeView(info, { dataset = false } = {}) {
  const analyses = info?.analyses ?? []
  // Any other project without an analysis looks as it always did, and is only told that it can have one (offer).
  if (!info || !(info.failed || info.kind === 'unknown' || info.inAnalysisFolder || analyses.length > 0 || dataset || info.closed)) {
    return { show: false, mode: null, banner: '', saveLabel: '', choices: [], chosen: null, rawGoes: null, offer: Boolean(info) }
  }
  const current = displayName(info.current ?? '')
  const words = viewWords(dataset)
  const rawText = dataset ? 'raw data' : 'the original'
  const anText = dataset ? 'derivatives' : 'an analysis'
  const back = info.inAnalysisFolder ? 'folder' : info.rawBranch && info.current !== info.rawBranch ? 'switch' : null
  const view = (mode, banner, saveLabel, rawGoes, chosen = null) =>
    ({ show: true, mode, banner, saveLabel, choices: analyses, chosen, rawGoes })
  const unsure = (banner) => view('unknown', banner, 'Worldline cannot tell where this save goes: read the line at the top first.', back)

  if (info.failed || info.kind === 'unknown') {
    return unsure(`Worldline cannot tell whether this is ${rawText} or ${anText}.${info.reason ? ` ${displayName(info.reason)}` : ''}`)
  }
  if (info.inAnalysisFolder) {
    return info.kind === 'analysis'
      ? view('analysis', `You are working on ${dataset ? 'derivatives' : 'analysis'}: ${current}`, '', back, info.current)
      : unsure(`This folder was made for ${anText}, but Worldline cannot tell it is on that now${current && ` (it is on ${current})`}. Choose ${words.raw} to leave it.`)
  }
  if (info.kind === 'analysis') {
    return unsure(`This is the ${dataset ? 'raw data' : 'original'} folder, but it is on ${anText}: ${current}. Worldline cannot tell what is in it. Choose ${words.raw} to switch back.`)
  }
  const banner = (info.kind === 'other' ? `You are working on ${rawText} (branch: ${current})` : `You are working on ${rawText}`) +
    (info.closed ? '. The raw data is closed: subject data cannot be changed.' : '')
  return view('raw', banner, '', back)
}

// The name offered for a new analysis. BIDS and PRISM call that folder derivatives; one with that name only once.
export const proposedName = (info, datasetProject) =>
  datasetProject && !info?.branches?.some(({ name }) => /^derivatives(\/|$)/i.test(name)) ? 'derivatives' : 'analysis/'

// For "Switch To Branch" and "Merge Into Current Branch". Only what is shown: the main process refuses either way.
export function branchesToOffer(names, info) {
  if (info?.inAnalysisFolder) return []
  return names.filter((name) => !info?.analyses.includes(underneath(name)))
}

export const newAnalysisProblem = (name) =>
  ['', 'analysis/'].includes(name.trim()) ? 'Type a name for the analysis, for example analysis/freesurfer.' : null

// Send sends the open branch only, and a mark can only be switched on a branch that is not open.
// folderExists: the analysis folder was made earlier, and a mark switched on here does not reach it.
export const markedText = (on, folderExists) =>
  on && folderExists
    ? 'Marked, on this computer. The folder already made for this analysis does not get this change: Send my saves from there only sends what that folder has.'
    : on
    ? 'Marked. Send my saves only sends the branch that is open: for others to see the mark, open this analysis and send from there.'
    : 'Mark removed, only on this computer: Send my saves only sends the branch that is open, so others still see this as an analysis.'

export const markConfirmText = (name) =>
  `Stop treating "${displayName(name)}" as an analysis?\n\n` +
  'Its results still can never be merged into the raw data. Others keep seeing it as an analysis: ' +
  'Send my saves only sends the branch that is open, so this change stays on this computer.'

// In an analysis, a conflict with new raw data can only be finished with the raw data's version.
export function rawDataBanner(model, snapshot, info) {
  if (!model.visible || !info?.inAnalysisFolder || snapshot.mergeBranch !== `origin/${info.rawBranch}`) return model
  return {
    ...model,
    rawOnly: true,
    summary: model.canFinish
      ? model.summary
      : `${model.summary}. Only the raw data's version can be kept. To keep yours too: Cancel Merge, rename your files, save, then choose Get new raw data again.`,
    conflicts: model.conflicts.map((file) => ({
      ...file,
      theirsLabel: file.theirsLabel === 'Keep it deleted' ? file.theirsLabel : "Keep the raw data's version"
    }))
  }
}
