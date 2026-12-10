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
import { ADJUSTED_BRANCH_PATTERN } from '../src/datalad/branch-pattern.js'

let app
let projectPath // no remote yet: OpenNeuro becomes its place for updates
let ownBackup // already sends to its own backup: that stays in charge
let wrongBranch // OpenNeuro's copy has no branch of the same name: refused, nothing kept
let sends // read and write: the saves are sent to an empty stand-in, which then becomes the place for saves
let sendsStandIn

const env = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x.io', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x.io' }
const git = (dir, ...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', env }).trim()
const gitOr = (fallback, dir, ...args) => { try { return git(dir, ...args) } catch { return fallback } }

test.before(async () => {
  const root = await createTempRoot()
  const make = (name) => {
    const dir = join(root, name)
    execFileSync('datalad', ['create', dir], { stdio: 'ignore', env })
    return dir
  }
  const bare = (from, name) => {
    const dir = join(root, name)
    execFileSync('git', ['clone', '-q', '--bare', from, dir], { stdio: 'ignore', env })
    return dir
  }
  projectPath = make('study')
  ownBackup = make('with-backup')
  wrongBranch = make('other-branch')
  sends = make('sends')
  sendsStandIn = join(root, 'ds000004.git')
  execFileSync('git', ['init', '-q', '--bare', sendsStandIn], { stdio: 'ignore', env })
  const standIns = {
    ds000001: bare(projectPath, 'ds000001.git'), ds000002: bare(ownBackup, 'ds000002.git'), ds000003: bare(wrongBranch, 'ds000003.git'), ds000004: sendsStandIn
  }
  git(standIns.ds000003, 'branch', '-m', baseBranch(wrongBranch), 'elsewhere')
  const backup = bare(ownBackup, 'backup.git')
  git(ownBackup, 'remote', 'add', 'backup', backup)
  git(ownBackup, 'fetch', '-q', 'backup')
  // Like the app: on Windows' adjusted branch the one underneath follows the place for saves too.
  for (const name of new Set([git(ownBackup, 'branch', '--show-current'), baseBranch(ownBackup)])) {
    git(ownBackup, 'branch', `--set-upstream-to=backup/${baseBranch(ownBackup)}`, name)
  }

  const noNet = 'http://127.0.0.1:9'
  const rewrites = Object.entries(standIns).flatMap(([id, dir], i) => [
    [`GIT_CONFIG_KEY_${i}`, `url.${pathToFileURL(dir).href}.insteadOf`],
    [`GIT_CONFIG_VALUE_${i}`, `https://github.com/OpenNeuroDatasets/${id}`]
  ])
  app = await launchApp({
    trustedPaths: [projectPath, ownBackup, wrongBranch, sends],
    env: {
      GIT_CONFIG_COUNT: String(Object.keys(standIns).length),
      ...Object.fromEntries(rewrites),
      HTTP_PROXY: noNet, HTTPS_PROXY: noNet, ALL_PROXY: noNet, http_proxy: noNet, https_proxy: noNet, all_proxy: noNet, NO_PROXY: '', no_proxy: ''
    }
  })
  await app.openProject(projectPath)
})
test.after(async () => { await app?.close() })

// A command line that pushes (git push, datalad push), not a lookup such as `git remote get-url --push`.
const PUSH_RAN = /^\[[^\]]*\] #\d+ \$ [^\n]*\spush(\s|$)/m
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

