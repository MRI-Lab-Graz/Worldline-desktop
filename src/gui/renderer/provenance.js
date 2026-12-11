// Words for "How was this file made?" and "Copy citation text". Pure; app.js shows them.
import { displayName } from './analysis-view.js' // drops characters that hide or reorder text: names come from the project

// Never a remote, share or address: it goes into a paper.
export function citationText({ title, version, saveId, timestamp }) {
  const date = new Date(timestamp * 1000).toLocaleDateString('en-GB', { day: 'numeric', month: 'long', year: 'numeric' })
  return `${displayName(title)}, version ${displayName(version)}, save ID ${displayName(saveId)}, ${date}.`
}

export function originNote(file, recordedRun) {
  if (!file) return ''
  return recordedRun
    ? `The last save that changed ${displayName(file)} was a recorded run:`
    : `${displayName(file)} was last saved by hand, not made by a recorded command.`
}
