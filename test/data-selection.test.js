import test from 'node:test'
import assert from 'node:assert/strict'
import { buildFilterGroups, selectFiles, withCompanions, summarize, batchPaths, toggleValue, setGroup, listable } from '../src/gui/renderer/data-selection.js'

const f = (path, present = false) => ({ path, present, bytes: 10 })
const files = [
  f('sub-01/ses-1/anat/sub-01_ses-1_T1w.nii.gz'),
  f('sub-01/ses-1/anat/sub-01_ses-1_T1w.json', true),
  f('sub-01/ses-1/func/sub-01_ses-1_task-rest_run-1_bold.nii.gz'),
  f('sub-01/ses-1/func/sub-01_ses-1_task-rest_run-2_bold.nii.gz', true),
  f('sub-01/ses-1/func/sub-01_ses-1_task-nback_run-1_bold.nii.gz'),
  f('sub-02/ses-1/anat/sub-02_ses-1_T1w.nii.gz'),
  f('sub-02/ses-1/func/sub-02_ses-1_task-rest_run-1_bold.nii.gz'),
  f('sub-02/ses-1/func/sub-02_ses-1_task-nback_run-1_bold.nii.gz'),
  f('sub-02/ses-1/func/sub-02_ses-1_task-nback_run-10_bold.nii.gz'),
  f('sub-02/ses-1/func/sub-02_ses-1_task-nback_run-2_bold.nii.gz'),
  f('sub-02/sub-02_scans.tsv'),
  f('sub-02/ses-1/func/sub-02_ses-1_task-nback_acq-hi_bold.json')
]
const keys = (g) => g.map((x) => x.key)

test('nothing ticked selects nothing', () => {
  assert.deepEqual(selectFiles(files, {}, 'get'), [])
  assert.deepEqual(selectFiles(files, { sub: new Set() }, 'get'), [])
})

test('ticking Subjects and Modalities intersects', () => {
  const r = selectFiles(files, { sub: new Set(['02']), modality: new Set(['anat']) }, 'get')
  assert.deepEqual(r.map((x) => x.path), ['sub-02/ses-1/anat/sub-02_ses-1_T1w.nii.gz'])
})

test('a file without ses- does not match a ses filter', () => {
  const r = selectFiles(files, { sub: new Set(['02']), ses: new Set(['1']) }, 'get')
  assert.ok(!r.some((x) => x.path === 'sub-02/sub-02_scans.tsv'))
  assert.ok(r.length > 0)
})

test('get skips files already present; drop skips files not present', () => {
  const sel = { sub: new Set(['01']) }
  assert.ok(selectFiles(files, sel, 'get').every((x) => !x.present))
  assert.ok(selectFiles(files, sel, 'drop').every((x) => x.present))
  assert.equal(selectFiles(files, sel, 'drop').length, 2)
})

test('values inside a group are OR', () => {
  const r = selectFiles(files, { sub: new Set(['01', '02']), modality: new Set(['anat']) }, 'get')
  assert.equal(r.length, 2)
})

test('non-ASCII names group and select', () => {
  const fs = [f('sub-ä01/anat/sub-ä01_T1w.nii.gz'), f('sub-ö02/anat/sub-ö02_T1w.nii.gz')]
  assert.deepEqual(buildFilterGroups(fs).find((x) => x.key === 'sub').values.length, 2)
  assert.equal(selectFiles(fs, { sub: new Set(['ä01']) }, 'get').length, 1)
})

const paths = (r) => r.map((x) => x.path).sort()
const all3 = [
  f('sub-01/func/sub-01_task-rest_bold.nii.gz'),
  f('sub-01/func/sub-01_task-rest_bold.json'),
  f('sub-01/func/sub-01_task-rest_events.tsv'),
  f('sub-01/func/sub-01_task-nback_events.tsv'),
  f('sub-01/func/sub-01_task-rest_bold.json.bak', true),
  f('sub-01/dwi/sub-01_dwi.nii.gz'),
  f('sub-01/dwi/sub-01_dwi.bvec'),
  f('sub-01/dwi/sub-01_dwi.bval'),
  f('participants.tsv'),
  f('participants.json'),
  f('dataset_description.json'),
  f('README'),
  f('CHANGES'),
  f('task-rest_bold.json'),
  f('task-nback_bold.json'),
  f('task-rest_run-1_bold.json')
]

