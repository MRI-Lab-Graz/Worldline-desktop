// Filter groups and file selection for choosing which data to download or free up. Pure: no DOM, no I/O.
import { parseBidsPath } from './bids-path.js'

const TITLES = { sub: 'Subjects', ses: 'Sessions', modality: 'Modalities', run: 'Run' }
const HINTS = { sub: 'sub-', ses: 'ses-', modality: 'folder such as anat, func or survey', run: 'run-' }
// What was unticked inside a modality is kept under this prefix plus the modality, so new kinds start ticked.
const WITHOUT = 'without:'

const natural = new Intl.Collator(undefined, { numeric: true })
// Keys come from folder and file names, so never index by them without hasOwn (constructor, toString ...).
const own = (obj, key) => (Object.hasOwn(obj, key) ? obj[key] : undefined)

// What the panel asks about one file. Physio recordings belong to func where the data has func (hasFunc).
function describe(file, hasFunc) {
  const p = parseBidsPath(file.path)
  const merged = hasFunc && p.modality === 'physio'
  const parts = Object.entries(p.entities).filter(([k]) => k !== 'sub' && k !== 'ses' && k !== 'run')
  const name = [...parts.map(([k, v]) => `${k}-${v}`), p.suffix].filter(Boolean).join('_') || 'other'
  const label = [...parts.map(([, v]) => v), p.suffix].filter(Boolean).join(' · ') || 'other files'
  return {
    sub: own(p.entities, 'sub') ?? p.sub,
    ses: own(p.entities, 'ses') ?? p.ses,
    modality: merged ? 'func' : p.modality,
    run: own(p.entities, 'run') ?? null,
    kept: Boolean(file.kept),
    kind: merged ? `physio/${name}` : name,
    label: merged ? `${label} (physio folder)` : label
  }
}

const describeAll = (files) => {
  const hasFunc = files.some((f) => f.path.includes('/func/'))
  return files.map((f) => describe(f, hasFunc))
}

/** What the panel can show: every large file, and the ones stored in git that sit in a modality folder. */
export const listable = (files) => files.filter((f) => !f.kept || parseBidsPath(f.path).modality != null)

const ticked = (selection) => Object.entries(selection).filter(([key, set]) => !key.startsWith(WITHOUT) && set && set.size > 0)

// Does the file pass one group's ticks? Run only narrows files that have a run, unless Run is the only tick.
function passes(d, key, set, selection, others) {
  if (key === 'run') return d.run == null ? others : set.has(d.run)
  if (key === 'modality') return d.modality != null && set.has(d.modality) && !own(selection, WITHOUT + d.modality)?.has(d.kind)
  return d[key] != null && set.has(d[key])
}

/**
 * Subjects, Sessions, Modalities, Run. Modalities has `inside`, one list per value of what that modality holds
 * (exclude: in a ticked modality the ticks are what is NOT unticked). A value is offered only if some file fits the ticks in all other groups; ticked values always
 * stay visible so they can be unticked.
 * Kinds made only of files stored in git have nothing to tick: they are in the list's `kept` labels.
 * @returns {Array<{ key: string, title: string, hint: string, values: string[], labels?: string[], exclude?: boolean, kept?: string[], inside?: object[] }>}
 */
export function buildFilterGroups(files, selection = {}) {
  const touched = ticked(selection)
  const seen = { sub: new Set(), ses: new Set(), modality: new Set(), run: new Set() }
  const kinds = new Map()
  const described = describeAll(files)
  const downloadable = new Set(described.filter((d) => !d.kept).map((d) => d.modality))
  for (const d of described) {
    // The one group this file fails (its own ticks never narrow it); failing two means it feeds nothing.
    const missed = []
    for (const [key, set] of touched) if (!passes(d, key, set, selection, touched.length > 1)) missed.push(key)
    for (const key of Object.keys(seen)) {
      if (d[key] != null && (!missed.length || (missed.length === 1 && missed[0] === key))) seen[key].add(d[key])
    }
    // A modality's own list shows all it holds for the chosen subjects and sessions, ticked or not.
    if (d.modality != null && touched.every(([key, set]) => key === 'modality' || key === 'run' || passes(d, key, set, selection, true))) {
      if (!kinds.has(d.modality)) kinds.set(d.modality, new Map())
      kinds.get(d.modality).set(d.kind, { label: d.label, kept: d.kept && kinds.get(d.modality).get(d.kind)?.kept !== false })
    }
  }
  for (const [key, set] of touched) if (Object.hasOwn(seen, key)) for (const v of set) seen[key].add(v)
  const plain = (key, least) => {
    if (seen[key].size < least && !own(selection, key)?.size) return []
    const values = [...seen[key]].sort(natural.compare)
    const group = { key, title: TITLES[key], hint: HINTS[key], values }
    if (key === 'modality') {
      group.labels = values.map((m) => (downloadable.has(m) ? m : `${m} (already on your computer)`))
      group.inside = values.map((m) => (kinds.has(m) ? list(m) : null))
    }
    return [group]
  }
  const list = (m) => {
    const entries = [...kinds.get(m)].sort((a, b) => natural.compare(a[1].label, b[1].label))
    const boxes = entries.filter(([, kind]) => !kind.kept)
    return {
      key: WITHOUT + m, title: m, hint: '', exclude: true,
      values: boxes.map(([value]) => value), labels: boxes.map(([, kind]) => kind.label),
      kept: entries.filter(([, kind]) => kind.kept).map(([, kind]) => kind.label)
    }
  }
  return [...plain('sub', 2), ...plain('ses', 2), ...plain('modality', 1), ...plain('run', 1)]
}

