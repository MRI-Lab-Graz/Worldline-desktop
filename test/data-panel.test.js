import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { formatBytes, renderDataPanel } from '../src/gui/renderer/data-panel.js'

const groups = [{ key: 'sub', title: 'Subjects', hint: 'sub-', values: ['sub-01', 'sub-02'] }]
const some = { count: 2, bytes: 1.4e9, unknownSize: 0 }
const none = { count: 0, bytes: 0, unknownSize: 0 }
const render = (o = {}) => renderDataPanel({ groups, selection: {}, summary: some, ...o })

test('panel hides groups the data does not have', () => {
  assert.doesNotMatch(render({ groups: [] }), /<fieldset/)
  assert.doesNotMatch(render({ groups: [{ key: 'x', title: 'X', hint: '', values: [] }] }), /<fieldset/)
  assert.match(render(), /<fieldset/)
})

test('panel escapes values', () => {
  const g = [{ key: 'sub', title: 'Subjects', hint: 'sub-', values: ['<b>x</b>', 'a"b'] }]
  const html = render({ groups: g })
  assert.doesNotMatch(html, /<b>x/)
  assert.match(html, /data-value="&lt;b&gt;x&lt;\/b&gt;"/)
  assert.match(html, /data-value="a&quot;b"/)
})

test('buttons are disabled with an empty selection', () => {
  const html = render({ summary: none })
  assert.match(html, /id="data-panel-download"[^>]*disabled/)
  assert.match(html, /id="data-panel-free"[^>]*disabled/)
  assert.match(html, /Nothing chosen yet/)
  assert.doesNotMatch(render(), /disabled/)
})

test('summary says size unknown', () => {
  assert.match(render({ summary: { count: 5, bytes: 1500, unknownSize: 2 } }), /5 files, about 1\.5 KB, size unknown for 2 files/)
  assert.match(render(), /2 files, about 1\.4 GB/)
  assert.match(render(), /aria-live="polite"/)
})

test('checked state follows the selection', () => {
  const html = render({ selection: { sub: new Set(['sub-02']) } })
  assert.match(html, /data-value="sub-02"[^>]*checked/)
  assert.doesNotMatch(html, /data-value="sub-01"[^>]*checked/)
  assert.match(html, /data-group-all="sub"/)
  assert.match(html, /data-group-none="sub"/)
})

test('unknown-size-only summary does not claim 0 B; empty hint has no parentheses; TB unit', () => {
  assert.match(render({ summary: { count: 2, bytes: 0, unknownSize: 2 } }), />2 files, size unknown</)
  assert.doesNotMatch(render({ summary: { count: 2, bytes: 0, unknownSize: 2 } }), /about/)
  const g = [{ key: 'x', title: 'Things', hint: '', values: ['a', 'b'] }]
  assert.match(render({ groups: g }), /<summary id="data-fold-x">Things <span/)
  assert.equal(formatBytes(2.5e12), '2.5 TB')
})

test('formatBytes', () => {
  assert.equal(formatBytes(0), '0 B')
  assert.equal(formatBytes(999), '999 B')
  assert.equal(formatBytes(1500), '1.5 KB')
  assert.equal(formatBytes(1.4e9), '1.4 GB')
  assert.equal(formatBytes(1.5e9), '1.5 GB')
  assert.equal(formatBytes(5e12), '5.0 TB')
})

