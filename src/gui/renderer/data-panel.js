// The "Choose data" panel as an HTML string. Pure: no DOM, no I/O. Every value comes from file names, so all of it is escaped.
import { escapeHtml as esc } from './escape-html.js'

/** Decimal units (1 KB = 1000 B, as on macOS), one decimal above bytes. */
export function formatBytes(n) {
  if (!(n >= 1000)) return `${Math.max(0, Math.round(n) || 0)} B`
  const units = ['KB', 'MB', 'GB', 'TB']
  let i = -1
  do {
    n /= 1000
    i++
  } while (n >= 1000 && i < units.length - 1)
  return `${n.toFixed(1)} ${units[i]}`
}

function summaryText({ count, bytes, unknownSize }, allHere) {
  if (!count) return allHere ? 'Everything you chose is already on this computer.' : 'Nothing chosen yet'
  const files = `${count} ${count === 1 ? 'file' : 'files'}`
  if (unknownSize >= count) return `${files}, size unknown`
  const text = `${files}, about ${formatBytes(bytes)}`
  return unknownSize > 0 ? `${text}, size unknown for ${unknownSize} ${unknownSize === 1 ? 'file' : 'files'}` : text
}

// Every list folds and starts folded; its heading says what is ticked. The list a ticked modality opens is shown.
function renderGroup(group, selected, opened) {
  const key = esc(group.key)
  // exclude: a list inside a modality, ticked unless the box was unticked.
  const isTicked = (value) => (group.exclude ? !selected?.has(value) : Boolean(selected?.has(value)))
  const count = group.values.filter(isTicked).length
  const boxes = group.values
    .map((value, i) => {
      const id = `data-${key}-${i}`
      const checked = isTicked(value)
      return `<label for="${id}"><input type="checkbox" id="${id}" data-group="${key}" data-value="${esc(value)}"${checked ? ' checked' : ''}> ${esc(group.labels?.[i] ?? value)}</label>`
    })
    .join('')
  const open = opened ?? Boolean(group.exclude)
  const kept = (group.kept ?? []).map((label) => `<p class="data-kept">${esc(label)} · already on your computer</p>`).join('')
  const state = !group.values.length ? 'already on your computer' : count ? `${count} of ${group.values.length} ticked` : 'none ticked'
  const buttons = group.values.length
    ? `<button type="button" data-group-all="${key}">All</button> <button type="button" data-group-none="${key}">None</button>`
    : ''
  return (
    `<details class="data-group${group.exclude ? ' data-kinds' : ''}" data-fold="${key}"${open ? ' open' : ''}>` +
    `<summary id="data-fold-${key}">${esc(group.title)}${group.hint ? ` (${esc(group.hint)})` : ''} ` +
    `<span class="data-count">${state}</span></summary>` +
    `<fieldset><legend class="sr-only">${esc(group.title)}</legend>` +
    buttons +
    `<div>${boxes}${kept}</div></fieldset></details>`
  )
}

const EMPTY = 'No downloadable files were found. If this project was copied without its sub-datasets, they are not shown yet.'

// fileCount: how many files were listed at all (0 = explain the empty panel; undefined = unknown, say nothing).
// fitCount: how many files fit the ticks, downloaded or not (0 with a tick = say so; undefined = unknown, say nothing).
// open: which lists the user opened or folded, by group key.
export function renderDataPanel({ groups, selection, summary, fileCount, fitCount, open = {} }) {
  const own = (obj, key) => (Object.hasOwn(obj, key) ? obj[key] : undefined)
  const anyTick = Object.values(selection).some((set) => set?.size > 0)
  const noFit = fileCount !== 0 && anyTick && fitCount === 0 && summary.count === 0
  const off = summary.count === 0 ? ' disabled' : ''
  return (
    (fileCount === 0
      ? `<p role="status">${esc(EMPTY)}</p>`
      : groups.filter((g) => g.values.length || g.kept?.length).map((g) => renderGroup(g, own(selection, g.key), own(open, g.key))).join('')) +
    (noFit ? '<p role="status">No file fits these choices. Untick something to see more.</p>' : '') +
    `<p id="data-panel-summary" aria-live="polite">${esc(summaryText(summary, anyTick && fitCount > 0))}</p>` +
    `<button type="button" id="data-panel-download"${off} title="Copy the chosen files onto this computer so you can open them">Download selected</button> ` +
    `<button type="button" id="data-panel-free"${off} title="Remove the chosen files from this computer. They stay available from where they came from">Free up space</button>`
  )
}
