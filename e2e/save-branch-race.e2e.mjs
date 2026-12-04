// Real Electron. A branch switched outside the app, which the window notices only while Save is already running:
// nothing may be saved, because the click was made on a window that showed the other branch. git status is made slow
// so that the redraw always comes first. The shim is a shell script, so not on Windows (analysis-wiring covers it there).
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, chmod, mkdir, rm, writeFile } from 'node:fs/promises'
import { delimiter, join } from 'node:path'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot } from './fixtures.mjs'

const skip = process.platform === 'win32'
let app
let project
let slow
const git = (...args) => execFileSync('git', args, { cwd: project, encoding: 'utf8' }).trim()
const until = (fn, arg) => app.page.waitForFunction(fn, arg, { timeout: 60_000 })

test.before(async () => {
  if (skip) return
  const root = await createTempRoot()
  project = join(root, 'study')
  slow = join(root, 'slow-status')
  const bin = join(root, 'bin')
  for (const dir of [project, bin]) await mkdir(dir)
  const real = execFileSync('/bin/sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  await writeFile(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" status "*) [ -e '${slow}' ] && { : > '${slow}.hit'; sleep 5; } ;; esac\nexec '${real}' "$@"\n`)
  await chmod(join(bin, 'git'), 0o755)
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'e2e@example.org')
  git('config', 'user.name', 'E2E Test')
  await writeFile(join(project, 'data.tsv'), 'raw\n')
  git('add', '.')
  git('commit', '-qm', 'raw')
  // A marked analysis, so that the line at the top shows.
  git('checkout', '-q', '-b', 'analysis/one')
  await writeFile(join(project, '.worldline-analysis.json'), JSON.stringify({ analysis: 'analysis/one', rawBranch: 'main' }))
  git('add', '.worldline-analysis.json')
  git('commit', '-qm', 'mark')
  git('checkout', '-q', 'main')
  git('config', 'worldline.rawbranch', 'main')
  app = await launchApp({ trustedPaths: [project], env: { PATH: `${bin}${delimiter}${process.env.PATH}` } })
  await app.openProject(project)
})
test.after(async () => { await app?.close() })

test('Save stops when the window notices a branch switch only after Save was clicked', { skip }, async () => {
  await until(() => document.body.dataset.view === 'raw')
  await writeFile(join(project, 'late.tsv'), 'late\n')
  await app.page.evaluate(() => document.getElementById('changed-files-refresh').click())
  await until(() => document.getElementById('changed-files-output').textContent.includes('late.tsv'))
  await app.page.fill('#message', 'Add late.tsv')
  await app.page.evaluate(() => document.getElementById('changed-files-select-all').click())
  await until(() => !document.getElementById('save-project').disabled)
  await app.page.waitForTimeout(2000) // let the file watcher finish with late.tsv
  git('checkout', '-q', '-b', 'during-the-save')
  await writeFile(slow, '')
  await app.page.evaluate(() => document.getElementById('save-project').click())
  await app.page.evaluate(() => window.dispatchEvent(new Event('focus'))) // as when coming back from a terminal
  await until(() => /branch: during-the-save/.test(document.getElementById('view-banner').textContent))
  await access(`${slow}.hit`) // the shim really held Save back
  await rm(slow)
  await until(() => !/Save is running/.test(document.getElementById('command-output').textContent))
  await app.page.waitForTimeout(3000)
  assert.equal(git('log', '--all', '--format=%s', '--grep=Add late.tsv'), '')
  assert.match(await app.page.evaluate(() => document.getElementById('command-output').textContent), /Nothing was done/)
})
