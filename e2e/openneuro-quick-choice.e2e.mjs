// Real Electron and DataLad. Add a Remote → OpenNeuro: the address is made from the dataset number, and "Only
// download" connects without ever sending. No network: git rewrites the OpenNeuro address to a local bare repository,
// and every web request goes to a proxy that does not exist.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { join } from 'node:path'
import { pathToFileURL } from 'node:url'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot } from './fixtures.mjs'

let app
let projectPath

test.before(async () => {
  const root = await createTempRoot()
  projectPath = join(root, 'study')
  const standIn = join(root, 'ds000001.git')
  const env = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x.io', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x.io' }
  execFileSync('datalad', ['create', projectPath], { stdio: 'ignore', env })
  execFileSync('git', ['clone', '-q', '--bare', projectPath, standIn], { stdio: 'ignore', env })
  const noNet = 'http://127.0.0.1:9'
  app = await launchApp({
    trustedPaths: [projectPath],
    env: {
      GIT_CONFIG_COUNT: '1',
      GIT_CONFIG_KEY_0: `url.${pathToFileURL(standIn).href}.insteadOf`,
      GIT_CONFIG_VALUE_0: 'https://github.com/OpenNeuroDatasets/ds000001',
      HTTP_PROXY: noNet, HTTPS_PROXY: noNet, ALL_PROXY: noNet, http_proxy: noNet, https_proxy: noNet, all_proxy: noNet, NO_PROXY: '', no_proxy: ''
    }
  })
  await app.openProject(projectPath)
})
test.after(async () => { await app?.close() })

const text = (id) => app.page.evaluate((i) => document.getElementById(i).textContent, id)

test('the OpenNeuro quick choice asks read or read and write, and builds the address from the number only', async () => {
  const page = app.page
  await page.evaluate(() => document.getElementById('command-log-toggle').click())
  await page.evaluate(() => document.getElementById('open-settings').click())
  await page.waitForFunction(() => !document.getElementById('settings-card').hidden)
  await page.evaluate(() => {
    document.getElementById('setup-project').open = true
    document.getElementById('add-remote').open = true
  })
  await page.waitForFunction(() => !document.getElementById('add-remote-connect').matches(':disabled'), undefined, { timeout: 30_000 })
  assert.equal(await page.isVisible('#add-remote-dataset-id'), false)

  await page.click('#add-remote-place-openneuro')
  assert.equal(await page.getAttribute('#add-remote-place-openneuro', 'aria-pressed'), 'true')
  assert.equal(await page.isVisible('#add-remote-dataset-id'), true)
  assert.equal(await page.isChecked('#add-remote-access-read'), true)
  assert.equal(await text('add-remote-connect'), 'Connect')
  assert.equal(await page.inputValue('#add-remote-name'), 'openneuro')

  await page.fill('#add-remote-dataset-id', 'ds1')
  assert.match(await text('add-remote-dataset-message'), /"ds" and six digits/)
  assert.equal(await page.inputValue('#add-remote-location'), '')

  await page.fill('#add-remote-dataset-id', 'DS000001')
  assert.equal(await text('add-remote-dataset-message'), '')
  assert.equal(await page.inputValue('#add-remote-location'), 'https://github.com/OpenNeuroDatasets/ds000001')
  assert.equal(await page.evaluate(() => document.getElementById('add-remote-location').readOnly), true)

  await page.check('#add-remote-access-write')
  assert.equal(await text('add-remote-connect'), 'Connect and send my saves')
  await page.check('#add-remote-access-read')
  assert.equal(await text('add-remote-connect'), 'Connect')
})

test('Only download connects, remembers "read-only" and never sends', async () => {
  const page = app.page
  await page.click('#add-remote-connect')
  await page.waitForFunction(() => /Nothing was sent/.test(document.getElementById('setup-remote-note').textContent), undefined, { timeout: 60_000 })

  const log = await text('command-log-output')
  assert.match(log, /siblings add .*openneuro/)
  assert.doesNotMatch(log, /\bpush\b/)
  const git = (...args) => execFileSync('git', ['-C', projectPath, ...args], { encoding: 'utf8' }).trim()
  assert.equal(git('config', '--local', 'worldline.sourceAccepts'), 'no')
  assert.equal(git('config', '--local', 'remote.openneuro.url'), 'https://github.com/OpenNeuroDatasets/ds000001')
})

test('pressing the badge again brings back the ordinary form', async () => {
  const page = app.page
  await page.click('#add-remote-place-openneuro')
  assert.equal(await page.getAttribute('#add-remote-place-openneuro', 'aria-pressed'), 'false')
  assert.equal(await page.isVisible('#add-remote-dataset-id'), false)
  assert.equal(await page.isChecked('#add-remote-mode-folder'), true)
  assert.equal(await page.evaluate(() => document.getElementById('add-remote-location').readOnly), false)
  assert.equal(await text('add-remote-connect'), 'Connect and send my saves')
})
