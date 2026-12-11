// Real app, real git: opening Sync asks the server (here a throwaway folder) what is new.
// Run via `npm run test:e2e`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { rename } from 'node:fs/promises'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot, createGitRepoWithRemote } from './fixtures.mjs'

let app
let root

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8' }).trim()

test.before(async () => {
  root = await createTempRoot()
  app = await launchApp()
})

test.after(async () => {
  await app?.close()
})

const state = () =>
  app.page.evaluate(() => {
    const line = document.getElementById('sync-status-line')
    return { tone: line.className, text: line.textContent }
  })

async function waitForTone(tone) {
  await app.page
    .waitForFunction((cls) => document.getElementById('sync-status-line').classList.contains(cls), `sync-state-${tone}`, { timeout: 30_000 })
    .catch(async (error) => {
      throw new Error(`waiting for ${tone}, saw ${JSON.stringify(await state())}`, { cause: error })
    })
  return (await state()).text
}

test('opening Sync notices a save somebody else sent; Check now says when the server is gone', async () => {
  const mine = await createGitRepoWithRemote(root)
  const server = git(mine, 'remote', 'get-url', 'origin')
  await app.openProject(mine)

  await app.page.click('#project-nav-tile-sync')
  assert.match(await waitForTone('good'), /Everything is synced\. Checked at /)

  const theirs = join(root, 'colleague')
  execFileSync('git', ['clone', '-q', '-b', 'main', server, theirs])
  git(theirs, '-c', 'user.email=c@example.org', '-c', 'user.name=Colleague', 'commit', '-q', '--allow-empty', '-m', 'theirs')
  git(theirs, 'push', '-q', 'origin', 'HEAD:main')
  const head = git(mine, 'rev-parse', 'HEAD')

  await app.page.click('#sync-check-now')
  assert.match(await waitForTone('waiting'), /1 new save from others/)
  assert.equal(git(mine, 'rev-parse', 'HEAD'), head)
  if (process.env.SYNC_SHOT) await app.page.screenshot({ path: process.env.SYNC_SHOT })

  await rename(server, `${server}.gone`)
  await app.page.click('#sync-check-now')
  assert.match(await waitForTone('unknown'), /Could not check the server: .*Last successful check: /)
})

test('the Sync tab lists what is left before publishing, and Mark as version is in History', async () => {
  const mine = await createGitRepoWithRemote(root)
  await app.openProject(mine)
  await app.page.click('#project-nav-tile-sync')
  const items = () => app.page.$$eval('#publish-checklist li', (nodes) => nodes.map((n) => n.textContent))
  await app.page.waitForFunction(() => /No version is marked/.test(document.getElementById('publish-checklist').textContent), null, { timeout: 30_000 })
  assert.match((await items()).join('\n'), /Done: Everything is saved/)
  assert.match((await items()).join('\n'), /To do: No version is marked/)
  await app.page.click('[data-nav-target="time-machine-zone"]')
  await app.page.fill('#tm-version-name', 'v1.0')
  await app.page.click('#tm-mark-version')
  await app.page.waitForFunction(() => /Done: A version is marked/.test(document.getElementById('publish-checklist').textContent), null, { timeout: 30_000 })
  assert.match(git(mine, 'tag', '-l'), /v1\.0/)
})