test('Only download connects, fetches and follows the remote as read-only, and never sends', async () => {
  const page = app.page
  await page.click('#add-remote-connect')
  await page.waitForFunction(() => /You can now press Get updates/.test(document.getElementById('setup-remote-note').textContent), undefined, { timeout: 60_000 })

  const log = await text('command-log-output')
  assert.match(log, /siblings add .*openneuro/)
  assert.match(log, /fetch .*openneuro/)
  assert.ok(!PUSH_RAN.test(log), 'a push ran')
  assert.equal(git(projectPath, 'config', '--local', 'worldline.sourceAccepts'), 'no')
  assert.equal(git(projectPath, 'config', '--local', 'remote.openneuro.url'), 'https://github.com/OpenNeuroDatasets/ds000001')
  assert.match(git(projectPath, 'rev-parse', '--abbrev-ref', '@{upstream}'), /^openneuro\//)

  // Setup, Sync and Get updates now know the remote.
  await page.waitForFunction(() => /openneuro/.test(document.getElementById('setup-remote-line').textContent), undefined, { timeout: 30_000 })
  assert.equal(await page.evaluate(() => document.getElementById('disconnect-remote').hidden), false)
  await page.waitForFunction(() => !document.getElementById('update-project').disabled, undefined, { timeout: 30_000 })
  await page.evaluate(() => document.getElementById('update-project').click())
  await page.waitForFunction(() => {
    const log = document.getElementById('command-log-output').textContent
    const id = /(#\d+) \$ datalad .* update/.exec(log)?.[1]
    return Boolean(id) && new RegExp(`${id} finished in \\d+\\.\\d s \\(exit 0\\)`).test(log)
  }, undefined, { timeout: 60_000 })
  assert.ok(!PUSH_RAN.test(await text('command-log-output')), 'a push ran')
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

// Windows datasets sit on "adjusted/<branch>(unlocked)"; the app works with <branch>.
function baseBranch(dir) {
  const current = git(dir, 'branch', '--show-current')
  return ADJUSTED_BRANCH_PATTERN.exec(current)?.[1] ?? current
}

async function connectReadOnly(dir, datasetId, access = 'read') {
  const page = app.page
  await app.openProject(dir)
  await page.evaluate(() => {
    if (document.getElementById('settings-card').hidden) document.getElementById('open-settings').click()
  })
  await page.waitForFunction(() => !document.getElementById('settings-card').hidden)
  await page.evaluate(() => {
    document.getElementById('setup-project').open = true
    document.getElementById('add-remote').open = true
    document.getElementById('setup-remote-note').textContent = ''
  })
  // The Remote part stays disabled until this project's health has arrived.
  await page.waitForFunction(() => !document.getElementById('setup-remote-fieldset').disabled, undefined, { timeout: 30_000 })
    .catch(async (error) => { throw new Error(`${error.message}; reason shown: ${await text('setup-remote-reason')}`) })
  if (await page.getAttribute('#add-remote-place-openneuro', 'aria-pressed') !== 'true') await page.click('#add-remote-place-openneuro')
  await page.fill('#add-remote-dataset-id', datasetId)
  await page.check(`#add-remote-access-${access}`)
  await page.waitForFunction(() => !document.getElementById('add-remote-connect').matches(':disabled'), undefined, { timeout: 30_000 })
  await page.click('#add-remote-connect')
  await page.waitForFunction(() => document.getElementById('setup-remote-note').textContent !== '', undefined, { timeout: 60_000 })
  return text('setup-remote-note')
}

test('with a place for saves already, Only download adds the remote but leaves that place and its answer alone', async () => {
  const before = git(ownBackup, 'rev-parse', '--abbrev-ref', '@{upstream}')
  const note = await connectReadOnly(ownBackup, 'ds000002')
  assert.equal(note, 'Connected to openneuro for downloading. Your existing place for saves is unchanged.')
  assert.equal(git(ownBackup, 'rev-parse', '--abbrev-ref', '@{upstream}'), before)
  assert.equal(gitOr('unset', ownBackup, 'config', '--local', 'worldline.sourceAccepts'), 'unset')
  assert.equal(git(ownBackup, 'config', '--local', 'remote.openneuro.url'), 'https://github.com/OpenNeuroDatasets/ds000002')
  assert.ok(!PUSH_RAN.test(await text('command-log-output')), 'a push ran')
})

test('when OpenNeuro has no branch of the same name, nothing is guessed and the remote is removed again', async () => {
  const branch = baseBranch(wrongBranch)
  const note = await connectReadOnly(wrongBranch, 'ds000003')
  assert.equal(note, `openneuro has no branch called ${branch}. Nothing was connected.`)
  assert.doesNotMatch(git(wrongBranch, 'remote'), /openneuro/)
  assert.equal(gitOr('unset', wrongBranch, 'config', '--local', 'worldline.sourceAccepts'), 'unset')
  assert.equal(gitOr('none', wrongBranch, 'rev-parse', '--abbrev-ref', '@{upstream}'), 'none')
  assert.ok(!PUSH_RAN.test(await text('command-log-output')), 'a push ran')
})

// Last: the tests above check that no push ran in the whole log.
test('Download and send my saves adds the remote, sends the saves there, and then follows it', async () => {
  const note = await connectReadOnly(sends, 'ds000004', 'write')
  assert.equal(note, 'Connected to openneuro and sent your saves.')
  const log = await text('command-log-output')
  assert.ok(log.search(/siblings add .*openneuro/) !== -1 && log.search(PUSH_RAN) > log.search(/siblings add .*openneuro/), 'added, then sent')
  // Windows datasets sit on adjusted/<branch>(unlocked); DataLad sends <branch> itself.
  const branch = baseBranch(sends)
  assert.equal(git(sendsStandIn, 'rev-parse', branch), git(sends, 'rev-parse', branch))
  assert.equal(git(sends, 'rev-parse', '--abbrev-ref', '@{upstream}'), `openneuro/${branch}`)
  assert.equal(git(sends, 'config', '--local', 'worldline.sourceAccepts'), 'yes')
  assert.equal(git(sends, 'config', '--local', 'remote.openneuro.url'), 'https://github.com/OpenNeuroDatasets/ds000004')
})
