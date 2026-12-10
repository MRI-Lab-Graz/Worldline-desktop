// Pure logic behind the Merge controls and the merge banner. DOM wiring is in app.js.
import { mergeChoiceLabels } from './plain-words.js'

// git-annex's own "adjusted/<branch>(unlocked)" branches (Windows) are internal; merging one is never what is meant.
const ADJUSTED = /^adjusted\/(.+)\(\w+\)$/

// The name the researcher knows: adjusted/main(unlocked) is just main.
const plainBranch = (name) => (name ? (ADJUSTED.exec(name)?.[1] ?? name) : name)

// On an adjusted branch the branch underneath is the same work: merging it in would do nothing.
export function mergeCandidates(branches, currentBranch) {
  const base = ADJUSTED.exec(currentBranch ?? '')?.[1]
  return branches.filter((branch) => branch !== currentBranch && branch !== base && !ADJUSTED.test(branch))
}

// A refresh rebuilds the picker; keep what the user chose unless it is gone.
export function mergeSelection(candidates, previous) {
  return candidates.includes(previous) ? previous : (candidates[0] ?? '')
}

// Why a merge cannot start right now, in researcher language, or null. Untracked files do not count: git itself
// refuses (and names them) only when one would be overwritten.
export function mergeBlockReason({ branchName, currentBranch, detachedHead, snapshot }) {
  if (detachedHead || !currentBranch) {
    return 'Switch to a branch before merging.'
  }
  if (!branchName) {
    return 'Pick the branch to merge in first.'
  }
  if (snapshot?.mergeInProgress) {
    return 'Finish or cancel the current merge first.'
  }
  if (snapshot && snapshot.stagedCount + snapshot.unstagedCount > 0) {
    return 'Save your changes first, then merge.'
  }
  return null
}

export function mergeBannerModel(snapshot, currentBranch) {
  if (!snapshot?.mergeInProgress) {
    return { visible: false }
  }
  const ours = plainBranch(currentBranch)
  const theirs = plainBranch(snapshot.mergeBranch)
  const { keepOurs, keepTheirs } = mergeChoiceLabels({ ours, theirs })
  const conflicted = snapshot.conflicts ?? []
  return {
    visible: true,
    title: `Merging ${theirs ?? 'the other branch'} into ${ours ?? 'this branch'}`,
    summary:
      conflicted.length === 0
        ? 'Everything is decided. Finish the merge to save it.'
        : `${conflicted.length} file${conflicted.length === 1 ? '' : 's'} to decide`,
    canFinish: conflicted.length === 0,
    conflicts: conflicted.map((file) => ({
      path: file.path,
      oursLabel: file.sides?.ours === false ? 'Keep it deleted' : keepOurs,
      theirsLabel: file.sides?.theirs === false ? 'Keep it deleted' : keepTheirs
    }))
  }
}

// Electron wraps a main-process error as "Error invoking remote method '<channel>': Error: <message>".
export function friendlyIpcError(error) {
  const message = String(error?.message ?? error ?? '').replace(/^Error invoking remote method '[^']*': (Error: )?/, '')
  return message || 'Could not resolve that file.'
}
