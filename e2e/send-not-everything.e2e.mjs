// Real Electron and DataLad. A nested folder without a place on the server: the app says what stayed behind, and the
// "not sent yet" line is up to date afterwards.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot } from './fixtures.mjs'

const env = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x.io', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x.io' }
const run = (command, args) => execFileSync(command, args, { env, stdio: 'ignore' })
let app

test.before(async () => {
  const root = await createTempRoot()
  const top = join(root, 'top')
  run('datalad', ['create', top])
  run('datalad', ['create', '-d', top, join(top, 'derivatives')])
  // An ordinary repository, not a backup folder: the app makes no place in it for the nested folder. (A bare one can
  // turn into a backup folder by itself where git-annex keeps adjusted branches.)
  run('git', ['init', '-q', join(root, 'server')])
  run('git', ['-C', join(root, 'server'), 'checkout', '-q', '-b', 'parked'])
  run('git', ['-C', top, 'remote', 'add', 'origin', join(root, 'server')])
  run('datalad', ['-C', top, 'push', '--to', 'origin'])
  await new DataLadAdapter().trackRemote(top, 'origin') // as the app does, also on Windows' adjusted branches
  await writeFile(join(top, 'a.txt'), 'a')
  run('datalad', ['-C', top, 'save', '-m', 'a'])
  app = await launchApp({ trustedPaths: [top] })
  await app.openProject(top)
})
test.after(async () => { await app?.close() })

test('Send my saves names the folder that stayed behind and refreshes the status', async () => {
  await app.page.waitForFunction(() => document.body.textContent.includes('not sent yet'), undefined, { timeout: 30_000 })
  await app.page.waitForFunction(() => !document.getElementById('publish-project').disabled, undefined, { timeout: 30_000 })
  // The running line is gone when the send ends, so keep what it showed.
  await app.page.evaluate(() => {
    window.shownProgress = []
    new MutationObserver(() => window.shownProgress.push(document.querySelector('.running-progress')?.textContent ?? ''))
      .observe(document.body, { childList: true, subtree: true, characterData: true })
    document.getElementById('publish-project').click()
  })
  await app.page.waitForFunction(() => document.getElementById('last-action-state').textContent.startsWith('Not sent: derivatives.'), undefined, { timeout: 60_000 })
  assert.match((await app.page.evaluate(() => window.shownProgress)).join('\n'), /folder [12] of 2/)
  const output = await app.page.textContent('#command-output')
  assert.match(output, /Everything else was sent\./)
  assert.match(output, /Not sent: derivatives\./)
  await app.page.waitForFunction(() => !document.body.textContent.includes('not sent yet'), undefined, { timeout: 30_000 })
})
