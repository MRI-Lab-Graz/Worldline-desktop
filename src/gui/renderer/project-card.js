// Plain words for the project card. Pure: strings only, the page renders them with textContent (never innerHTML).

import { ADJUSTED_BRANCH_PATTERN } from '../../datalad/branch-pattern.js'
import { displayName } from './analysis-view.js'

const SUBJECT = /^sub-[A-Za-z0-9._-]+$/
const plural = (n, one, many) => (n === 1 ? one : many)

// `datasets` = the app's list of datasets ({ relativePath }); '.' is the project itself.
export function moreProblemsLine(errorCount, listedCount) {
  const more = errorCount - listedCount
  if (!Number.isSafeInteger(errorCount) || !(more > 0)) return null
  return `... and ${more} more ${plural(more, 'problem', 'problems')} not shown here`
}

export function describeFolders(datasets, { bidsLike }) {
  const nested = (Array.isArray(datasets) ? datasets : []).map((d) => d?.relativePath).filter((p) => typeof p === 'string' && p !== '.')
  if (nested.length === 0) return ''
  const top = nested.filter((p) => !p.includes('/') && !p.includes('\\'))
  const subjects = bidsLike ? top.filter((p) => SUBJECT.test(p)) : []
  const others = top.filter((p) => !subjects.includes(p))
  if (subjects.length === 0) {
    const named = bidsLike && others.length === nested.length && others.length === 1 ? `: ${others[0]}` : ''
    return `Contains ${nested.length} separately tracked ${plural(nested.length, 'folder', 'folders')}${named}`
  }
  const head =
    subjects.length === 1 ? '1 subject folder, tracked on its own' : `${subjects.length} subject folders, each tracked on its own`
  if (others.length === 0) return head
  const shown = others.slice(0, 3).join(', ')
  const more = others.length > 3 ? ` and ${others.length - 3} more` : ''
  return `${head}. Also on their own: ${shown}${more}`
}

// A project shows ONE kind: flat, BIDS or PRISM. PRISM is a BIDS dataset with extras, so it shows only the PRISM badge.
// Display only: whether the project counts as BIDS elsewhere (Choose data, Raw data, Save) is decided by the callers.
export function projectKind({ isBids, prism } = {}) {
  if (prism?.kind === 'prism') return 'prism'
  return isBids ? 'bids' : 'flat'
}

export function badgeVisibility(kind) {
  return { bids: kind === 'bids', prism: kind === 'prism' }
}

// Only a plain Git folder (no data on demand) or an unknown one needs a badge; a DataLad project is the normal case.
export function describeTypeBadge(classification) {
  if (classification === 'git') {
    return { text: 'Git', hidden: false, className: 'badge-git', title: 'Plain Git: saves and history work, but there is no data on demand. DataLad is not set up in this folder.' }
  }
  if (classification === 'dataset') return { text: 'DataLad', hidden: true, className: 'badge-dataset' }
  if (classification === 'superdataset') return { text: 'DataLad', hidden: true, className: 'badge-superdataset' }
  return { text: 'Unknown', hidden: false, className: 'badge-unknown' }
}

// One badge per name (PRISM / BIDS). A PRISM project is checked as a whole; the one visible badge shows that result.
// Anything that is not an exact, known verdict reads as "not checked", never as valid.
// studyVersion (the PRISM version written in the study) is said apart: next to "valid" it reads as the validator's own.
export function describeValidity({ studyVersion, ...rest }) {
  const out = verdictText(rest)
  return studyVersion ? { ...out, title: `${out.title} This study was made with PRISM ${studyVersion}.`.trim() } : out
}

function verdictText({ label, check }) {
  const verdict = check && typeof check === 'object' ? check.verdict : undefined
  const by = check?.validatorVersion ?? 'the validator'
  if (verdict === 'valid') return { text: `${label} ✓ valid`, tone: 'ok', title: `Checked with ${by}: no problems found.` }
  if (verdict === 'invalid') {
    const n = Number.isSafeInteger(check.errorCount) ? check.errorCount : 0
    return { text: n > 0 ? `${label} ✗ ${n} ${plural(n, 'problem', 'problems')}` : `${label} ✗ not valid`, tone: 'bad', title: `Checked with ${by}. Click to see what to fix.` }
  }
  if (verdict === 'checking') return { text: `${label} · checking…`, tone: 'wait', title: 'Checking your data. You can keep working.' }
  if (verdict === 'unchecked') {
    const missing = check.reason === 'validator-missing'
    return {
      text: `${label} · not checked`,
      tone: 'unknown',
      title: missing ? 'The check needs a one-time install: open Setup and click Install under PRISM Validator.' : 'The check could not run. Use Check again.'
    }
  }
  return { text: label, tone: 'unknown', title: '' }
}

