// Calls show() only for a step that is still running after delayMs, so quick steps do not flash. Returns done(), which
// cancels that, or runs whatever show() returned to take it back.
export function afterDelay(show, delayMs = 500) {
  let hide
  const timer = setTimeout(() => {
    hide = show()
  }, delayMs)
  return () => {
    clearTimeout(timer)
    hide?.()
    hide = undefined
  }
}
