// A BIDS project with a server: the buttons say what they do, the check shows the blurred busy window, a valid save
// sends, an invalid save is kept here and not sent. Fake validator (POSIX only).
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
let remotePath

const git = (...args) => execFileSync('git', ['-C', projectPath, ...args], { encoding: 'utf8' })
const serverHead = () => execFileSync('git', ['-C', remotePath, 'rev-parse', 'main'], { encoding: 'utf8' }).trim()

test.before(async () => {
  if (skip) return
  const root = await mkdtemp(join(tmpdir(), 'dlad-e2e-sendsave-'))
  projectPath = join(root, 'dataset')
  remotePath = join(root, 'server.git')
  const env = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x.io', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x.io' }
  execFileSync('git', ['init', '-q', '--bare', '-b', 'main', remotePath])
  execFileSync('datalad', ['create', projectPath], { stdio: 'ignore', env })
  await writeFile(join(projectPath, 'dataset_description.json'), '{"Name":"x","BIDSVersion":"1.9.0"}')
  execFileSync('datalad', ['-C', projectPath, 'save', '-m', 'bids'], { stdio: 'ignore', env })
  git('branch', '-q', '-M', 'main') // Send shares the branch by its name, so the server's "main" must be the project's too (git's default name differs by machine)
  git('remote', 'add', 'origin', remotePath)
  git('push', '-q', '-u', 'origin', 'main')
  app = await launchApp({ trustedPaths: [projectPath, remotePath] })
  const bin = join(app.userDataDir, 'env', 'bin')
  await mkdir(bin, { recursive: true })
  const fake = `#!/bin/sh
sleep 1
if [ -e "$1/INVALID" ]; then
  echo '{"valid":false,"issues":[{"code":"BIDS1","severity":"ERROR","file_path":"x","message":"bad"}],"summary":{"errors":1}}'
  exit 1
fi
echo '{"valid":true,"issues":[],"summary":{"errors":0}}'
`
  await writeFile(join(bin, 'prism-validator'), fake)
  await chmod(join(bin, 'prism-validator'), 0o755)
  await app.openProject(projectPath)
})
test.after(async () => { await app?.close() })

const save = async (message, button) => {
  await app.page.waitForFunction(() => !document.getElementById('save-project').disabled, undefined, { timeout: 30_000 })
  await app.page.evaluate(([m, id]) => {
    const input = document.getElementById('message')
    input.value = m
    input.dispatchEvent(new Event('input', { bubbles: true }))
    window.e2eOverlay = []
    new MutationObserver(() => {
      const overlay = document.getElementById('global-busy-overlay')
      const text = overlay.hidden ? '' : document.getElementById('global-busy-text').textContent
      if (window.e2eOverlay.at(-1) !== text) window.e2eOverlay.push(text)
    }).observe(document.getElementById('global-busy-overlay'), { attributes: true, childList: true, subtree: true, characterData: true })
    document.getElementById(id).click()
  }, [message, button])
}

test('with a server the buttons say what they do', { skip }, async () => {
  await app.page.waitForFunction(() => document.getElementById('save-project').textContent.trim() === 'Validate, save and send', undefined, { timeout: 30_000 })
  const second = await app.page.evaluate(() => { const b = document.getElementById('save-local-project'); return { hidden: b.hidden, text: b.textContent.trim() } })
  assert.deepEqual(second, { hidden: false, text: 'Validate and save on this computer only' })
})

test('a valid save is shown in the busy window, and sent', { skip }, async () => {
  await writeFile(join(projectPath, 'a.txt'), 'a')
  const head = serverHead()
  await save('e2e: valid', 'save-project')
  await app.page.waitForFunction(() => document.getElementById('last-action-state')?.textContent.includes('Saved and sent'), undefined, { timeout: 90_000 })
  assert.notEqual(serverHead(), head)
  assert.equal(git('status', '--porcelain'), '')
  const overlay = (await app.page.evaluate(() => window.e2eOverlay)).filter(Boolean)
  // On a slow machine the look for changes comes first, as "Saving…" (the blur after half a second).
  assert.equal(overlay.find((words) => words !== 'Saving…'), 'Checking your data…', overlay.join(' | '))
  assert.ok(overlay.includes('Sending…'), overlay.join(' | '))
})

test('an invalid save is kept here and not sent', { skip }, async () => {
  await app.page.waitForFunction(() => document.getElementById('save-validity-busy').hidden, undefined, { timeout: 60_000 })
  await writeFile(join(projectPath, 'INVALID'), 'x')
  const head = serverHead()
  await save('e2e: invalid', 'save-project')
  await app.page.waitForFunction(() => document.body.textContent.includes('Saved, but not sent: 1 problem.'), undefined, { timeout: 90_000 })
  assert.equal(serverHead(), head)
  assert.equal(git('status', '--porcelain'), '')
})

test('the second button saves here only', { skip }, async () => {
  await app.page.waitForFunction(() => document.getElementById('save-validity-busy').hidden, undefined, { timeout: 60_000 })
  await writeFile(join(projectPath, 'b.txt'), 'b')
  const head = serverHead()
  await save('e2e: local', 'save-local-project')
  await app.page.waitForFunction(() => document.getElementById('save-project').textContent.trim() === 'Validate, save and send' && !document.getElementById('save-project').classList.contains('is-busy') && document.getElementById('command-output').textContent.includes('Saved'), undefined, { timeout: 90_000 })
  assert.equal(serverHead(), head)
  assert.equal(git('status', '--porcelain'), '')
})
