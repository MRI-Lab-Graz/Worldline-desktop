// Drives the real app: start an analysis under Branches, it opens in its own folder next to the raw data.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot } from './fixtures.mjs'

let app
let project
let folder
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
const until = (fn, arg) => app.page.waitForFunction(fn, arg, { timeout: 60_000 })
const text = (id) => app.page.evaluate((i) => document.getElementById(i).textContent, id)
const rows = () => app.page.evaluate(() => [...document.querySelectorAll('#analysis-list li')].map((li) => ({
  name: li.querySelector('.analysis-name').textContent,
  checked: li.querySelector('input').checked,
  disabled: li.querySelector('input').disabled,
  action: li.querySelector('button')?.textContent ?? null
})))
// git-annex's own branch may or may not be there; it was always listed here.
const offered = async (id) => (await app.page.evaluate((i) => [...document.getElementById(i).options].map((o) => o.value), id)).filter((name) => name !== 'git-annex')
const listed = (name) => until((n) => [...document.querySelectorAll('#analysis-list .analysis-name')].some((e) => e.textContent === n), name)

test.before(async () => {
  project = join(await createTempRoot(), 'study ü')
  await mkdir(project)
  git(project, 'init', '-q', '-b', 'main')
  git(project, 'config', 'user.email', 'e2e@example.org')
  git(project, 'config', 'user.name', 'E2E Test')
  git(project, 'config', 'core.autocrlf', 'false')
  await writeFile(join(project, 'data.tsv'), 'raw\n')
  git(project, 'add', '.')
  git(project, 'commit', '-qm', 'raw')
  git(project, 'branch', 'idea')
  folder = join(dirname(project), 'study-ü-first') // spaces become dashes in the folder name
  app = await launchApp({ trustedPaths: [project] })
  await app.openProject(project)
})

test.after(async () => {
  await app?.close()
})

test('starting an analysis creates and opens its own folder, where nothing can be switched', async () => {
  await listed('idea')
  await app.page.evaluate(() => {
    document.getElementById('new-analysis-name').value = 'analysis/first'
    document.getElementById('start-analysis').click()
  })
  await until((p) => document.getElementById('current-project-path').textContent === p, folder)
    .catch(async (error) => { throw new Error(`${error.message}\n${await text('analysis-status')}`) })
  assert.equal(git(folder, 'symbolic-ref', '--short', 'HEAD').replace(/^adjusted\/(.+)\(\w+\)$/, '$1'), 'analysis/first')
  await until(() => !document.getElementById('analysis-folder-note').hidden)
  for (const id of ['switch-branch', 'create-branch', 'merge-branch', 'start-analysis', 'tm-branch-from-here']) {
    assert.equal(await app.page.evaluate((i) => document.getElementById(i).disabled, id), true, id)
  }
  assert.match(await text('analysis-folder-note'), /stays on it/)
  assert.deepEqual((await rows()).map((r) => [r.name, r.disabled, r.action]), [['analysis/first', true, null], ['idea', true, null], ['main', true, null]])
  assert.equal(await app.page.evaluate(() => document.getElementById('get-raw-data').hidden), false)
})

test('Get new raw data brings a new raw save into the analysis', async () => {
  await writeFile(join(project, 'more.tsv'), 'new raw\n')
  git(project, 'add', '.')
  git(project, 'commit', '-qm', 'more raw')
  await app.page.evaluate(() => document.getElementById('get-raw-data').click())
  await until(() => /New raw data/.test(document.getElementById('analysis-status').textContent))
  assert.equal(git(folder, 'show', 'HEAD:more.tsv'), 'new raw')
  // Long after opening: nothing switched these back on.
  for (const id of ['switch-branch', 'create-branch', 'merge-branch', 'start-analysis', 'tm-branch-from-here']) {
    assert.equal(await app.page.evaluate((i) => document.getElementById(i).disabled, id), true, id)
  }
})

test('a file in both can only keep the raw data version, with the usual merge banner', async () => {
  git(folder, 'config', 'user.email', 'e2e@example.org')
  git(folder, 'config', 'user.name', 'E2E Test')
  for (const [cwd, content] of [[folder, 'result'], [project, 'raw']]) {
    await writeFile(join(cwd, 'both.tsv'), `${content}\n`)
    git(cwd, 'add', 'both.tsv')
    git(cwd, 'commit', '-qm', content)
  }
  await app.page.evaluate(() => document.getElementById('get-raw-data').click())
  await until(() => !document.getElementById('merge-banner').hidden)
  assert.match(await text('merge-summary'), /Only the raw data's version can be kept/)
  assert.deepEqual(await app.page.evaluate(() => [...document.querySelectorAll('#merge-conflict-list button')].map((b) => b.textContent)),
    ["Keep the raw data's version"])
  assert.match(await text('command-output'), /Keep the raw data's version, or cancel the merge/)
  await app.page.evaluate(() => document.querySelector('#merge-conflict-list button').click())
  await until(() => !document.getElementById('merge-finish').disabled)
  await app.page.evaluate(() => document.getElementById('merge-finish').click())
  await until(() => /Finish Merge completed/.test(document.getElementById('last-action-state').textContent))
  assert.equal(git(folder, 'show', 'HEAD:both.tsv'), 'raw')
})

test('the raw data folder offers Open for the analysis and leaves it out of Switch and Merge; marks can be switched', async () => {
  await app.openProject(project)
  await until(() => document.getElementById('analysis-folder-note').hidden)
  await listed('analysis/first')
  assert.deepEqual(await rows(), [
    { name: 'analysis/first', checked: true, disabled: false, action: 'Open' },
    { name: 'idea', checked: false, disabled: false, action: 'Switch' },
    { name: 'main', checked: false, disabled: true, action: null }
  ])
  assert.deepEqual(await offered('branch-select'), ['idea', 'main'])
  assert.deepEqual(await offered('merge-branch-select'), ['idea'])
  assert.equal(await app.page.evaluate(() => document.getElementById('get-raw-data').hidden), true)

  // Show the panel: only what is visible can hold the keyboard.
  await app.page.evaluate(() => {
    document.getElementById('open-tools').click()
    document.querySelector('[data-nav-target="project-setup-zone"]').click()
  })

  await app.page.evaluate(() => document.querySelector('#analysis-list input[data-branch="idea"]').click())
  await until(() => /only sends the branch that is open/.test(document.getElementById('analysis-status').textContent))
  // The list is rebuilt, and the keyboard stays on the switch.
  await until(() => document.activeElement?.matches('#analysis-list input[data-branch="idea"]:checked:enabled'))

  // Turning it off asks first; Cancel leaves it on.
  await app.page.evaluate(() => {
    window.confirm = (question) => { window.asked = question; return false }
    document.querySelector('#analysis-list input[data-branch="idea"]').click()
  })
  assert.match(await app.page.evaluate(() => window.asked), /Stop treating "idea" as an analysis\?/)
  assert.equal(await app.page.evaluate(() => document.querySelector('#analysis-list input[data-branch="idea"]').checked), true)
  await app.page.evaluate(() => {
    window.confirm = () => true
    document.querySelector('#analysis-list input[data-branch="idea"]').click()
  })
  await until(() => !document.querySelector('#analysis-list input[data-branch="idea"]').checked)

  // Open goes to the folder that is already there.
  await app.page.evaluate(() => document.querySelector('#analysis-list button[data-branch="analysis/first"]').click())
  await until((p) => document.getElementById('current-project-path').textContent === p, folder)
})
