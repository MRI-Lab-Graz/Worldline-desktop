// A PRISM project (project.json in HEAD) may only be saved when the validator says it is valid.
// Uses a fake prism-validator seeded into the app's managed env (POSIX only).
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'

const skip = process.platform === 'win32' ? 'fake validator is a shell script' : false
let app
let projectPath

const git = (...args) => execFileSync('git', ['-C', projectPath, ...args], { encoding: 'utf8' })
const commitCount = () => Number(git('rev-list', '--count', 'HEAD'))

const FAKE = `#!/bin/sh
if [ "$1" = --version ]; then echo 'prism-validator 9.9.9'; exit 0; fi
if [ -e "$1/INVALID" ]; then
  echo '{"valid":false,"issues":[{"code":"PRISM301","severity":"ERROR","file_path":"sub-01","message":"missing sidecar"}],"summary":{"errors":1}}'
  exit 1
fi
echo '{"valid":true,"issues":[],"summary":{"errors":0}}'
`

test.before(async () => {
  if (skip) return
  const root = await mkdtemp(join(tmpdir(), 'dlad-e2e-prism-'))
  projectPath = join(root, 'dataset')
  const env = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x.io', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x.io' }
  execFileSync('datalad', ['create', projectPath], { stdio: 'ignore', env })
  await writeFile(join(projectPath, 'dataset_description.json'), '{"Name":"x","BIDSVersion":"1.9.0"}')
  await writeFile(join(projectPath, 'project.json'), '{"PRISM":{"Version":"1.2.0"}}')
  execFileSync('datalad', ['-C', projectPath, 'save', '-m', 'add project.json'], { stdio: 'ignore', env })
  app = await launchApp()
  const bin = join(app.userDataDir, 'env', 'bin')
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, 'prism-validator'), FAKE)
  await chmod(join(bin, 'prism-validator'), 0o755)
  await app.openProject(projectPath)
})

test.after(async () => {
  await app?.close()
})

const save = async (message) => {
  // Save is gray until the change list has caught up with the file just written
  await app.page.waitForFunction(() => !document.getElementById('save-project').disabled, undefined, { timeout: 15_000 })
  await app.page.evaluate((m) => {
    const input = document.getElementById('message')
    input.value = m
    input.dispatchEvent(new Event('input', { bubbles: true }))
    document.getElementById('save-project').click()
  }, message)
}

test('shows the PRISM badge for a project with project.json', { skip }, async () => {
  await app.page.waitForSelector('#current-project-prism-badge:not([hidden])', { timeout: 15_000 })
  await app.page.waitForFunction(() => document.getElementById('current-project-prism-badge').textContent === 'PRISM ✓ valid', undefined, { timeout: 15_000 })
  const title = await app.page.evaluate(() => document.getElementById('current-project-prism-badge').title)
  assert.match(title, /^Checked with prism-validator 9\.9\.9: no problems found\. This study was made with PRISM 1\.2\.0\./)
})

test('a valid project saves, and everything is committed even when the UI deselected a file', { skip }, async () => {
  await writeFile(join(projectPath, 'a.txt'), 'a')
  await writeFile(join(projectPath, 'b.txt'), 'b')
  const before = commitCount()
  // Deselect b.txt behind the UI's back (its checkbox is hidden here): the gated save must still commit it.
  await app.page.waitForSelector('[data-changed-path="b.txt"]', { state: 'attached', timeout: 15_000 })
  await app.page.evaluate(() => document.querySelector('[data-changed-path="b.txt"]').click())
  await app.page.evaluate(() => {
    const button = document.getElementById('save-project')
    window.e2eSteps = []
    new MutationObserver(() => {
      const label = button.textContent.trim()
      if (window.e2eSteps.at(-1) !== label) window.e2eSteps.push(label)
    }).observe(button, { childList: true, characterData: true, subtree: true })
  })
  await save('e2e: valid')
  await app.page.waitForFunction(() => document.getElementById('command-output').textContent.includes('Saved'), undefined, { timeout: 60_000 })
  assert.equal(commitCount(), before + 1)
  assert.equal(git('status', '--porcelain').trim(), '')
  const steps = await app.page.evaluate(() => window.e2eSteps)
  assert.deepEqual(steps.slice(0, 3), ['Looking for changes…', 'Checking your data…', 'Saving…'])
})

test('an invalid project is still saved, and says it is not ready to send', { skip }, async () => {
  // The check that follows the last Save must be over first: running on, it would see the new file and call the project
  // invalid before the click below (the Save check itself is what is tested here).
  await app.page.waitForFunction(() => document.getElementById('save-validity-busy').hidden &&
    document.getElementById('current-project-prism-badge').textContent.endsWith('✓ valid'), undefined, { timeout: 60_000 })
  await writeFile(join(projectPath, 'INVALID'), 'x')
  const before = commitCount()
  await save('e2e: invalid')
  await app.page.waitForFunction(() => document.body.textContent.includes('Not ready to send yet'), undefined, { timeout: 60_000 })
  assert.equal(commitCount(), before + 1)
  // The check that follows shows the problem itself, and Save stays usable: only Send waits for the fix.
  await app.page.waitForFunction(() => document.body.textContent.includes('sub-01: missing sidecar'), undefined, { timeout: 60_000 })
  await writeFile(join(projectPath, 'more.txt'), 'x')
  await app.page.waitForFunction(() => !document.getElementById('save-project').disabled, undefined, { timeout: 15_000 })
})
