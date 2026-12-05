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

const own = (obj, key) => (Object.hasOwn(obj, key) ? obj[key] : undefined)

function renderBox(group, i, checked) {
  const key = esc(group.key)
  const id = `data-${key}-${i}`
  const value = group.values[i]
  return `<label for="${id}"><input type="checkbox" id="${id}" data-group="${key}" data-value="${esc(value)}"${checked ? ' checked' : ''}> ${esc(group.labels?.[i] ?? value)}</label>`
}

// What a folded list holds, said in its heading.
const ABOUT = {
  sub: (values) => `${values.length} ${values.length === 1 ? 'subject' : 'subjects'}`,
  ses: (values) => values.join(', '),
  modality: (values) => values.join(', ')
}

// Every list folds and starts folded; its heading says what it holds and what is ticked. What is inside a ticked modality is shown.
function renderGroup(group, selection, open, within) {
  const key = esc(group.key)
  const selected = own(selection, group.key)
  // exclude: a list inside a modality; in a ticked one everything is ticked unless the box was unticked.
  const isTicked = (value) => (group.exclude ? within && !selected?.has(value) : Boolean(selected?.has(value)))
  const count = group.values.filter(isTicked).length
  const boxes = group.values
    .map((value, i) => {
      const box = renderBox(group, i, isTicked(value))
      const inside = group.inside?.[i]
      return group.inside ? `<div class="data-modality">${box}${inside ? renderGroup(inside, selection, open, isTicked(value)) : ''}</div>` : box
    })
    .join('')
  const shown = own(open, group.key) ?? Boolean(group.exclude && within)
  const kept = (group.kept ?? []).map((label) => `<p class="data-kept">${esc(label)} · already on your computer</p>`).join('')
  const state = !group.values.length
    ? ''
    : `<span class="data-state${count ? ' data-state-on' : ''}">${count ? `${count} of ${group.values.length}` : 'none'} ticked</span>`
  // A list inside a modality names its recordings; "(physio folder)" stays on the box only.
  const names = group.exclude
    ? [...(group.labels ?? group.values), ...(group.kept ?? [])].map((label) => label.replace(' (physio folder)', '')).join(', ')
    : own(ABOUT, group.key)?.(group.values)
  const about = names ? `<span class="data-count">${esc(names)}</span> ` : ''
  const buttons = group.values.length
    ? `<button type="button" data-group-all="${key}">All</button> <button type="button" data-group-none="${key}">None</button>`
    : ''
  const heading = group.exclude
    ? `<span class="sr-only">Inside ${esc(group.title)}: </span>`
    : `${esc(group.title)}${group.hint ? ` (${esc(group.hint)})` : ''} `
  return (
    `<details class="data-group${group.exclude ? ' data-kinds' : ''}" data-fold="${key}"${shown ? ' open' : ''}>` +
    `<summary id="data-fold-${key}">${heading}${about}${state}</summary>` +
    `<fieldset><legend class="sr-only">${esc(group.title)}</legend>` +
    buttons +
    `<div${group.inside ? ' class="data-modalities"' : ''}>${boxes}${kept}</div></fieldset></details>`
  )
}

const EMPTY = 'No downloadable files were found. If this project was copied without its sub-datasets, they are not shown yet.'

// fileCount: how many files were listed at all (0 = explain the empty panel; undefined = unknown, say nothing).
// fitCount: how many files fit the ticks, downloaded or not (0 with a tick = say so; undefined = unknown, say nothing).
// open: which lists the user opened or folded, by group key.
export function renderDataPanel({ groups, selection, summary, fileCount, fitCount, open = {} }) {
  const anyTick = Object.values(selection).some((set) => set?.size > 0)
  const noFit = fileCount !== 0 && anyTick && fitCount === 0 && summary.count === 0
  const off = summary.count === 0 ? ' disabled' : ''
  return (
    (fileCount === 0
      ? `<p role="status">${esc(EMPTY)}</p>`
      : groups.filter((g) => g.values.length || g.kept?.length).map((g) => renderGroup(g, selection, open)).join('')) +
    (noFit ? '<p role="status">No file fits these choices. Untick something to see more.</p>' : '') +
    `<p id="data-panel-summary" aria-live="polite">${esc(summaryText(summary, anyTick && fitCount > 0))}</p>` +
    `<button type="button" id="data-panel-download"${off} title="Copy the chosen files onto this computer so you can open them">Download selected</button> ` +
    `<button type="button" id="data-panel-free"${off} title="Remove the chosen files from this computer. They stay available from where they came from">Free up space</button>`
  )
}