/**
 * Untouched group (missing or empty Set) = no filter; every group untouched = nothing selected.
 * get keeps files not yet present, drop keeps files that are present, and kept those stored in git: they are never
 * downloaded or removed.
 */
export function selectFiles(files, selection, mode) {
  const touched = ticked(selection)
  if (!touched.length) return []
  const wantPresent = mode === 'drop'
  const described = describeAll(files)
  return files.filter((file, i) => {
    if (mode === 'kept' ? !file.kept : file.kept || file.present !== wantPresent) return false
    return touched.every(([key, set]) => ['sub', 'ses', 'modality', 'run'].includes(key) && passes(described[i], key, set, selection, touched.length > 1))
  })
}

const DATASET_FILES = /^(participants\.(tsv|json)|dataset_description\.json|(README|CHANGES)(\.(md|txt|rst))?)$/
const dirOf = (path) => path.slice(0, path.lastIndexOf('/') + 1)
const entityKey = (entities) => JSON.stringify(Object.entries(entities).sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0)))

/**
 * The selected files plus what must travel with them: same-folder files with the same entities (json, events,
 * bvec/bval ...). For get, also the top-level dataset files and task-*.json whose entities fit a selected file.
 * Companions follow the mode's presence rule (get: missing only, drop: present only).
 */
export function withCompanions(selected, all, mode) {
  const wantPresent = mode === 'drop'
  // A file with no name-value pair at all (data.csv) has nothing to match on: it never pairs with anything.
  const named = (p) => Object.keys(p.entities).length > 0
  const sel = selected.map((f) => parseBidsPath(f.path))
  const keyOf = (p) => dirOf(p.path) + '\0' + entityKey(p.entities)
  const sameName = new Set(sel.filter((p) => !p.datasetLevel && named(p)).map((p) => keyOf(p) + '\0' + p.suffix))
  const eventsDirs = new Set(sel.filter((p) => !p.datasetLevel && named(p)).map(keyOf))
  const out = new Map(selected.map((f) => [f.path, f]))
  for (const file of all) {
    if (file.kept || file.present !== wantPresent || out.has(file.path)) continue
    const p = parseBidsPath(file.path)
    let take = !p.datasetLevel && named(p) && (sameName.has(keyOf(p) + '\0' + p.suffix) || (p.suffix === 'events' && eventsDirs.has(keyOf(p))))
    if (!take && mode === 'get' && !file.path.includes('/')) {
      take =
        DATASET_FILES.test(file.path) ||
        (p.ext === 'json' && p.suffix && Object.keys(p.entities).length > 0 &&
          sel.some((s) => s.suffix === p.suffix && Object.entries(p.entities).every(([k, v]) => Object.hasOwn(s.entities, k) && s.entities[k] === v)))
    }
    if (take) out.set(file.path, file)
  }
  return [...out.values()]
}

// What was unticked inside a modality only counts while it is ticked: ticking or unticking it starts afresh.
function forget(selection, modalities) {
  const gone = new Set(modalities.map((m) => WITHOUT + m))
  return Object.fromEntries(Object.entries(selection).filter(([key]) => !gone.has(key)))
}

// Ticking inside a modality that is not ticked yet: take the modality, and leave out all but `wanted`.
function takeFrom(selection, group, values, wanted) {
  const modality = group.slice(WITHOUT.length)
  return {
    ...selection,
    modality: new Set(own(selection, 'modality') ?? []).add(modality),
    [group]: new Set(values.filter((v) => !wanted.includes(v)))
  }
}

const unticked = (selection, group) => group.startsWith(WITHOUT) && !own(selection, 'modality')?.has(group.slice(WITHOUT.length))

/** A new selection with one box ticked or unticked; values are the boxes of its group. Group keys come from file names, so no plain lookup by key. */
export function toggleValue(selection, group, value, checked, values = []) {
  if (unticked(selection, group)) return checked ? takeFrom(selection, group, values, [value]) : selection
  const set = new Set(own(selection, group) ?? [])
  if (checked !== group.startsWith(WITHOUT)) set.add(value)
  else set.delete(value)
  const next = { ...selection, [group]: set }
  return group === 'modality' ? forget(next, [value]) : next
}

/** A new selection after All (all: true) or None for one group; values are the boxes it shows. */
export function setGroup(selection, group, values, all) {
  if (unticked(selection, group)) return all ? takeFrom(selection, group, values, values) : selection
  const set = new Set(all !== group.startsWith(WITHOUT) ? values : [])
  const next = { ...selection, [group]: set }
  return group === 'modality' ? forget(next, [...(own(selection, group) ?? []), ...values]) : next
}

export function summarize(files) {
  let bytes = 0
  let unknownSize = 0
  for (const f of files) {
    if (typeof f.bytes === 'number') bytes += f.bytes
    else unknownSize++
  }
  return { count: files.length, bytes, unknownSize }
}

/** Splits paths into command-line sized groups (path lengths plus one separator each); order kept, paths never split. */
export function batchPaths(paths, maxChars = 6000) {
  const batches = []
  let cur = []
  let len = 0
  for (const p of paths) {
    const n = p.length + 1
    if (cur.length && len + n > maxChars) {
      batches.push(cur)
      cur = []
      len = 0
    }
    cur.push(p)
    len += n
  }
  if (cur.length) batches.push(cur)
  return batches
}
