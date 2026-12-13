// A study with a participant of its own, backed up to an empty folder (a USB drive): connecting sends the participant's
// data too, not only the top folder.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, mkdtemp, rename, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { launchApp } from './electron-driver.mjs'

let app
let projectPath
let backup
const env = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x.io', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x.io' }
Object.assign(process.env, env) // the colleague sends from this process, and a CI runner has no Git identity
const datalad = (...args) => execFileSync('datalad', args, { stdio: 'ignore', env })
const git = (...args) => execFileSync('git', args, { encoding: 'utf8' }).trim()

test.before(async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-e2e-backup-'))
  projectPath = join(root, 'dataset')
  backup = join(root, 'usb stick')
  await mkdir(backup)
  datalad('create', projectPath)
  datalad('create', '-d', projectPath, join(projectPath, 'sub-01'))
  await writeFile(join(projectPath, 'sub-01', 'T1w.bin'), Buffer.alloc(4096, 7))
  datalad('-C', projectPath, 'save', '-r', '-m', 'first participant')
  app = await launchApp({ trustedPaths: [projectPath] })
  app.page.on('dialog', (dialog) => dialog.accept().catch(() => {}))
  await app.openProject(projectPath)
})
test.after(async () => { await app?.close() })

test('connecting a backup folder sends the participant folders too', async () => {
  await app.page.evaluate((folder) => {
    document.getElementById('add-remote-location').value = folder
    document.getElementById('add-remote-name').value = 'usb'
    document.getElementById('add-remote-connect').click()
  }, backup)
  await app.page.waitForFunction(() => /Connected to usb|Not sent|failed/i.test(document.getElementById('last-action-state').textContent), undefined, { timeout: 120_000 })
  const said = await app.page.textContent('#last-action-state')
  assert.match(said, /Connected to usb and sent your saves\./)
  const copy = join(backup, 'sub-01')
  const branch = git('-C', join(projectPath, 'sub-01'), 'branch', '--show-current').replace(/^adjusted\/(.+)\(.*$/, '$1')
  assert.match(git('--git-dir', copy, 'annex', 'find', `--branch=${branch}`, '--in=here'), /T1w\.bin/)
})

test('with the drive gone, Send says what to check', async () => {
  await rename(backup, `${backup} unplugged`)
  await app.page.waitForFunction(() => !document.getElementById('publish-project').disabled, undefined, { timeout: 60_000 })
  await app.page.evaluate(() => document.getElementById('publish-project').click())
  await app.page.waitForFunction(() => /not found|failed/i.test(document.getElementById('last-action-state').textContent), undefined, { timeout: 120_000 })
  assert.match(await app.page.textContent('#last-action-state'), /^The other end was not found: .*usb stick[^.]*\. Is the drive plugged in/)
})

test('a conflict from Get updates says what to do', async () => {
  await rename(`${backup} unplugged`, backup)
  const colleague = `${projectPath} colleague`
  datalad('install', '-s', projectPath, colleague)
  await writeFile(join(projectPath, 'notes.txt'), 'mine\n')
  await writeFile(join(colleague, 'notes.txt'), 'theirs\n')
  datalad('-C', projectPath, 'save', '-m', 'mine')
  datalad('-C', colleague, 'save', '-m', 'theirs')
  // The colleague's save reaches the drive first, sent as the app sends it (on Windows their branch is an adjusted one).
  git('-C', colleague, 'remote', 'add', 'usb', backup)
  const sent = await new DataLadAdapter().runCommand('push', { projectPath: colleague, remoteName: 'usb' })
  assert.equal(sent.ok, true, sent.stderr || sent.stdout)
  await app.page.evaluate(() => document.getElementById('update-project').click())
  await app.page.waitForFunction(() => /changed the same file|failed/i.test(document.getElementById('last-action-state').textContent), undefined, { timeout: 120_000 }).catch(() => {})
  // Where git-annex keeps adjusted branches (Windows) it settles the conflict itself and keeps both files.
  assert.match(await app.page.textContent('#last-action-state'), /^(You and someone else changed the same file\. Choose which version to keep on the Save tab\.|Two people changed the same file, so both versions were kept: notes\.variant-)/)
})
