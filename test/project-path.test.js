import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { joinProjectPath, existingFolderProblem, describeFoundStudy, asksIfBids } from '../src/gui/renderer/project-path.js'

// Windows checkouts have CRLF line endings.
const read = (p) => readFileSync(new URL(`../src/gui/renderer/${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('joins location and name with the separator the location uses', () => {
  assert.deepEqual(joinProjectPath('/Users/ana/work', 'my-study'), { path: '/Users/ana/work/my-study' })
  assert.deepEqual(joinProjectPath('/Users/ana/work/', ' my study '), { path: '/Users/ana/work/my study' })
  assert.deepEqual(joinProjectPath('C:\\Users\\ana', 'study'), { path: 'C:\\Users\\ana\\study' })
  assert.deepEqual(joinProjectPath('/', 'study'), { path: '/study' })
})

test('a missing location or name is an error, never a path', () => {
  assert.match(joinProjectPath('', 'study').error, /location/i)
  assert.match(joinProjectPath('/a', '  ').error, /name/i)
})

test('a name cannot escape the location', () => {
  for (const name of ['..', '.', 'a/b', 'a\\b', '../x']) {
    assert.match(joinProjectPath('/a', name).error, /name/i, name)
  }
})

test('Create Project has Location and Project name fields, and the click handler uses the joined path', () => {
  const html = read('index.html')
  assert.match(html, /id="create-project-name"/)
  assert.match(html, /id="create-project-target"/)
  const app = read('app.js')
  const handler = app.slice(app.indexOf("elements.createProjectButton.addEventListener('click'"))
  assert.match(handler.slice(0, 600), /createTargetPath\(\)/)
  const target = app.slice(app.indexOf('function createTargetPath'))
  assert.match(target.slice(0, 300), /joinProjectPath\(/)
})

const missing = { exists: false, isEmpty: true }
const empty = { exists: true, isDirectory: true, isEmpty: true, isRepository: false }
const study = { exists: true, isDirectory: true, isEmpty: false, isRepository: false, study: 'plain', subjects: 0 }

test('a new project or a copy needs a free place; a folder in the way is never taken over', () => {
  for (const mode of ['new', 'remote']) {
    assert.equal(existingFolderProblem(missing, { mode }), '', 'missing is fine')
    assert.equal(existingFolderProblem(empty, { mode }), '', 'empty is fine')
    assert.match(existingFolderProblem({ ...study, study: 'bids' }, { mode }), /already exists/i)
    assert.equal(existingFolderProblem(null, { mode }), '', 'no information yet: let DataLad decide')
  }
  assert.match(existingFolderProblem(study, { mode: 'new' }), /Use a study folder I already have/)
})

test('using a study folder needs a real, filled folder that is not yet under Git or DataLad', () => {
  const problem = (candidate) => existingFolderProblem(candidate, { mode: 'existing' })
  assert.equal(problem(study), '')
  assert.match(problem(null), /could not look/i)
  assert.match(problem(missing), /no folder/i)
  assert.match(problem({ exists: true, isEmpty: false }), /not a folder/i)
  assert.match(problem(empty), /empty/i)
  assert.match(problem({ ...study, isRepository: true }), /Open Project/)
})

test('what was found in the folder is said before anything happens', () => {
  assert.match(describeFoundStudy({ ...study, study: 'bids', subjects: 24 }), /BIDS study, 24 subject folders/)
  assert.match(describeFoundStudy({ ...study, study: 'bids', subjects: 1 }), /1 subject folder\./)
  assert.match(describeFoundStudy({ ...study, study: 'prism', subjects: 0 }), /PRISM study/)
  assert.match(describeFoundStudy(study), /ordinary folder/)
  assert.match(describeFoundStudy({ ...study, subjects: 3 }), /ordinary folder with 3 subject folders[\s\S]*BIDS study, tick/)
  assert.match(describeFoundStudy({ ...study, subjects: 1 }), /with 1 subject folder\./)
})

test('only an ordinary folder with subject folders is asked whether it is a BIDS study', () => {
  assert.equal(asksIfBids({ ...study, subjects: 2 }), true)
  for (const candidate of [study, { ...study, study: 'bids', subjects: 2 }, { ...study, study: 'prism', subjects: 2 },
    { ...study, subjects: 2, isRepository: true }, missing, null]) assert.equal(asksIfBids(candidate), false, JSON.stringify(candidate))
  assert.match(read('index.html'), /<input type="checkbox" id="create-project-found-bids" \/>/) // never ticked for the person
})

test('Create Project offers three plain choices and no longer talks about looking like BIDS', () => {
  const html = read('index.html')
  for (const text of ['Start a new, empty project', 'Use a study folder I already have', 'Copy a project from a server or website', 'This will be a BIDS study']) assert.ok(html.includes(text), text)
  assert.doesNotMatch(html + read('app.js'), /If it looks like a BIDS/)
})

test('using a study folder saves nothing of it, and only the person\'s tick writes the BIDS marker', () => {
  const app = read('app.js')
  const start = app.indexOf('async function runUseExistingFolder')
  const body = app.slice(start, app.indexOf('\n}\n', start))
  assert.match(body, /force: true/)
  assert.match(body, /if \(saysBids\) await api\.ensureBidsMarker/)
  assert.equal(body.match(/ensureBidsMarker/g).length, 1)
  assert.doesNotMatch(body, /'save'|nestSubdatasets|nestBidsCandidates/)
})

test('Create Project refuses an existing non-empty folder before running DataLad, and warns while typing', () => {
  const app = read('app.js')
  const handler = app.slice(app.indexOf("elements.createProjectButton.addEventListener('click'"))
  const check = handler.indexOf('await checkCreateProjectBidsCandidate(')
  const problem = handler.indexOf('existingFolderProblem(')
  const run = handler.indexOf('await runCreate')
  assert.ok(check !== -1 && problem > check && run > problem, 'inspect, then refuse, then run')
  const live = app.slice(app.indexOf('async function onCreateProjectTargetChanged'), app.indexOf('wireFolderPicker(elements.pickCreateProjectPathButton'))
  assert.match(live, /existingFolderProblem\(/)
})
