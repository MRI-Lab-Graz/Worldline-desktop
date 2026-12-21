// The list of changed files and the file list, driven as the page drives them: one look at a time per project.
import test from 'node:test'
import assert from 'node:assert/strict'
import { appFunctionSource, loadAppFunctions } from './helpers-app-fns.js'
import { createRefreshQueue } from '../src/gui/renderer/latest-wins.js'

const tick = () => new Promise((resolve) => setImmediate(resolve))

function tokens() {
  const latest = {}
  return {
    nextRequestToken: (key) => (latest[key] = (latest[key] ?? 0) + 1),
    isLatestRequestToken: (key, token) => latest[key] === token
  }
}

// Answers are held until release(path).
function held(answer) {
  const asked = []
  const waiting = []
  return {
    asked,
    call: (path) => new Promise((resolve) => { asked.push(path); waiting.push({ path, resolve: () => resolve(answer(path)) }) }),
    release: async (path) => { waiting.splice(waiting.findIndex((entry) => entry.path === path), 1)[0].resolve(); await tick() }
  }
}

function changedFilesPage() {
  const status = held((path) => ({ projectPath: path, files: [] }))
  const state = {}
  const elements = { changedFilesOutput: { innerHTML: '' }, commandOutput: {} }
  const fns = loadAppFunctions(['refreshWorkingTreeStatus', 'loadWorkingTreeStatus'], {
    ...tokens(), state, elements, latestWorkingTreeRefresh: createRefreshQueue(),
    api: { getWorkingTreeStatus: status.call }, loadingPanelHtml: (text) => text,
    renderServerState() {}, renderMergeBanner() {}, syncSelectedChangedPaths() {}, renderChangedFilesSelection() {},
    renderProjectHealth() {}, updateSaveButtonState() {}
  })
  return { status, state, elements, ...fns }
}

test('a waiting refresh of a project that was left neither asks nor draws', async () => {
  const page = changedFilesPage()
  page.refreshWorkingTreeStatus('/a')
  page.refreshWorkingTreeStatus('/a')
  page.refreshWorkingTreeStatus('/b')
  await page.status.release('/b')
  await page.status.release('/a')
  assert.deepEqual(page.status.asked, ['/a', '/b'])
  assert.equal(page.state.workingTreeSnapshot.projectPath, '/b')
})

test('a refresh asked for while one runs gets the newer answer, asked once more', async () => {
  const page = changedFilesPage()
  const first = page.refreshWorkingTreeStatus('/a')
  const second = page.refreshWorkingTreeStatus('/a')
  const third = page.refreshWorkingTreeStatus('/a')
  await page.status.release('/a')
  await page.status.release('/a')
  assert.deepEqual(page.status.asked, ['/a', '/a'])
  assert.equal((await first).projectPath, '/a')
  assert.equal(await second, await third)
})

function fileListPage() {
  const listing = held(() => true)
  const state = { fileOpenDirs: new Set() }
  let drawn = 0
  const fns = loadAppFunctions(['refreshFileBrowser', 'loadFileBrowser'], {
    ...tokens(), state, elements: { filesOutput: {} }, latestFileBrowserRefresh: createRefreshQueue(),
    updateDataPanelVisibility() {}, renderCurrentFileBrowser() { drawn++ },
    loadFileDirectory: (path) => listing.call(path)
  })
  return { listing, state, drawn: () => drawn, ...fns }
}

test('a waiting file list of a project that was left is not loaded', async () => {
  const page = fileListPage()
  page.refreshFileBrowser('/a')
  page.refreshFileBrowser('/a')
  page.refreshFileBrowser('/b')
  await page.listing.release('/b')
  await page.listing.release('/a')
  assert.deepEqual(page.listing.asked, ['/a', '/b'])
})

test('the file list is loaded once more, not once per request', async () => {
  const page = fileListPage()
  page.refreshFileBrowser('/a')
  page.refreshFileBrowser('/a')
  page.refreshFileBrowser('/a')
  await page.listing.release('/a')
  await page.listing.release('/a')
  assert.deepEqual(page.listing.asked, ['/a', '/a'])
  assert.equal(page.drawn(), 2)
})

test('Save looks for files left behind with the shared refresh', () => {
  const save = appFunctionSource('saveProject')
  assert.doesNotMatch(save, /api\.getWorkingTreeStatus/)
  assert.match(save, /unsavedLeftovers\(selectedPaths,/)
})
