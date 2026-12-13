import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, mkdir, symlink } from 'node:fs/promises'
import { readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { skipUnlessSymlinks } from './helpers-symlink.js'

const adapter = new DataLadAdapter({ runner: { run: async () => ({ failed: true }) } })
const folder = async (...names) => {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-docs-'))
  for (const name of names) await writeFile(join(dir, name), 'x')
  return dir
}

test('README and LICENSE are found by name, in any letter case, with or without an ending', async () => {
  assert.deepEqual(await adapter.readTopLevelDocs(await folder()), { readme: false, license: false })
  for (const name of ['README', 'README.md', 'readme.txt', 'Readme.rst']) {
    assert.equal((await adapter.readTopLevelDocs(await folder(name))).readme, true, name)
  }
  for (const name of ['LICENSE', 'license.md', 'LICENCE.txt', 'COPYING']) {
    assert.equal((await adapter.readTopLevelDocs(await folder(name))).license, true, name)
  }
})

test('other names, folders and files deeper down do not count', async () => {
  const dir = await folder('READMEFIRST', 'license_plates.csv')
  await mkdir(join(dir, 'README'))
  await mkdir(join(dir, 'code'))
  await writeFile(join(dir, 'code', 'LICENSE'), 'x')
  assert.deepEqual(await adapter.readTopLevelDocs(dir), { readme: false, license: false })
})

test('a folder that cannot be read answers null', async () => {
  assert.equal(await adapter.readTopLevelDocs(join(await folder(), 'gone')), null)
})

test('an annexed (locked) file counts even without its content; any other link does not', { skip: skipUnlessSymlinks }, async () => {
  const annexed = await folder()
  await symlink('.git/annex/objects/Xx/Yy/MD5E-s3--abc.md/MD5E-s3--abc.md', join(annexed, 'README.md'))
  assert.equal((await adapter.readTopLevelDocs(annexed)).readme, true)
  const other = await folder('secret')
  await symlink(join(other, 'secret'), join(other, 'LICENSE'))
  assert.equal((await adapter.readTopLevelDocs(other)).license, false)
})

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

test('the read is reached only for authorized folders, and the list is given the answer', () => {
  const main = read('src/gui/main.js')
  assert.match(main, /handle\('adapter:readTopLevelDocs', async \(_event, projectPath\) => \{\s*requireAuthorizedRoot\(projectPath\)\s*return adapter\.readTopLevelDocs\(projectPath\)/)
  assert.match(read('src/gui/preload.js'), /readTopLevelDocs: \(projectPath\) => ipcRenderer\.invoke\('adapter:readTopLevelDocs', projectPath\)/)
  const app = read('src/gui/renderer/app.js')
  assert.match(app, /api\.readTopLevelDocs\(projectPath\)/)
  assert.match(app, /docs: state\.topLevelDocs/)
})

test('a fixed note under the list says that personal data is not checked', () => {
  const html = read('src/gui/renderer/index.html')
  const list = html.indexOf('id="publish-checklist"')
  const note = html.indexOf('This list cannot check for personal data. Look for names, birth dates and faces in scans (defacing).')
  assert.ok(list !== -1 && note > list && note < html.indexOf('Where to publish'))
})
