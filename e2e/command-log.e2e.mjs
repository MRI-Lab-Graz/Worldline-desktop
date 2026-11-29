// Real Electron and DataLad. The command log is hidden until asked for, then shows what a Save ran.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot } from './fixtures.mjs'

let app
let projectPath

test.before(async () => {
  projectPath = join(await createTempRoot(), 'logged')
  const env = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x.io', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x.io' }
  execFileSync('datalad', ['create', projectPath], { stdio: 'ignore', env })
  app = await launchApp({ trustedPaths: [projectPath] })
  await app.openProject(projectPath)
})
test.after(async () => { await app?.close() })

test('the log appears when switched on and shows what Save ran', async () => {
  assert.equal(await app.page.evaluate(() => document.getElementById('command-log').hidden), true)
  await app.page.evaluate(() => document.getElementById('command-log-toggle').click())
  assert.equal(await app.page.evaluate(() => document.getElementById('command-log').hidden), false)

  await writeFile(join(projectPath, 'a.txt'), 'a')
  await app.page.waitForSelector('[data-changed-path="a.txt"]', { state: 'attached', timeout: 30_000 })
  await app.page.evaluate(() => {
    const input = document.getElementById('message')
    input.value = 'e2e: logged save'
    input.dispatchEvent(new Event('input', { bubbles: true }))
  })
  await app.page.waitForFunction(() => !document.getElementById('save-project').disabled, undefined, { timeout: 15_000 })
  await app.page.evaluate(() => document.getElementById('save-project').click())
  // The save's own "finished" line, not that of one of the quick commands before it.
  await app.page.waitForFunction(() => {
    const log = document.getElementById('command-log-output').textContent
    const id = /(#\d+) \$ datalad .* save /.exec(log)?.[1]
    return Boolean(id) && new RegExp(`${id} finished in \\d+\\.\\d s \\(exit 0\\)`).test(log)
  }, undefined, { timeout: 60_000 })

  const text = await app.page.textContent('#command-log-output')
  assert.match(text, /e2e: logged save/)
})