test('bold.nii.gz brings its json and events tsv', () => {
  const r = withCompanions([all3[0]], all3, 'get')
  for (const p of ['sub-01/func/sub-01_task-rest_bold.nii.gz', 'sub-01/func/sub-01_task-rest_bold.json', 'sub-01/func/sub-01_task-rest_events.tsv'])
    assert.ok(paths(r).includes(p), p)
  assert.ok(!paths(r).includes('sub-01/func/sub-01_task-nback_events.tsv'))
  const dwi = withCompanions([all3[5]], all3, 'get')
  assert.ok(paths(dwi).includes('sub-01/dwi/sub-01_dwi.bvec') && paths(dwi).includes('sub-01/dwi/sub-01_dwi.bval'))
})

test('get adds participants.tsv and dataset_description.json, drop does not', () => {
  const get = paths(withCompanions([all3[0]], all3, 'get'))
  for (const p of ['participants.tsv', 'participants.json', 'dataset_description.json', 'README', 'CHANGES']) assert.ok(get.includes(p), p)
  const present = all3.map((x) => ({ ...x, present: true }))
  const drop = paths(withCompanions([present[0]], present, 'drop'))
  assert.ok(!drop.includes('participants.tsv') && !drop.includes('dataset_description.json') && !drop.includes('task-rest_bold.json'))
  assert.ok(drop.includes('sub-01/func/sub-01_task-rest_bold.json'))
})

test('inherited top-level task json is added only when its entities fit', () => {
  const get = paths(withCompanions([all3[0]], all3, 'get'))
  assert.ok(get.includes('task-rest_bold.json'))
  assert.ok(!get.includes('task-nback_bold.json'))
  assert.ok(!get.includes('task-rest_run-1_bold.json'))
})

test('companions follow the presence rule, are deduplicated, and keep the selection', () => {
  const r = withCompanions([all3[0], all3[1]], all3, 'get')
  assert.equal(r.length, new Set(r.map((x) => x.path)).size)
  assert.ok(!paths(r).includes('sub-01/func/sub-01_task-rest_bold.json.bak'))
  const own = withCompanions([{ ...all3[0], present: true }], [{ ...all3[0], present: true }, ...all3.slice(1)], 'get')
  assert.ok(paths(own).includes(all3[0].path))
})

test('summary counts unknown sizes separately', () => {
  assert.deepEqual(summarize([f('a'), { path: 'b', present: false, bytes: null }, { path: 'c', present: false }]), { count: 3, bytes: 10, unknownSize: 2 })
})

test('batches stay under the limit and keep non-ASCII paths intact', () => {
  const ps = Array.from({ length: 50 }, (_, i) => `sub-${i}/Ärzte_日本/file${i}.nii.gz`)
  const b = batchPaths(ps, 200)
  assert.deepEqual(b.flat(), ps)
  assert.ok(b.length > 1)
  for (const batch of b) assert.ok(batch.reduce((n, p) => n + p.length + 1, 0) <= 200)
})

test('an oversized path is a batch of one', () => {
  const big = 'x'.repeat(50)
  assert.deepEqual(batchPaths(['a', big, 'b'], 20), [['a'], [big], ['b']])
  assert.deepEqual(batchPaths([]), [])
})

const sfx = [
  f('sub-01/anat/sub-01_T1w.nii.gz'),
  f('sub-01/anat/sub-01_T1w.json'),
  f('sub-01/anat/sub-01_T2w.nii.gz'),
  f('sub-01/func/sub-01_task-x_bold.nii.gz'),
  f('sub-01/func/sub-01_task-x_bold.json'),
  f('sub-01/func/sub-01_task-x_events.tsv'),
  f('sub-01/func/sub-01_task-x_sbref.nii.gz'),
  f('sub-01/func/sub-01_task-x_physio.tsv.gz'),
  f('task-x_bold.json'),
  f('task-x_sbref.json'),
  f('T1w.json'),
  f('README.md'),
  f('README.exe')
]
test('T1w does not pull T2w; drop neither', () => {
  for (const mode of ['get', 'drop']) {
    const list = sfx.map((x) => ({ ...x, present: mode === 'drop' }))
    const r = paths(withCompanions([list[0]], list, mode))
    assert.ok(!r.includes('sub-01/anat/sub-01_T2w.nii.gz'), mode)
    assert.ok(r.includes('sub-01/anat/sub-01_T1w.json'), mode)
  }
})
test('bold does not pull sbref, physio or top-level sbref json, but keeps json and events', () => {
  const r = paths(withCompanions([sfx[3]], sfx, 'get'))
  for (const p of ['sub-01/func/sub-01_task-x_sbref.nii.gz', 'sub-01/func/sub-01_task-x_physio.tsv.gz', 'task-x_sbref.json']) assert.ok(!r.includes(p), p)
  for (const p of ['sub-01/func/sub-01_task-x_bold.json', 'sub-01/func/sub-01_task-x_events.tsv', 'task-x_bold.json']) assert.ok(r.includes(p), p)
})
test('suffix-less top-level json is not pulled in; README only with doc endings', () => {
  const r = paths(withCompanions([sfx[0]], sfx, 'get'))
  assert.ok(!r.includes('T1w.json') && !r.includes('README.exe') && r.includes('README.md'))
})

