// Downloading or removing files changes what the validator sees, but nothing git records: the "valid / not valid"
// answer must be asked again, not left as it was. Uses a fake prism-validator (POSIX only) and a real git-annex.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'

const skip = process.platform === 'win32' ? 'fake validator is a shell script' : false
let app

// Valid only while the data file's content is on this computer (-e follows the annex link).
const FAKE = `#!/bin/sh
[ "$1" = "--version" ] && exit 0
if [ -e "$1/data.bin" ]; then
  echo '{"valid":true,"issues":[],"summary":{"errors":0}}'
  exit 0
fi
echo '{"valid":false,"issues":[{"code":"PRISM301","severity":"ERROR","file_path":"data.bin","message":"not here"}],"summary":{"errors":1}}'
exit 1
`

test.before(async () => {
  if (skip) return
  const root = await mkdtemp(join(tmpdir(), 'dlad-e2e-recheck-'))
  const source = join(root, 'source')
  const clone = join(root, 'study')
  const env = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x.io', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x.io' }
  const datalad = (...args) => execFileSync('datalad', args, { stdio: 'ignore', env })
  datalad('create', '-c', 'text2git', source)
  await writeFile(join(source, 'dataset_description.json'), '{"Name":"x","BIDSVersion":"1.9.0"}')
  await writeFile(join(source, 'project.json'), '{"PRISM":{"Version":"1.2.0"}}')
  await writeFile(join(source, 'data.bin'), Buffer.from([0, 1, 2, 3]))
  datalad('-C', source, 'save', '-m', 'add')
  datalad('clone', source, clone)
  app = await launchApp()
  const bin = join(app.userDataDir, 'env', 'bin')
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, 'prism-validator'), FAKE)
  await chmod(join(bin, 'prism-validator'), 0o755)
  await app.openProject(clone)
  await app.page.evaluate(() => { window.confirm = () => true })
})

test.after(async () => {
  await app?.close()
})

const badge = async (ending) => {
  const text = () => app.page.evaluate(() => document.getElementById('current-project-prism-badge').textContent)
  await app.page.waitForFunction(
    (end) => document.getElementById('current-project-prism-badge').textContent.endsWith(end), ending, { timeout: 30_000 })
    .catch(async () => assert.fail(`badge should end with "${ending}", it says "${await text()}"`))
}
const click = (id) => app.page.evaluate((i) => {
  const button = document.getElementById(i)
  if (button.hidden || button.disabled) throw new Error(`${i} cannot be clicked`)
  button.click()
}, id)
const ready = (id) => app.page.waitForFunction((i) => {
  const button = document.getElementById(i)
  return !button.hidden && !button.disabled
}, id, { timeout: 30_000 })

test('after downloading, the data is checked again', { skip }, async () => {
  await badge('✗ 1 problem')
  await ready('files-get-all')
  await click('files-get-all')
  await badge('✓ valid')
})

test('after freeing up space, the data is checked again', { skip }, async () => {
  await ready('files-free-all')
  await click('files-free-all')
  await badge('✗ 1 problem')
})
