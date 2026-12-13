import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, symlink, writeFile, lstat } from 'node:fs/promises'
import { execFileSync } from 'node:child_process'
import { skipUnlessSymlinks } from './helpers-symlink.js'
import { existsSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { interpretReport } from '../src/datalad/prism-gate.js'
import { markerFailedNote } from '../src/gui/renderer/project-path.js'

const adapter = () => new DataLadAdapter({ runner: { run: async () => ({ exitCode: 0, stdout: '', stderr: '' }) } })
const fresh = () => mkdtemp(join(tmpdir(), 'dlad-prism-marker-'))
// Windows checkouts have CRLF line endings.
const read = (p) => readFileSync(new URL(`../${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('creates project.json with name and TaskDefinitions when missing', async () => {
  const root = await fresh()
  const result = await adapter().ensurePrismMarker(root)
  assert.deepEqual(result, { created: true, markerPath: join(root, 'project.json') })
  const written = JSON.parse(await readFile(join(root, 'project.json'), 'utf8'))
  assert.equal(written.name, basename(root))
  assert.deepEqual(written.TaskDefinitions, {})
  const named = await fresh()
  await adapter().ensurePrismMarker(named, { name: '  Sleep study ' })
  assert.equal(JSON.parse(await readFile(join(named, 'project.json'), 'utf8')).name, 'Sleep study')
})

// Source: PRISM Studio _create_project_metadata (project_manager.py) and new_marker() (prism_marker.py), minus what the
// app cannot know (icon, app.last_opened, authors, the study texts PRISM Studio asks for).
test('matches the shape PRISM Studio writes (same keys, required TaskDefinitions present)', async () => {
  const root = await fresh()
  await adapter().ensurePrismMarker(root)
  const written = JSON.parse(await readFile(join(root, 'project.json'), 'utf8'))
  assert.deepEqual(Object.keys(written), ['name', 'paths', 'governance', 'TaskDefinitions', 'PRISM'])
  assert.deepEqual(written.paths, { sourcedata: 'sourcedata' })
  assert.deepEqual(written.governance, { funding: [], ethics_approvals: [], contacts: [], preregistration: '', data_access: '', notes: '' })
  assert.deepEqual(Object.keys(written.PRISM), ['Version'])
  // The PRISM that adds the marker: the validator version the app ships, so the two can never disagree.
  const pinned = read('build/prism-requirements.txt').match(/^prism-validator==(\d+\.\d+\.\d+)/m)[1]
  assert.equal(written.PRISM.Version, pinned)
})

test('leaves an existing project.json untouched', async () => {
  const root = await fresh()
  await writeFile(join(root, 'project.json'), '{"name":"Theirs"}')
  const result = await adapter().ensurePrismMarker(root)
  assert.equal(result.created, false)
  assert.equal(await readFile(join(root, 'project.json'), 'utf8'), '{"name":"Theirs"}')
})

test('refuses when project.json is a folder', async () => {
  const root = await fresh()
  await mkdir(join(root, 'project.json'))
  await assert.rejects(adapter().ensurePrismMarker(root), /project\.json/)
  assert.ok((await lstat(join(root, 'project.json'))).isDirectory())
})

test('refuses when project.json is a link', { skip: skipUnlessSymlinks }, async () => {
  const linked = await fresh()
  const target = join(await fresh(), 'elsewhere.json')
  await writeFile(target, '{"name":"Elsewhere"}')
  await symlink(target, join(linked, 'project.json'))
  await assert.rejects(adapter().ensurePrismMarker(linked), /project\.json/)
  assert.equal(await readFile(target, 'utf8'), '{"name":"Elsewhere"}')
})

test('the Create form offers one choice: ordinary, BIDS or PRISM (no separate BIDS checkbox)', () => {
  const html = read('src/gui/renderer/index.html')
  assert.doesNotMatch(html, /id="create-project-bids"/)
  assert.doesNotMatch(html, /This will be a BIDS study/)
  const kinds = [...html.matchAll(/<input type="radio" name="create-project-kind"[^>]*value="(\w+)"[^>]*>/g)]
  assert.deepEqual(kinds.map((m) => m[1]), ['plain', 'bids', 'prism'])
  assert.match(kinds[0][0], /checked/, 'Ordinary folder is the default')
  for (const text of ['Kind of project', 'Ordinary folder', 'BIDS study', 'PRISM study']) assert.ok(html.includes(text), text)
})

const createBody = () => {
  const app = read('src/gui/renderer/app.js')
  const start = app.indexOf('async function runCreateNewProject')
  return app.slice(start, app.indexOf('\n}\n', start))
}

test('PRISM choice writes BIDS marker first, then project.json', () => {
  const body = createBody()
  const bids = body.indexOf('api.ensureBidsMarker(')
  const prism = body.indexOf('api.ensurePrismMarker(')
  assert.ok(bids !== -1 && prism > bids, 'BIDS marker, then project.json')
  assert.match(body, /kind === 'prism'[\s\S]{0,40}api\.ensurePrismMarker\(/)
  const preload = read('src/gui/preload.js')
  assert.match(preload, /ensurePrismMarker: \(projectPath, metadata\) =>\s*ipcRenderer\.invoke\('adapter:ensurePrismMarker', \{ projectPath, metadata \}\)/)
  const main = read('src/gui/main.js')
  const handler = main.slice(main.indexOf("handle('adapter:ensurePrismMarker'"))
  assert.match(handler.slice(0, 200), /requireAuthorizedRoot\(payload\.projectPath\)\s*return adapter\.ensurePrismMarker\(payload\.projectPath, payload\.metadata\)/)
})

test('BIDS choice writes only the BIDS marker; ordinary writes neither', () => {
  const body = createBody()
  assert.match(body, /kind !== 'plain'[\s\S]{0,40}api\.ensureBidsMarker\(/)
  assert.match(body, /kind !== 'plain' \? \{ targetPath, procedure: BIDS_PROCEDURE \} : \{ targetPath \}/)
  assert.doesNotMatch(body, /createProjectBids\b/)
})

// PRISM (PRISM301) requires DatasetType; PRISM Studio writes "raw". A valid optional BIDS field, so BIDS gets it too.
test('the BIDS marker names DatasetType raw, which PRISM requires', async () => {
  const root = await fresh()
  await adapter().ensureBidsMarker(root)
  assert.equal(JSON.parse(await readFile(join(root, 'dataset_description.json'), 'utf8')).DatasetType, 'raw')
})

// PRISM also requires Authors (at least 1) and Keywords (at least 3). The app does not know them, so it asks.
test('the authors and keywords the person typed are written into the description, and nothing else is made up', async () => {
  const root = await fresh()
  await adapter().ensureBidsMarker(root, { authors: [' Ada Lovelace ', '', 'Müller, Jörg'], keywords: ['memory', ' fMRI', 'ageing', ''] })
  const written = JSON.parse(await readFile(join(root, 'dataset_description.json'), 'utf8'))
  assert.deepEqual(written.Authors, ['Ada Lovelace', 'Müller, Jörg'])
  assert.deepEqual(written.Keywords, ['memory', 'fMRI', 'ageing'])
  const bare = await fresh()
  await adapter().ensureBidsMarker(bare, { authors: [''], keywords: [] })
  assert.deepEqual(Object.keys(JSON.parse(await readFile(join(bare, 'dataset_description.json'), 'utf8'))), ['Name', 'DatasetType', 'BIDSVersion'])
})

test('a description that already has authors keeps them', async () => {
  const root = await fresh()
  await writeFile(join(root, 'dataset_description.json'), '{"Name":"x","Authors":["Theirs"]}')
  await adapter().ensureBidsMarker(root, { authors: ['Mine'], keywords: ['a', 'b', 'c'] })
  const written = JSON.parse(await readFile(join(root, 'dataset_description.json'), 'utf8'))
  assert.deepEqual([written.Authors, written.Keywords], [['Theirs'], ['a', 'b', 'c']])
})

// The validator the app installs, on this computer. Skipped where it is not installed (CI).
const installed = [
  join(homedir(), 'Library', 'Application Support', 'worldline-desktop', 'env', 'bin', 'prism-validator'),
  join(process.env.APPDATA ?? '', 'worldline-desktop', 'env', 'Scripts', 'prism-validator.exe'),
  join(process.env.XDG_CONFIG_HOME ?? join(homedir(), '.config'), 'worldline-desktop', 'env', 'bin', 'prism-validator')
].find((path) => existsSync(path))
test('the real PRISM validator finds the files of a new PRISM project valid', { skip: installed ? false : 'prism-validator not installed', timeout: 300_000 }, async () => {
  const root = await fresh()
  await adapter().ensureBidsMarker(root, { authors: ['A. Researcher'], keywords: ['memory', 'fMRI', 'ageing'] })
  await adapter().ensurePrismMarker(root)
  let stdout
  try {
    stdout = execFileSync(installed, [root, '--bids', '--format', 'json'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'] })
  } catch (error) {
    stdout = error.stdout // exits non-zero when invalid: the report decides, as in the Save check
  }
  assert.deepEqual(interpretReport(stdout), { verdict: 'valid' })
})

test('a marker that could not be written is said in plain words, with the reason', () => {
  const error = new Error("Error invoking remote method 'adapter:ensurePrismMarker': Error: project.json is a folder or a link, not a file. Nothing was written.")
  assert.equal(markerFailedNote('prism', error),
    'The project was made, but it could not be marked as a PRISM study: project.json is a folder or a link, not a file. Nothing was written. Try again or ask for help.')
  assert.equal(markerFailedNote('bids', new Error('EACCES: permission denied')),
    'The project was made, but it could not be marked as a BIDS study: EACCES: permission denied. Try again or ask for help.')
  assert.equal(markerFailedNote('bids', undefined), 'The project was made, but it could not be marked as a BIDS study. Try again or ask for help.')
})

test('after the person chose a kind, a failed marker write is shown, not swallowed', () => {
  const body = createBody()
  assert.doesNotMatch(body, /catch\(\(\) => \{\}\)/)
  assert.match(body, /catch \(error\) \{\s*failure = markerFailedNote\(kind, error\)/)
  assert.match(body, /setLastActionState\(failure, 'error'\)/)
})

test('the PRISM choice says when the Save check starts', () => {
  const html = read('src/gui/renderer/index.html')
  assert.match(html, /From the second Save on, the app checks it with PRISM\./)
  assert.match(html, /id="create-prism-authors"[\s\S]*id="create-prism-keywords"[\s\S]*PRISM asks for both before data can be sent\./)
  assert.doesNotMatch(html, /Each Save checks it with PRISM/)
})