test('files without any name-value pair never pair with each other', () => {
  const list = [f('sub-01/anat/data.csv'), f('sub-01/anat/data.json'), f('sub-01/anat/notes.txt')]
  assert.deepEqual(paths(withCompanions([list[0]], list, 'get')), ['sub-01/anat/data.csv'])
  assert.deepEqual(paths(withCompanions([list[2]], list, 'get')), ['sub-01/anat/notes.txt'])
})

test('toggleValue adds and removes a tick without touching other groups, and survives prototype names', () => {
  const sel = { sub: new Set(['sub-01']) }
  const a = toggleValue(sel, 'sub', 'sub-02', true)
  assert.deepEqual([...a.sub], ['sub-01', 'sub-02'])
  assert.deepEqual([...sel.sub], ['sub-01']) // input untouched
  assert.deepEqual([...toggleValue(a, 'sub', 'sub-01', false).sub], ['sub-02'])
  for (const key of ['constructor', 'toString', '__proto__']) {
    const t = toggleValue({}, key, 'x', true)
    assert.deepEqual([...Object.getOwnPropertyDescriptor(t, key).value], ['x'], key)
  }
})



// Choose data: subjects, sessions and modalities; each modality holds the list of what is in it.
const group = (groups, key) =>
  groups.find((g) => g.key === key) ?? groups.flatMap((g) => g.inside ?? []).find((g) => g?.key === key)
const tick = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, new Set(v)]))
const study = [
  f('sub-01/ses-1/anat/sub-01_ses-1_acq-mprage_T1w.nii.gz'),
  f('sub-01/ses-1/func/sub-01_ses-1_task-rs_bold.nii.gz'),
  f('sub-01/ses-1/func/sub-01_ses-1_task-rs_sbref.nii.gz'),
  f('sub-01/ses-1/physio/sub-01_ses-1_recording-ecg_physio.edf', true),
  f('sub-01/ses-3/func/sub-01_ses-3_task-rs_physio.tsv.gz'),
  f('sub-02/ses-1/fmap/sub-02_ses-1_acq-cmrr_dir-PA_epi.nii.gz'),
  f('sub-02/ses-2/physio/sub-02_ses-2_recording-ecg_physio.edf'),
  f('sub-02/ses-1/func/sub-02_ses-1_task-nback_run-1_bold.nii.gz'),
  f('sub-02/ses-1/func/sub-02_ses-1_task-nback_run-2_bold.nii.gz'),
  f('sub-02/ses-1/func/sub-02_ses-1_task-nback_run-10_bold.nii.gz')
]
const selected = (selection, files = study) => selectFiles(files, selection, 'get').map((x) => x.path.split('/').at(-1))

test('every modality holds what is in it, ticked or not; there are no further lists', () => {
  const g = buildFilterGroups(study, tick({ ses: ['3'] }))
  assert.deepEqual(group(g, 'modality').inside.map((list) => list.key), ['without:func'])
  assert.deepEqual(group(g, 'modality').inside[0].labels, ['rs · physio'])
})

test('subjects, sessions, modalities and run are offered', () => {
  const g = buildFilterGroups(study)
  assert.deepEqual(keys(g), ['sub', 'ses', 'modality', 'run'])
  assert.deepEqual(group(g, 'modality').values, ['anat', 'fmap', 'func'])
  assert.deepEqual(group(g, 'run').values, ['1', '2', '10'])
})

test('a physio folder is listed under func, with every session that has physio', () => {
  const g = buildFilterGroups(study, tick({ modality: ['func'] }))
  const kinds = group(g, 'without:func')
  assert.equal(kinds.title, 'func')
  assert.equal(kinds.exclude, true)
  assert.deepEqual(kinds.labels, ['ecg · physio (physio folder)', 'nback · bold', 'rs · bold', 'rs · physio', 'rs · sbref'])
  assert.deepEqual(group(g, 'ses').values, ['1', '2', '3'])
  assert.deepEqual(keys(g), ['sub', 'ses', 'modality', 'run'])
})

