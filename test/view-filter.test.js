import test from 'node:test'
import assert from 'node:assert/strict'
import { isHiddenInView } from '../src/gui/renderer/view-filter.js'

const hidden = (path, mode, showRaw = false) => isHiddenInView(path, { mode, showRaw })

test('raw data view hides derivatives and everything below it, whatever the capitals', () => {
  assert.equal(hidden('derivatives', 'raw'), true)
  assert.equal(hidden('Derivatives/fmriprep/sub-01/x.nii', 'raw'), true)
  assert.equal(hidden('sub-01', 'raw'), false)
  assert.equal(hidden('code/derivatives', 'raw'), false)
  assert.equal(hidden('derivatives-notes.txt', 'raw'), false)
})

test('analysis view hides the raw data until asked, but keeps derivatives, code and top-level files', () => {
  for (const path of ['sub-01', 'sub-01/anat/x.nii.gz', 'sourcedata', 'sourcedata/dicom/a.dcm']) assert.equal(hidden(path, 'analysis'), true, path)
  for (const path of ['derivatives', 'derivatives/a/sub-01/y.tsv', 'code', 'README', 'dataset_description.json']) assert.equal(hidden(path, 'analysis'), false, path)
  assert.equal(hidden('sub-01', 'analysis', true), false)
})

test('no filter when the folder is not shown as raw data or an analysis', () => {
  assert.equal(hidden('derivatives', undefined), false)
  assert.equal(hidden('sub-01', 'other'), false)
})
