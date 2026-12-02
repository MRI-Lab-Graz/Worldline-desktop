// Turns the update status from the main process into plain lines for the notice strip.
// Pure: text only, rendered later with textContent (never innerHTML).
export function describeUpdates(status) {
  if (!status || status.disabled) return { lines: [] }
  const lines = []
  const validator = status.validator
  const refreshEnv = validator?.status === 'updated' // the Setup status line still shows the old version
  if (refreshEnv) {
    lines.push({ text: `prism-validator was updated from ${validator.from} to ${validator.to}.` })
  } else if (validator?.status === 'failed') {
    lines.push({ text: 'prism-validator has a newer version that could not be installed. The current one keeps working.' })
  }
  for (const n of status.notices ?? []) {
    lines.push({ text: n.message, skip: { tool: n.tool, version: n.latest } })
  }
  const result = refreshEnv ? { lines, refreshEnv } : { lines }
  if (status.waiting) result.waiting = 'Waiting for the data check to finish, then the new version is put in…'
  // A newer release that is still waiting out the cooldown: the Setup card offers "Update now". Plain version numbers only.
  if (validator?.status === 'current' && typeof validator.newer === 'string' && /^\d+(\.\d+)*$/.test(validator.newer)) {
    result.validatorNewer = validator.newer
  }
  return result
}

// What to say after "Update now"; '' when there is nothing to add.
export function updateNowMessage(result) {
  if (result?.status === 'updated' || result?.status === 'cancelled') return ''
  if (result?.busy === 'check') return 'A data check was still running, so the validator was not changed. When it is finished, click Update now again.'
  if (result?.status === 'deferred') return 'Another update or install is running. Please try again in a minute.'
  if (result?.status === 'current' && result.newer) return `An even newer version (${result.newer}) came out meanwhile. Check it above and click Update now again if you want it.`
  return result?.reason ?? 'The update did not work, so the current version stays.'
}
