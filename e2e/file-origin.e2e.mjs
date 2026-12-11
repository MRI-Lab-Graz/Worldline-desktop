// From a file to the command that made it, and from a marked version to a line for a paper.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot } from './fixtures.mjs'

let app
let project
const sh = (cmd, args) => execFileSync(cmd, args, { cwd: project, encoding: 'utf8' })
const text = (id) => app.page.evaluate((i) => document.getElementById(i).textContent, id)
const until = (fn, arg) => app.page.waitForFunction(fn, arg, { timeout: 30_000 })
const ask = async (name) => {
  await app.page.click('[data-nav-target="files-panel"]')
  await app.page.click(`[data-origin-path="${name}"]`)
}

test.before(async () => {
  project = join(await createTempRoot(), 'study ü')
  await mkdir(project)
  sh('datalad', ['create', '--force', '.'])
  await writeFile(join(project, 'make.js'), "require('fs').writeFileSync('summary.txt', 'made')\n")
  sh('datalad', ['save', '-m', 'add the script'])
  sh('datalad', ['run', '-m', 'summary for the paper', 'node make.js'])
  app = await launchApp({ trustedPaths: [project] })
  await app.openProject(project)
})

test.after(async () => {
  await app?.close()
})

test('a file made by a recorded run shows its command; one saved by hand says so', async () => {
  await ask('summary.txt')
  await until(() => /was a recorded run:[\s\S]*node make\.js/.test(document.getElementById('tm-detail-output').textContent))
  await ask('make.js')
  await until(() => /make\.js was last saved by hand/.test(document.getElementById('tm-detail-output').textContent))
})

test('a marked version offers its citation, and the button copies it', async () => {
  // Marked in the app, as a person does: on Windows git-annex has a commit of its own on top, which must not get it.
  await app.page.click('[data-nav-target="time-machine-zone"]')
  await app.page.click('#tm-close-detail')
  await app.page.fill('#tm-version-name', 'v1.0')
  await app.page.click('#tm-mark-version')
  await until(() => document.querySelector('#tm-history-output .tag-chip'))
  await ask('summary.txt')
  await app.page.waitForSelector('.tm-copy-citation')
  const line = await app.page.textContent('.tm-citation')
  assert.match(line, /^study ü, version v1\.0, save ID [0-9a-f]{7,}, \d{1,2} \w+ \d{4}\.$/)
  await app.page.evaluate(() => document.addEventListener('copy', () => { window.copied = String(getSelection()) }))
  await app.page.click('.tm-copy-citation')
  await until(() => document.querySelector('.tm-copy-citation').textContent === 'Copied')
  assert.equal((await app.page.evaluate(() => window.copied)).trim(), line)
  assert.match(await text('tm-detail-output'), /node make\.js/)
})
