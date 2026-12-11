import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { citationText, originNote } from '../src/gui/renderer/provenance.js'
import { renderActionButton } from '../src/gui/renderer/file-badges.js'

const adapter = new DataLadAdapter()
const read = (path) => readFileSync(new URL(`../src/${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

async function repo(t) {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-origin-ü '))
  t.after(() => rm(dir, { recursive: true, force: true }))
  const git = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8' }).trim()
  git('init', '-q')
  git('config', 'user.email', 'a@example.org')
  git('config', 'user.name', 'A')
  const save = async (name, text, message) => {
    await writeFile(join(dir, name), text)
    git('add', '-A')
    git('commit', '-qm', message)
    return git('log', '-1', '--format=%h')
  }
  return { dir, git, save }
}

test('the last save that changed a file is found, and the Windows "adjusted branch" commit does not count', async (t) => {
  const { dir, save } = await repo(t)
  await save('r é.txt', '1', 'first')
  const second = await save('r é.txt', '2', 'second')
  await save('other.txt', 'x', 'other')
  await save('r é.txt', '3', 'git-annex adjusted branch')
  assert.equal(await adapter.getLastSaveOfFile(dir, 'r é.txt'), second)
})

test('a file no save contains gives null, and a name is never read as a pattern', async (t) => {
  const { dir, save } = await repo(t)
  assert.equal(await adapter.getLastSaveOfFile(dir, 'a.txt'), null) // no save at all yet
  const first = await save('[a].txt', '1', 'first')
  await save('a.txt', '1', 'second')
  assert.equal(await adapter.getLastSaveOfFile(dir, '[a].txt'), first)
  assert.equal(await adapter.getLastSaveOfFile(dir, 'new.txt'), null)
})

test('a path outside the project is refused', async (t) => {
  const { dir } = await repo(t)
  for (const bad of ['', '../x', 'a/../../x', '/etc/passwd', 'C:\\x', 'a\0b', 7]) {
    await assert.rejects(() => adapter.getLastSaveOfFile(dir, bad), /inside the project/, String(bad))
  }
})

test('the new request checks the authorized folders', () => {
  assert.match(read('gui/main.js'), /handle\('adapter:getLastSaveOfFile', async \(_event, payload = \{\}\) => \{\s*requireAuthorizedRoot\(payload\.projectPath\)/)
  assert.match(read('gui/preload.js'), /getLastSaveOfFile: \(projectPath, relativePath\)/)
})

test('the citation names project, version, save and date, and nothing about where it is stored', () => {
  const timestamp = Date.UTC(2026, 11, 11, 12) / 1000
  assert.equal(
    citationText({ title: 'pilot-study-001', version: 'v1.0', saveId: '3f9a2c1', timestamp }),
    'pilot-study-001, version v1.0, save ID 3f9a2c1, 11 December 2026.'
  )
  assert.equal(
    citationText({ title: 'a\u202Eb\nc', version: 'v\u200B1', saveId: 'abc', timestamp }),
    'abc, version v1, save ID abc, 11 December 2026.'
  )
})

test('the note above a save says what it means for the file asked about', () => {
  assert.equal(originNote('out/summary.txt', true), 'The last save that changed out/summary.txt was a recorded run:')
  assert.equal(originNote('notes.md', false), 'notes.md was last saved by hand, not made by a recorded command.')
  assert.equal(originNote(null, false), '')
})

test('every file row offers "How was this file made?"', () => {
  assert.match(renderActionButton({ action: 'origin', label: 'x', title: '' }), /<svg[^>]*><path/)
  assert.match(read('gui/renderer/app.js'), /action: 'origin', label: 'How was this file made\?'/)
})

test('the save details do not show the raw "[DATALAD RUNCMD]" prefix', () => {
  assert.match(read('gui/renderer/app.js'), /class="tm-detail-subject">\$\{escapeHtml\(historyText\(\(details\.subject \?\? ''\)\.replace\('\[DATALAD RUNCMD\] ', ''\)\)\)\}/)
})

// What "Mark" and the History list pick from. A version marked on git-annex's own commit would never be sent.
test('git-annex\'s own "adjusted branch" commit is neither the last save nor a row in History', async (t) => {
  const { dir, save } = await repo(t)
  const real = await save('a.txt', '1', 'my save')
  await save('a.txt', '2', 'git-annex adjusted branch')
  assert.equal((await adapter.getLastCommit(dir)).commitHash, real)
  assert.deepEqual((await adapter.listRecentCommits(dir)).commits.map((c) => c.commitHash), [real])
})