// What the changed files looked like when the check ran: if it differs later, the result is old.
export function changeSignature(files) {
  return (Array.isArray(files) ? files : []).map((f) => `${f?.status}:${f?.path}`).sort().join('\n')
}

// The validator reports only at the end, so there is no percentage: a running clock shows the app has not hung.
export function checkingElapsedText(ms) {
  const s = Math.floor(ms / 1000)
  return `Still working: ${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}. A large dataset can take a few minutes.`
}

// A send that left nested folders behind: which ones, why, and what to do.
export function notSentText(folders, { hasAnalyses = false } = {}) {
  const names = folders.slice(0, 5).join(', ') + (folders.length > 5 ? ` and ${folders.length - 5} more` : '')
  const one = folders.length === 1
  if (hasAnalyses && folders.every((folder) => /^derivatives(\/|$)/i.test(folder))) {
    return `Not sent: ${names}. ${one ? 'It does' : 'They do'} not belong in the raw data. Everything else was sent.`
  }
  const it = one ? 'it' : 'them'
  return `Not sent: ${names}. The server has no place for ${it} yet, so ${folders.length === 1 ? 'it is' : 'they are'} only on this computer. Everything else was sent. Sending again will not change this: ask the person who looks after the server to add ${it}.`
}

// The validity box inside the Save area. null = nothing to show (not a BIDS/PRISM project, or no result yet).
// Nothing here ever holds Save back: invalid data is saved, and only Send waits for it to be fixed.
export function describeSaveValidity({ check, stale }) {
  const verdict = check && typeof check === 'object' ? check.verdict : undefined
  if (!['valid', 'invalid', 'checking', 'unchecked'].includes(verdict)) return null
  const names = check.kind === 'prism' ? 'PRISM and BIDS' : 'BIDS'
  const old = ' Files changed since: press Check again.'
  if (verdict === 'checking') return { text: 'Checking your data…', tone: 'wait' }
  if (verdict === 'unchecked') {
    const missing = check.reason === 'validator-missing'
    return { text: missing ? 'Not checked: the check needs a one-time install (Setup, PRISM Validator).' : 'The check could not run. Press Check again.', tone: 'unknown' }
  }
  if (verdict === 'valid') {
    return stale
      ? { text: `No problems when last checked.${old}`, tone: 'unknown' }
      : { text: `✓ ${names}: no problems found.`, tone: 'ok' }
  }
  const n = Number.isSafeInteger(check.errorCount) ? check.errorCount : 0
  const what = n > 0 ? `${n} ${plural(n, 'problem', 'problems')}` : 'Not valid'
  if (stale) return { text: `✗ ${what} when last checked.${old}`, tone: 'bad' }
  return { text: `✗ Not valid yet${n > 0 ? ` (${what})` : ''}. You can still save; Send waits until it is fixed.`, tone: 'bad' }
}

// What Send shares: only the branch that is open. Other branches stay here. The app calls them branches
// (Branch panel, "Switch To Branch"). Windows keeps an internal copy "adjusted/main(unlocked)": the same work, never listed.
const NAMES_SHOWN = 3
export function describeSyncScope({ currentBranch, localBranches, kind }) {
  if (!currentBranch) return ''
  const base = ADJUSTED_BRANCH_PATTERN.exec(currentBranch)?.[1] ?? currentBranch
  const others = [...new Set(localBranches ?? [])].filter((b) => b !== base && b !== currentBranch && b !== 'git-annex' && !ADJUSTED_BRANCH_PATTERN.test(b) && !b.startsWith('synced/'))
  const parts = []
  if (others.length > 0) {
    const shown = others.slice(0, NAMES_SHOWN).map(displayName)
    const more = others.length - shown.length
    parts.push(`Send shares the branch you are on: ${displayName(base)}.`)
    parts.push(others.length === 1
      ? `Your other branch ${shown[0]} stays on this computer.`
      : `Your other branches stay on this computer: ${more > 0 ? `${shown.join(', ')} and ${more} more` : shown.join(', ')}.`)
  }
  if (kind === 'bids' || kind === 'prism') parts.push(`Only data that passes the ${kind === 'bids' ? 'BIDS' : 'PRISM'} check is sent.`)
  return parts.join(' ')
}

// The Save button names what it does: BIDS/PRISM data is checked first, and with a server connected it can be sent too.
export function saveButtonLabels({ kind, hasRemote }) {
  const checked = kind === 'bids' || kind === 'prism'
  if (!hasRemote) return { main: checked ? 'Validate and save' : 'Save this step', secondary: null }
  return checked
    ? { main: 'Validate, save and send', secondary: 'Validate and save on this computer only' }
    : { main: 'Save and send', secondary: 'Save on this computer only' }
}
