// The newest lines of the command log, as the text to show.
export function appendLog(kept, added, max = 6000) {
  kept.push(...added)
  if (kept.length > max) kept.splice(0, kept.length - max)
  return kept.join('\n')
}
