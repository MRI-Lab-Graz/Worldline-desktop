// "folder 40 of 122": DataLad says "Finished push of Dataset(...)" on stderr once per folder; those lines are counted.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createPushCounter } from '../src/datalad/result-counter.js'
import { formatFolderProgress } from '../src/gui/renderer/run-activity.js'

test('finished folders are counted across chunks, with Windows line ends', () => {
  const counter = createPushCounter()
  assert.equal(counter.push('[INFO] Determine push target \r\n[INFO] Finished pu'), 0)
  assert.equal(counter.push('sh of Dataset(C:\\data\\sub-01) \r\n'), 1)
  assert.equal(counter.push('[INFO] Finished push of Dataset(/data/sub-02)\n[INFO] Finished push of Dataset(/data)\n'), 3)
})

test('a file name that merely mentions the words is not a finished folder', () => {
  assert.equal(createPushCounter().push('copy(ok): [INFO] Finished push of Dataset(x) (file)\n'), 0)
})

test('the folder being sent is named, never more than there are', () => {
  assert.equal(formatFolderProgress(0, 122), 'folder 1 of 122')
  assert.equal(formatFolderProgress(39, 122), 'folder 40 of 122')
  assert.equal(formatFolderProgress(122, 122), 'folder 122 of 122')
})

test('the running line gets the folder count from a send and keeps the file count beside it', () => {
  const main = readFileSync(new URL('../src/gui/main.js', import.meta.url), 'utf8')
  const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8')
  assert.match(main, /onFolders: /)
  assert.match(app, /formatFolderProgress\(/)
  assert.match(app, /filter\(Boolean\)\.join\(' · '\)/)
})
