// Drives the real app: closed raw data shows its banner, refuses a changed subject file at Save and still saves
// the files around the subjects.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot } from './fixtures.mjs'

// The two files make this a PRISM project, so Save runs the validator first: a fake one that says valid (POSIX
// only; on Windows only the banner is checked).
const skip = process.platform === 'win32' ? 'the fake validator is a shell script' : false
const FAKE = `#!/bin/sh
echo '{"valid":true,"issues":[],"summary":{"errors":0}}'
`
let app
let project
const git = (...args) => execFileSync('git', args, { cwd: project, encoding: 'utf8' }).trim()
const text = (id) => app.page.evaluate((i) => document.getElementById(i).textContent, id)

async function save(file, message) {
  await app.page.waitForSelector(`[data-changed-path="${file}"]`, { state: 'attached', timeout: 30_000 })
  await app.page.evaluate((m) => {
    const input = document.getElementById('message')
    input.value = m
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, message)
  await app.page.waitForFunction(() => !document.getElementById('save-project').disabled, undefined, { timeout: 15_000 })
  await app.page.evaluate(() => document.getElementById('save-project').click())
  await app.page.waitForFunction(() => !document.getElementById('save-project').classList.contains('is-busy') &&
    /Saved|closed/.test(document.getElementById('command-output').textContent), undefined, { timeout: 30_000 })
    .catch(async (error) => { throw new Error(`${error.message}\n${await text('command-output')}\n${await text('last-action-state')}`) })
}

test.before(async () => {
  project = join(await createTempRoot(), 'closed study')
  await mkdir(join(project, 'rawdata', 'sub-01'), { recursive: true })
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'e2e@example.org')
  git('config', 'user.name', 'E2E Test')
  git('config', 'core.autocrlf', 'false')
  await writeFile(join(project, 'dataset_description.json'), JSON.stringify({ Name: 'closed study', BIDSVersion: '1.8.0' }))
  await writeFile(join(project, 'project.json'), JSON.stringify({ PRISM: { Version: '1.0.0' }, RawData: { Status: 'closed' } }))
  await writeFile(join(project, 'rawdata', 'sub-01', 'a.tsv'), 'x\n1\n')
  await writeFile(join(project, 'rawdata', 'participants.tsv'), 'id\nsub-01\n')
  git('add', '.')
  git('commit', '-qm', 'closed project')
  app = await launchApp({ trustedPaths: [project] })
  if (!skip) {
    const bin = join(app.userDataDir, 'env', 'bin')
    await mkdir(bin, { recursive: true })
    await writeFile(join(bin, 'prism-validator'), FAKE)
    await chmod(join(bin, 'prism-validator'), 0o755)
  }
  await app.openProject(project)
})
test.after(async () => { await app?.close() })

test('the banner says the raw data is closed', async () => {
  await app.page.waitForFunction(() => !document.getElementById('view-banner').hidden, undefined, { timeout: 30_000 })
  assert.equal(await text('view-banner'), 'You are working on raw data. The raw data is closed: subject data cannot be changed.')
})

test('a changed subject file is refused at Save, with the reason', { skip }, async () => {
  await writeFile(join(project, 'rawdata', 'sub-01', 'a.tsv'), 'x\n2\n')
  await save('rawdata/sub-01/a.tsv', 'e2e: change a subject')
  assert.match(await text('command-output'), /The raw data is closed\. Reopen it in PRISM Studio to change subject data\./)
  assert.equal(git('log', '--format=%s', '-1'), 'closed project')
})

test('a changed participants.tsv still saves', { skip }, async () => {
  git('checkout', '--', 'rawdata/sub-01/a.tsv')
  await writeFile(join(project, 'rawdata', 'participants.tsv'), 'id\nsub-01\nsub-02\n')
  await save('rawdata/participants.tsv', 'e2e: participants')
  assert.match(await text('command-output'), /Saved/)
  assert.equal(git('log', '--format=%s', '-1'), 'e2e: participants')
})
