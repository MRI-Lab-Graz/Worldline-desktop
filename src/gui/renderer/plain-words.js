// Researcher words for Git terms. Pure; app.js does the drawing.

const LABELS = { untracked: 'New', added: 'New', deleted: 'Deleted', renamed: 'Renamed' }

export function changeLabel(entry) {
  if (entry?.conflicted || entry?.status === 'conflict') return 'Both changed: you decide'
  return LABELS[entry?.status] ?? 'Changed'
}

export const historyText = (subject) => String(subject ?? '').replace(/^\[DATALAD\] (.)/, (_, c) => c.toUpperCase())

export function mergeChoiceLabels({ ours, theirs }) {
  return {
    keepOurs: `Keep the version on ${ours || 'this branch'}`,
    keepTheirs: `Keep the version from ${theirs || 'the other branch'}`
  }
}