test('without any func data, physio stays a modality of its own', () => {
  const only = [f('sub-01/physio/sub-01_task-rest_physio.tsv.gz'), f('sub-01/survey/sub-01_task-ads_survey.tsv')]
  assert.deepEqual(group(buildFilterGroups(only), 'modality').values, ['physio', 'survey'])
})

test('PRISM modalities open the same kind of list', () => {
  const prism = [
    f('sub-01/survey/sub-01_task-ads_survey.tsv'), f('sub-01/survey/sub-01_task-maia_survey.tsv'),
    f('sub-01/biometrics/sub-01_task-hgs_biometrics.tsv')
  ]
  const g = buildFilterGroups(prism, tick({ modality: ['survey', 'biometrics'] }))
  assert.deepEqual(group(g, 'without:survey').labels, ['ads · survey', 'maia · survey'])
  assert.deepEqual(group(g, 'without:biometrics').labels, ['hgs · biometrics'])
  assert.deepEqual(group(g, 'modality').inside.map((list) => list.key), ['without:biometrics', 'without:survey'])
})

test('a ticked modality takes everything in it; unticking a kind leaves just that out', () => {
  let sel = toggleValue({}, 'modality', 'func', true)
  assert.equal(selected(sel).length, 7) // 6 missing in func, plus the missing ECG file from the physio folder
  const ecg = group(buildFilterGroups(study, sel), 'without:func').values[0]
  sel = toggleValue(sel, 'without:func', ecg, false)
  assert.ok(!selected(sel).includes('sub-02_ses-2_recording-ecg_physio.edf'))
  assert.equal(selected(sel).length, 6)
  assert.equal(selected(toggleValue(sel, 'without:func', ecg, true)).length, 7)
})

test('None leaves the whole list out, All brings it back, and unticking the modality forgets the unticked kinds', () => {
  const on = tick({ modality: ['func'] })
  const values = group(buildFilterGroups(study, on), 'without:func').values
  const none = setGroup(on, 'without:func', values, false)
  assert.deepEqual(selected(none), [])
  assert.equal(group(buildFilterGroups(study, none), 'without:func').values.length, values.length) // still there to tick
  assert.equal(selected(setGroup(none, 'without:func', values, true)).length, 7)
  const again = toggleValue(toggleValue(none, 'modality', 'func', false), 'modality', 'func', true)
  assert.equal(selected(again).length, 7)
  assert.equal(selected(setGroup(setGroup(none, 'modality', ['func'], false), 'modality', ['func'], true)).length, 7)
  assert.deepEqual([...setGroup({}, 'sub', ['01', '02'], true).sub], ['01', '02'])
})

test('ticking a kind in an unticked modality takes only that kind', () => {
  const values = group(buildFilterGroups(study), 'without:func').values
  const rsBold = values.find((v) => v === 'task-rs_bold')
  const sel = toggleValue({}, 'without:func', rsBold, true, values)
  assert.deepEqual([...sel.modality], ['func'])
  assert.deepEqual(selected(sel), ['sub-01_ses-1_task-rs_bold.nii.gz'])
  // unticking it again must not turn into "no modality filter", which would take everything
  assert.deepEqual(selected(toggleValue(sel, 'without:func', rsBold, false, values)), [])
})

test('All inside an unticked modality ticks it with everything; None there changes nothing', () => {
  const values = group(buildFilterGroups(study), 'without:func').values
  assert.equal(selected(setGroup({}, 'without:func', values, true)).length, 7)
  const none = setGroup({}, 'without:func', values, false)
  assert.deepEqual(selected(none), [])
  assert.equal(selected(toggleValue(none, 'modality', 'func', true)).length, 7)
})

test('a folder whose name starts with a dot is not a modality', () => {
  const g = buildFilterGroups([f('sub-01/anat/sub-01_T1w.nii.gz'), f('sub-01/.datalad/config')])
  assert.deepEqual(group(g, 'modality').values, ['anat'])
})

