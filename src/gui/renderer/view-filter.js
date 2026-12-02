// Which files the Files list leaves out: raw data has no derivatives; an analysis starts without the raw data.
// Only the first folder name counts, so it holds at any depth of the lazily loaded list.
// ponytail: a raw folder is recognised by name (sub-*, sourcedata), as BIDS and PRISM name them.
const first = (path) => path.split('/')[0].toLowerCase()

export function isHiddenInView(relativePath, { mode, showRaw }) {
  const top = first(relativePath)
  if (mode === 'raw') return top === 'derivatives'
  if (mode === 'analysis' && !showRaw) return top.startsWith('sub-') || top === 'sourcedata'
  return false
}
