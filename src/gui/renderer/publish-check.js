// The "before you publish" list, in plain words, from what the app already knows. Pure data: app.js shows it with
// textContent only. Whatever could not be told is never ok; items that do not apply to this project are left out.
const plural = (n, one, many) => `${n} ${n === 1 ? one : many}`
const known = (n) => Number.isFinite(n)

/**
 * @param {{ unsaved?: number|null, hasUpstream?: boolean, ahead?: number|null, kind?: 'flat'|'bids'|'prism', check?: { verdict?: string }|null,
 *   versions?: number|null, description?: { License?: unknown, Authors?: unknown }|null } | null | undefined} health
 * description: the parsed dataset_description.json, or null when that file is not there (then no license item).
 * @returns {Array<{ id: 'saved'|'sent'|'valid'|'version'|'license', ok: boolean, text: string }>}
 */
export function publishChecklist(health) {
  const { unsaved, hasUpstream, ahead, notThere, kind, check, versions, description } = health ?? {}
  const item = (id, ok, text) => ({ id, ok, text })
  const list = [
    unsaved === 0
      ? item('saved', true, 'Everything is saved.')
      : item('saved', false, known(unsaved) ? `${plural(unsaved, 'change is', 'changes are')} not saved yet. Save first.` : 'Not checked yet whether everything is saved.'),
    !hasUpstream
      ? item('sent', false, 'No remote is connected, so nothing can be sent yet.')
      : ahead === 0 && notThere?.length > 0
        ? item('sent', false, `${plural(notThere.length, 'folder is', 'folders are')} only on this computer.`)
        : ahead === 0
        ? item('sent', true, 'Your saves are sent to the remote.')
        : item('sent', false, known(ahead) ? `${plural(ahead, 'save is', 'saves are')} not sent yet. Use Send my saves.` : 'Not checked yet whether everything is sent.')
  ]
  if (kind === 'bids' || kind === 'prism') {
    const verdict = check?.verdict
    list.push(
      verdict === 'valid'
        ? item('valid', true, 'The data check found no problems.')
        : item('valid', false, verdict === 'invalid' ? 'The data check found problems. Fix them on the Save tab.' : 'The data has not been checked yet.')
    )
  }
  list.push(
    known(versions) && versions > 0
      ? item('version', true, 'A version is marked, so a paper can name this exact state.')
      : item('version', false, 'No version is marked yet. Mark one in History so a paper can name this exact state.')
  )
  if (description?.unreadable === true) {
    list.push(item('license', false, 'Could not read dataset_description.json. Check that it is valid JSON.'))
  } else if (description && typeof description === 'object') {
    const license = typeof description.License === 'string' && description.License.trim() !== ''
    const authors = Array.isArray(description.Authors) && description.Authors.some((a) => typeof a === 'string' && a.trim() !== '')
    list.push(
      license && authors
        ? item('license', true, 'The license and the authors are named.')
        : item('license', false, `${license ? '' : 'No license is named. '}${authors ? '' : 'No authors are named. '}Add them to dataset_description.json.`.trim())
    )
  }
  return list
}
