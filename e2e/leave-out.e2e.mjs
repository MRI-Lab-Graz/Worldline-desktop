// A stray file in a BIDS study: the problem is said plainly, and one button leaves the file out of the check.
// Fake validator (POSIX only).
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, readFile, realpath, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'

const skip = process.platform === 'win32' ? 'fake validator is a shell script' : false
let app
let projectPath

test.before(async () => {
  if (skip) return
  projectPath = join(await realpath(await mkdtemp(join(tmpdir(), 'dlad-e2e-leaveout-'))), 'study')
  const env = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x.io', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x.io' }
  execFileSync('datalad', ['create', '-c', 'text2git', projectPath], { stdio: 'ignore', env })
  await writeFile(join(projectPath, 'dataset_description.json'), '{"Name":"x","BIDSVersion":"1.9.0"}')
  await writeFile(join(projectPath, 'notes.docx'), 'meeting notes')
  execFileSync('datalad', ['-C', projectPath, 'save', '-m', 'bids'], { stdio: 'ignore', env })
  app = await launchApp({ trustedPaths: [projectPath] })
  const bin = join(app.userDataDir, 'env', 'bin')
  await mkdir(bin, { recursive: true })
  const fake = `#!/bin/sh
[ "$1" = --version ] && { echo 1.0.0; exit 0; }
if grep -qx '/notes.docx' "$1/.bidsignore" 2>/dev/null; then echo '{"valid":true,"issues":[],"summary":{"errors":0}}'; exit 0; fi
echo "{\\"valid\\":false,\\"issues\\":[{\\"code\\":\\"BIDS_NOT_INCLUDED\\",\\"severity\\":\\"ERROR\\",\\"file_path\\":\\"$1/notes.docx\\",\\"message\\":\\"[BIDS] NOT_INCLUDED\\"}],\\"summary\\":{\\"errors\\":1}}"
exit 1
`
  await writeFile(join(bin, 'prism-validator'), fake)
  await chmod(join(bin, 'prism-validator'), 0o755)
  await app.openProject(projectPath)
})
test.after(async () => { await app?.close() })

const lines = () => app.page.evaluate(() => [...document.querySelectorAll('#save-validity-problems li')].map((li) => li.textContent))

test('the problem names the file, and Leave out of the check settles it', { skip }, async () => {
  await app.page.waitForFunction(() => document.querySelector('#save-validity-problems button'), undefined, { timeout: 90_000 })
  assert.deepEqual(await lines(), ['notes.docx: is not part of the BIDS layout Leave out of the check'])
  assert.match(await app.page.textContent('#save-validity-leaveout-hint'), /still saved and sent/)
  await app.page.evaluate(() => document.querySelector('#save-validity-problems button').click())
  await app.page.waitForFunction(() => /no problems found/.test(document.getElementById('save-validity-text').textContent), undefined, { timeout: 90_000 })
  assert.equal(await readFile(join(projectPath, '.bidsignore'), 'utf8'), '/notes.docx\n')
  assert.equal(await app.page.evaluate(() => document.getElementById('save-validity-leaveout-hint').hidden), true)
})