const main = readFileSync(new URL('../src/gui/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const preload = readFileSync(new URL('../src/gui/preload.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('listDataFiles IPC checks the project root before listing', () => {
  const at = main.indexOf("handle('adapter:listDataFiles'")
  assert.ok(at > 0)
  const body = main.slice(at, at + 250)
  assert.ok(body.indexOf('requireAuthorizedRoot(') > 0 && body.indexOf('requireAuthorizedRoot(') < body.indexOf('adapter.listDataFiles('))
  assert.match(preload, /listDataFiles: \(projectPath\) => ipcRenderer\.invoke\('adapter:listDataFiles', projectPath\)/)
})

test('reckless dialog previews the first 5 paths', () => {
  const block = main.slice(main.indexOf("payload.commandName === 'dropReckless'"))
  assert.match(block, /previewPaths\(payload\.request\.paths\)/)
  assert.match(main, /from '\.\/renderer\/reckless-preview\.js'/)
})

test('empty file list explains itself, buttons stay disabled', () => {
  const html = render({ groups: [], summary: none, fileCount: 0 })
  assert.match(html, /<p role="status">No downloadable files were found\. If this project was copied without its sub-datasets, they are not shown yet\.<\/p>/)
  assert.doesNotMatch(html, /<fieldset/)
  assert.match(html, /id="data-panel-download"[^>]*disabled/)
  assert.match(html, /id="data-panel-free"[^>]*disabled/)
})

test('the empty message is not shown when files exist or the count is unknown', () => {
  assert.doesNotMatch(render({ summary: none, fileCount: 3 }), /No downloadable files were found/)
  assert.doesNotMatch(render({ summary: none }), /No downloadable files were found/)
})

test('app.js passes the real file count and keeps the loading text', () => {
  const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(app, /fileCount: files\.length/)
  assert.match(app, /'Looking at your files…'/)
  assert.match(app, /read the file list[^\n]*\n\s*elements\.dataPanelBody\.textContent = ''\n\s*return/)
})

test('an entity key named like an Object method does not break the panel', () => {
  const g = [{ key: 'constructor', title: 'X', hint: '', values: ['a', 'b'] }]
  assert.match(render({ groups: g, selection: {} }), /data-group="constructor"/)
})

test('renderDataPanel says so when the ticks fit no file, and only then', () => {
  const none = { sub: new Set(['02']), suffix: new Set(['T2w']) }
  const msg = /<p role="status">No file fits these choices\. Untick something to see more\.<\/p>/
  const empty = { count: 0, bytes: 0, unknownSize: 0 }
  assert.match(render({ selection: none, summary: empty, fitCount: 0 }), msg)
  assert.doesNotMatch(render({ selection: {}, summary: empty, fitCount: 0 }), /No file fits/)
  assert.doesNotMatch(render({ selection: { sub: new Set() }, summary: empty, fitCount: 0 }), /No file fits/)
  // ticks fit files that are all downloaded already: nothing to download, but files do fit
  assert.doesNotMatch(render({ selection: none, summary: empty, fitCount: 3 }), /No file fits/)
  assert.doesNotMatch(render({ selection: none, summary: some, fitCount: 3 }), /No file fits/)
  assert.doesNotMatch(render({ selection: none, summary: empty }), /No file fits/)
  assert.doesNotMatch(render({ selection: none, summary: empty, fitCount: 0, fileCount: 0 }), /No file fits/)
})

const modalities = (list) => [{ key: 'modality', title: 'Modalities', hint: '', values: ['func'], inside: [list] }]
const inFunc = (o) => ({ key: 'without:func', title: 'func', hint: '', exclude: true, values: ['a'], ...o })
const on = { modality: new Set(['func']) }

test('the list inside a modality is ticked unless something was unticked, and shows readable names', () => {
  const g = modalities(inFunc({ values: ['task-rs_bold', 'x<'], labels: ['rs · bold', '<i>x'] }))
  const html = renderDataPanel({ groups: g, selection: { ...on, 'without:func': new Set(['x<']) }, summary: some })
  assert.match(html, /data-value="task-rs_bold" checked> rs · bold</)
  assert.match(html, /data-value="x&lt;"> &lt;i&gt;x</)
  assert.match(html, /data-value="func" checked> func<\/label><details class="data-group data-kinds" data-fold="without:func" open>/)
})

test('in an unticked modality no kind is ticked, and its list starts folded', () => {
  const html = render({ groups: modalities(inFunc()) })
  assert.doesNotMatch(html, /checked/)
  assert.match(html, /data-fold="without:func"><summary id="data-fold-without:func"><span class="sr-only">Inside func: <\/span>/)
})

test('when everything chosen is already here, the panel says so', () => {
  const html = render({ selection: { sub: new Set(['sub-01']) }, summary: none, fileCount: 3, fitCount: 2 })
  assert.match(html, /Everything you chose is already on this computer\./)
  assert.doesNotMatch(html, /Nothing chosen yet/)
})

test('the list inside a modality is set apart from the other lists', () => {
  const css = readFileSync(new URL('../src/gui/renderer/styles.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(css, /\.data-panel \.data-kinds > fieldset \{[^}]*margin-left[^}]*border-left/)
})

const two = [
  { key: 'sub', title: 'Subjects', hint: 'sub-', values: ['sub-01', 'sub-02'] },
  { key: 'modality', title: 'Modalities', hint: '', values: ['anat'] }
]
const fold = (html, key) => new RegExp(`<details class="data-group[^"]*" data-fold="${key}"( open)?><summary[^>]*>(.*?)</summary>`).exec(html)

test('every list folds and starts folded; what is inside a ticked modality is shown', () => {
  const html = renderDataPanel({ groups: two, selection: {}, summary: some })
  assert.equal(fold(html, 'sub')[1], undefined)
  assert.equal(fold(html, 'modality')[1], undefined)
  assert.equal(fold(render({ groups: modalities(inFunc()), selection: on }), 'without:func')[1], ' open')
})

test('what was opened or folded stays so when the panel is drawn again', () => {
  const html = renderDataPanel({ groups: two, selection: {}, summary: some, open: { sub: true, modality: false } })
  assert.equal(fold(html, 'sub')[1], ' open')
  assert.equal(fold(html, 'modality')[1], undefined)
})

test('a folded list still says how much of it is ticked', () => {
  const html = renderDataPanel({ groups: two, selection: { sub: new Set(['sub-02']) }, summary: some })
  assert.match(fold(html, 'sub')[2], /1 of 2 ticked/)
  assert.match(fold(html, 'modality')[2], /none ticked/)
  const kinds = modalities(inFunc({ values: ['a', 'b', 'c'] }))
  const part = render({ groups: kinds, selection: { ...on, 'without:func': new Set(['b']) } })
  assert.match(fold(part, 'without:func')[2], /2 of 3 ticked/)
})

test('the page remembers folding through the redraw that follows every tick', () => {
  const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(app, /open: state\.dataPanel\.open/)
  assert.match(app, /dataPanelBody\.addEventListener\(\s*'toggle',[\s\S]{0,300}data-fold[\s\S]{0,200}true\s*\)/) // toggle does not bubble
})

test('what is already here is shown as a plain line with no box, and an only-kept list has no All or None', () => {
  const g = modalities({ key: 'without:func', title: 'func', hint: '', exclude: true, values: [], labels: [], kept: ['mood <b>'] })
  const html = render({ groups: g })
  assert.match(html, /<p class="data-kept">mood &lt;b&gt; · already on your computer<\/p>/)
  assert.doesNotMatch(html, /data-group="without:|data-group-all="without:/)
})

test('the panel leaves out what cannot be listed and counts what is already here as fitting', () => {
  const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8')
  assert.match(app, /state\.dataPanel\.files = listable\(files\)/)
  assert.match(app, /fitCount: [^\n]*selectFiles\(files, selection, 'kept'\)\.length/)
})

test('a tick inside a modality is applied with the whole list it belongs to', () => {
  const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8')
  assert.match(app, /toggleValue\(state\.dataPanel\.selection, group, box\.getAttribute\('data-value'\), box\.checked, boxValues\(group\)\)/)
})

test('a heading says what its list holds: the number of subjects, the names of sessions and modalities', () => {
  const g = [
    { key: 'sub', title: 'Subjects', hint: 'sub-', values: ['01', '02', '03'] },
    { key: 'ses', title: 'Sessions', hint: 'ses-', values: ['1', 'post<'] },
    { key: 'modality', title: 'Modalities', hint: '', values: ['anat', 'survey'], labels: ['anat', 'survey (already on your computer)'] },
    { key: 'run', title: 'Run', hint: 'run-', values: ['1', '2'] }
  ]
  const html = render({ groups: g })
  assert.match(fold(html, 'sub')[2], />3 subjects<\/span> <span class="data-state">none ticked</)
  assert.match(fold(html, 'ses')[2], />1, post&lt;<\/span> <span class="data-state">none ticked</)
  assert.match(fold(html, 'modality')[2], />anat, survey<\/span> <span class="data-state">none ticked</)
  assert.match(fold(html, 'run')[2], />none ticked</)
  assert.match(fold(render({ groups: [{ ...g[0], values: ['01'] }] }), 'sub')[2], />1 subject<\/span>/)
  const css = readFileSync(new URL('../src/gui/renderer/styles.css', import.meta.url), 'utf8')
  assert.match(css, /\.data-panel \.data-count \{[^}]*overflow-wrap: anywhere/) // many or long names must not widen the page
})

test('what is inside a modality is named in its folded heading, kept recordings too', () => {
  const g = modalities(inFunc({ values: ['a', 'b'], labels: ['mprage · T1w', 'ecg · physio (physio folder)'], kept: ['rs <physio>'] }))
  assert.match(fold(render({ groups: g }), 'without:func')[2], /class="data-count">mprage · T1w, ecg · physio, rs &lt;physio&gt;<\/span> <span class="data-state">none ticked</)
})

test('how much is ticked is a badge, marked differently once something is ticked', () => {
  const html = render({ groups: two, selection: { sub: new Set(['sub-02']) } })
  assert.match(fold(html, 'sub')[2], /<span class="data-state data-state-on">1 of 2 ticked<\/span>/)
  assert.match(fold(html, 'modality')[2], /<span class="data-state">none ticked<\/span>/)
  const css = readFileSync(new URL('../src/gui/renderer/styles.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(css, /\.data-panel \.data-state \{[^}]*border-radius/)
  assert.match(css, /\.data-panel \.data-state-on \{[^}]*background: var\(--yellow\)/)
})

test('a list that holds only what is already here names it without repeating that in a badge', () => {
  const g = modalities(inFunc({ values: [], labels: [], kept: ['mood · survey'] }))
  const heading = fold(render({ groups: g }), 'without:func')[2]
  assert.match(heading, />mood · survey</)
  assert.doesNotMatch(heading, /data-state|already on your computer/)
})

test('an unfolded list stays beside its modality instead of dropping under it', () => {
  const css = readFileSync(new URL('../src/gui/renderer/styles.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(css, /\.data-panel \.data-kinds\[open\] \{[^}]*flex: 1 1 20rem/)
})
