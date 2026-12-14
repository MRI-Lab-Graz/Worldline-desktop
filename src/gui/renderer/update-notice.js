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
  } else if (validator?.status === 'retry' && validator.to) {
    // Tried again next start, so no start screen strip; but Setup must not just say "Ready" with the old version.
    lines.push({ text: `Could not update prism-validator to ${validator.to}: ${validator.reason}`, setupOnly: true })
  }
  for (const n of status.notices ?? []) {
    lines.push({ text: n.message, skip: { tool: n.tool, version: n.latest } })
  }
  const result = refreshEnv ? { lines, refreshEnv } : { lines }
  return result
}