test('Run narrows only files that have a run', () => {
  const both = selected(tick({ modality: ['func', 'anat'], run: ['2'] }))
  assert.ok(both.includes('sub-02_ses-1_task-nback_run-2_bold.nii.gz'))
  assert.ok(!both.includes('sub-02_ses-1_task-nback_run-1_bold.nii.gz'))
  assert.ok(both.includes('sub-01_ses-1_acq-mprage_T1w.nii.gz'), 'no run, so Run leaves it in')
  assert.deepEqual(selected(tick({ run: ['2'] })), ['sub-02_ses-1_task-nback_run-2_bold.nii.gz'], 'Run alone takes only that run')
})

test('each list offers only what fits the other ticks, and a ticked value stays visible', () => {
  const g = buildFilterGroups(study, tick({ sub: ['01'], modality: ['func'] }))
  assert.equal(group(g, 'run'), undefined)
  assert.deepEqual(group(g, 'without:func').labels, ['ecg · physio (physio folder)', 'rs · bold', 'rs · physio', 'rs · sbref'])
  assert.deepEqual(group(g, 'sub').values, ['01', '02'])
  const t = buildFilterGroups(study, tick({ sub: ['01'], run: ['9'] }))
  assert.deepEqual(group(t, 'run').values, ['9'])
})

test('prototype-named modalities and name parts, and non-ASCII names, work', () => {
  const odd = [f('sub-ä01/constructor/sub-ä01_toString-ö_bold.nii'), f('sub-ö02/__proto__/sub-ö02_bold.nii')]
  const sel = toggleValue({}, 'modality', 'constructor', true)
  assert.deepEqual(group(buildFilterGroups(odd, sel), 'without:constructor').labels, ['ö · bold'])
  assert.equal(selectFiles(odd, sel, 'get').length, 1)
  assert.equal(selectFiles(odd, toggleValue({}, 'modality', '__proto__', true), 'get').length, 1)
  assert.deepEqual(selectFiles(odd, { valueOf: new Set(['a']) }, 'get'), [])
})

test('50000 files build the lists, with ticks, in under 1000 ms', () => {
  const many = Array.from({ length: 50000 }, (_, i) => f(`sub-${i % 500}/ses-${i % 3}/func/sub-${i % 500}_ses-${i % 3}_task-t${i % 5}_run-${i % 7}_bold.nii.gz`))
  const t0 = performance.now()
  const g = buildFilterGroups(many, tick({ sub: ['1', '2'], ses: ['1'], modality: ['func'], run: ['1'] }))
  assert.ok(performance.now() - t0 < 1000)
  assert.ok(g.length > 0)
})

// Files stored in git are always on the computer. They are shown, never downloaded and never removed.
const stored = [
  { path: 'sub-01/func/sub-01_task-rest_bold.nii.gz', present: false, bytes: 10 },
  { path: 'sub-01/func/sub-01_task-rest_bold.json', present: true, bytes: null, kept: true },
  { path: 'sub-01/func/sub-01_task-rest_physio.tsv.gz', present: true, bytes: null, kept: true },
  { path: 'sub-01/survey/sub-01_task-mood_survey.tsv', present: true, bytes: null, kept: true },
  { path: 'sub-01/sub-01_scans.tsv', present: true, bytes: null, kept: true },
  { path: 'README', present: true, bytes: null, kept: true }
]

test('files stored in git are listed with their modality, as already here and without a box', () => {
  const groups = buildFilterGroups(listable(stored), { modality: new Set(['func', 'survey']) })
  const byKey = (key) => group(groups, key)
  assert.deepEqual(byKey('modality').values, ['func', 'survey'])
  assert.deepEqual(byKey('modality').labels, ['func', 'survey (already on your computer)'])
  assert.deepEqual(byKey('without:func').labels, ['rest · bold'])
  assert.deepEqual(byKey('without:func').kept, ['rest · physio'])
  assert.deepEqual(byKey('without:survey').values, [])
  assert.deepEqual(byKey('without:survey').kept, ['mood · survey'])
})

test('files outside modality folders that are stored in git are left out of the chooser', () => {
  assert.deepEqual(listable(stored).map((f) => f.path), stored.slice(0, 4).map((f) => f.path))
})

test('files stored in git are never downloaded or freed, but they count as fitting the ticks', () => {
  const selection = { modality: new Set(['func', 'survey']) }
  assert.deepEqual(selectFiles(stored, selection, 'drop'), [])
  assert.equal(selectFiles(stored, selection, 'kept').length, 3)
  const here = { path: 'sub-01/func/sub-01_task-rest_bold.nii.gz', present: true, bytes: 10 }
  const all = [here, ...stored.slice(1)]
  assert.deepEqual(withCompanions([here], all, 'drop'), [here])
})
