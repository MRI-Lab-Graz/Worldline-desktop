// Pure logic behind the analysis parts of the Branches panel. DOM wiring is in app.js. Branch names come from
// downloaded projects: untrusted.
const ADJUSTED = /^adjusted\/(.+)\(\w+\)$/
const underneath = (name) => ADJUSTED.exec(name)?.[1] ?? name

// For showing only: no characters that hide or reorder text.
export const displayName = (name) => String(name).replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '')

export function branchRows(info) {
  const locked = Boolean(info?.inAnalysisFolder)
  return (info?.branches ?? [])
    .filter(({ name }) => name !== 'git-annex' && !ADJUSTED.test(name))
    .map(({ name, kind }) => {
      const open = name === info.current
      const analysis = kind === 'analysis'
      const what = kind === 'raw' ? 'Raw data' : analysis ? 'Analysis' : info.rawBranch ? 'Other branch' : 'Branch'
      return {
        name,
        label: displayName(name),
        what: open ? `${what}, open now` : what,
        switchState: locked || kind === 'raw' ? 'disabled' : analysis ? 'on' : 'off',
        action: locked ? null : analysis ? 'Open' : open ? null : 'Switch'
      }
    })
}

// For "Switch To Branch" and "Merge Into Current Branch". Only what is shown: the main process refuses either way.
export function branchesToOffer(names, info) {
  if (info?.inAnalysisFolder) return []
  return names.filter((name) => !info?.analyses.includes(underneath(name)))
}

export const newAnalysisProblem = (name) =>
  ['', 'analysis/'].includes(name.trim()) ? 'Type a name for the analysis, for example analysis/freesurfer.' : null

// Send sends the open branch only, and a mark can only be switched on a branch that is not open.
export const markedText = (on) =>
  on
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
