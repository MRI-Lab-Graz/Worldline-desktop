import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { mkdtemp, mkdir, readFile, symlink, writeFile, lstat } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { basename, join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'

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

test('refuses when project.json is a folder or a link', async () => {
  const root = await fresh()
  await mkdir(join(root, 'project.json'))
  await assert.rejects(adapter().ensurePrismMarker(root), /project\.json/)
  assert.ok((await lstat(join(root, 'project.json'))).isDirectory())

  const linked = await fresh()
  const target = join(await fresh(), 'elsewhere.json')
  await writeFile(target, '{"name":"Elsewhere"}')
  try {
    await symlink(target, join(linked, 'project.json'))
  } catch {
    return // Windows without the right to make links: the folder case above still ran
  }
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
