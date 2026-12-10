// Keyboard movement inside a role="tablist": arrows step to the next or
// previous visible tab (wrapping), Home/End jump to the ends.
// Returns the new index, or -1 when the key is not a tab-movement key.

/**
 * @param {number} current
 * @param {string} key
 * @param {boolean[]} hidden one entry per tab
 */
export function nextTabIndex(current, key, hidden) {
  const visible = hidden.flatMap((isHidden, index) => (isHidden ? [] : [index]))
  if (visible.length === 0) {
    return -1
  }
  const position = visible.indexOf(current)
  switch (key) {
    case 'ArrowDown':
    case 'ArrowRight':
      return visible[(position + 1) % visible.length]
    case 'ArrowUp':
    case 'ArrowLeft':
      return visible[(position - 1 + visible.length) % visible.length]
    case 'Home':
      return visible[0]
    case 'End':
      return visible[visible.length - 1]
    default:
      return -1
  }
}

// The dot on the Save tab: what is waiting there while another tab is shown. null when nothing is.
export function saveTabMarker({ mergeInProgress, unsent } = {}) {
  const parts = [mergeInProgress && 'Merge in progress', unsent && 'Saves not sent yet'].filter(Boolean)
  if (parts.length === 0) return null
  return { show: true, label: parts.length === 2 ? 'Merge in progress and saves not sent yet' : parts[0] }
}

// The tab list reads top to bottom, except where the layout makes it a row (query: the narrow-window rule).
export function keepTabOrientation(list, query) {
  const set = () => list.setAttribute('aria-orientation', query.matches ? 'horizontal' : 'vertical')
  set()
  query.addEventListener('change', set)
}
