// Create Project asks for a parent folder and a project name; the project lives at location/name.
// The name must stay one path segment so it cannot escape the chosen location.
export function joinProjectPath(location, name) {
  const parent = location.trim()
  const leaf = name.trim()
  if (!parent) return { error: 'Choose a location first.' }
  if (!leaf) return { error: 'Enter a project name.' }
  if (leaf === '.' || leaf === '..' || /[\\/]/.test(leaf)) {
    return { error: 'The project name cannot contain slashes or be . or ..' }
  }
  const sep = parent.includes('\\') && !parent.includes('/') ? '\\' : '/'
  return { path: parent.endsWith(sep) ? parent + leaf : parent + sep + leaf }
}

// candidate is inspectBidsCandidate's answer for the folder. mode: 'new', 'existing' (use a study folder as it is) or
// 'remote'. Only 'existing' ever takes over a folder with files in it.
export function existingFolderProblem(candidate, { mode }) {
  if (mode === 'existing') {
    if (!candidate) return 'Could not look into this folder. Try again.'
    if (!candidate.exists) return 'There is no folder at this place.'
    if (!candidate.isDirectory) return 'This is not a folder that can be read.'
    if (candidate.isEmpty) return 'This folder is empty. Choose “Start a new, empty project” instead.'
    if (candidate.isRepository) return 'This folder already uses Git or DataLad. Open it under Open Project instead.'
    return ''
  }
  if (!candidate?.exists || candidate.isEmpty) return ''
  const next = mode === 'new' ? 'To use that folder, choose “Use a study folder I already have”.' : 'Choose a different name.'
  return `A folder with this name already exists in the location and is not empty. ${next}`
}

const subjectFolders = (n) => `${n} subject folder${n === 1 ? '' : 's'}`

export function describeFoundStudy({ study, subjects }) {
  if (study === 'prism') return 'Found: a PRISM study.'
  if (study === 'bids') return `Found: a BIDS study${subjects ? `, ${subjectFolders(subjects)}` : ''}.`
  if (!subjects) return 'Found: an ordinary folder. It becomes a project as it is.'
  return `Found: an ordinary folder with ${subjectFolders(subjects)}. It becomes a project as it is. If this is a BIDS study, tick the box below.`
}

// The person chose BIDS or PRISM, so a marker that could not be written is said, with the reason (no IPC prefix).
export function markerFailedNote(kind, error) {
  const reason = String(error?.message ?? error ?? '').replace(/^Error invoking remote method '[^']*': (Error: )?/, '').replace(/\.$/, '')
  return `The project was made, but it could not be marked as a ${kind === 'prism' ? 'PRISM' : 'BIDS'} study${reason ? `: ${reason}` : ''}. Try again or ask for help.`
}

// Folder names alone make nothing a BIDS study: with sub-… folders and no BIDS version, the person is asked.
export const asksIfBids = (candidate) => Boolean(candidate?.study === 'plain' && candidate.subjects > 0 && !candidate.isRepository)
