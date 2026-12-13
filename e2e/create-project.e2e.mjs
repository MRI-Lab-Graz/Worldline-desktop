// Real Electron. Create Project: the placeholder asks for the right folder, saved servers are one click away, and a new
// project is an ordinary folder, a BIDS or a PRISM study, chosen once, showing one badge.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { chmod, mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot } from './fixtures.mjs'

let app
const run = (fn, arg) => app.page.evaluate(fn, arg)
const click = (selector) => run((s) => document.querySelector(s).click(), selector)
const placeholder = () => run(() => document.getElementById('create-project-path').placeholder)
const icons = (id) => run((i) => {
  const row = document.getElementById(i)
  return row.hidden ? null : [...row.querySelectorAll('button')].map((b) => b.querySelector('.server-name').textContent)
}, id)
const addFavorite = (name, address) => run(([n, a]) => {
  document.getElementById('favorites-name').value = n
  document.getElementById('favorites-address').value = a
  document.getElementById('favorites-add').click()
}, [name, address])

test.before(async () => { app = await launchApp({}) })
test.after(async () => { await app?.close() })

test('the folder field asks for the study folder itself when an existing study is used', async () => {
  await click('#create-source-existing')
  assert.equal(await placeholder(), '/path/to/my-study')
  await click('#create-source-new')
  assert.equal(await placeholder(), '/path/to/parent-folder')
})

test('saved servers are icons under Network Folder, web addresses under Remote URL; a click fills the field', async () => {
  await click('#close-settings') // the driver opens Setup
  await click('#onboarding-tile-create') // on screen, so the layout can be measured
  await click('#create-source-remote')
  await click('#get-remote-mode-network')
  assert.equal(await icons('network-favorites'), null) // nothing saved: no empty row
  await addFavorite('Lab server', 'ssh://lab-server/data/projects/')
  await addFavorite('Share', '\\\\srv\\share')
  await addFavorite('OpenNeuro', 'https://github.com/OpenNeuroDatasets/')
  assert.deepEqual(await icons('network-favorites'), ['Lab server', 'Share'])
  assert.deepEqual(await icons('url-favorites'), ['OpenNeuro'])
  assert.equal(await run(() => {
    const tile = document.querySelector('#network-favorites button')
    const symbol = tile.querySelector('.server-symbol').getBoundingClientRect()
    return symbol.height > 0 && symbol.bottom <= tile.querySelector('.server-name').getBoundingClientRect().top + 1
  }), true, 'the symbol sits above the name, like an icon')
  await click('#network-favorites button')
  assert.equal(await run(() => document.getElementById('get-remote-source-network').value), 'ssh://lab-server/data/projects/')
  await click('#get-remote-mode-url')
  await click('#url-favorites button')
  assert.equal(await run(() => document.getElementById('get-remote-source-url').value), 'https://github.com/OpenNeuroDatasets/')
  await click('#favorites-list button')
  assert.deepEqual(await icons('network-favorites'), ['Share'])
})

// Creates `name` in a fresh location with the chosen kind and waits until the app has opened it.
let root
const create = async (name, kind) => {
  root ??= await createTempRoot()
  await click('#create-source-new')
  await run(([location, n, k]) => {
    const set = (id, value) => {
      const input = document.getElementById(id)
      input.value = value
      input.dispatchEvent(new Event('input', { bubbles: true }))
    }
    set('create-project-path', location)
    set('create-project-name', n)
    document.getElementById(`create-kind-${k}`).click()
    document.getElementById('create-project').click()
  }, [root, name, kind])
  const path = join(root, name)
  await app.page.waitForFunction((p) => document.getElementById('current-project-path').textContent === p, path, { timeout: 90_000 })
  return path
}
// Detection arrives asynchronously: wait until the badges show what is expected, then check that they stay so.
const badgesMatch = (e) => {
  const shown = (id) => !document.getElementById(id).hidden
  return shown('current-project-bids-badge') === e.bids && shown('current-project-prism-badge') === e.prism
}
const badges = async (expected) => {
  await app.page.waitForFunction(badgesMatch, expected, { timeout: 30_000 })
  await new Promise((resolve) => setTimeout(resolve, 1500))
  assert.equal(await run(badgesMatch, expected), true, JSON.stringify(expected))
}
// Types and clicks in one step, and only once the button takes the click. Right after a file is written the app may
// not have seen it yet: Save then goes gray as soon as the message is typed, and a click on it does nothing.
const save = (message) => app.page.waitForFunction((m) => {
  const input = document.getElementById('message')
  input.value = m
  input.dispatchEvent(new Event('input', { bubbles: true }))
  const button = document.getElementById('save-project')
  if (button.disabled) return false
  document.getElementById('command-output').textContent = ''
  button.click()
  return true
}, message, { timeout: 30_000, polling: 100 })
// On timeout, say what the window showed instead: "Timeout exceeded" alone cannot be acted on.
const said = (text) => app.page.waitForFunction((t) => document.getElementById('command-output').textContent.includes(t), text, { timeout: 90_000 })
  .catch(async (error) => {
    const shown = await run(() => ['command-output', 'last-action-state', 'save-project', 'changed-files-output']
      .map((id) => `--- ${id}${document.getElementById(id).disabled ? ' (disabled)' : ''}\n${document.getElementById(id).textContent.trim().slice(0, 1500)}`).join('\n'))
    throw new Error(`never said "${text}": ${error.message}\n${shown}`)
  })
const tracked = (path) => execFileSync('git', ['-C', path, 'ls-tree', '--name-only', 'HEAD'], { encoding: 'utf8' })

test('the Create form asks one question, Ordinary folder by default', async () => {
  await click('#create-source-new')
  assert.equal(await run(() => document.getElementById('create-project-kind-row').hidden), false)
  assert.equal(await run(() => document.querySelector('input[name="create-project-kind"]:checked').value), 'plain')
  await click('#create-source-existing')
  assert.equal(await run(() => document.getElementById('create-project-kind-row').hidden), true, 'only for a new project')
})

test('an ordinary project gets no marker and no badge', async () => {
  const path = await create('plain one', 'plain')
  await badges({ bids: false, prism: false })
  assert.equal(existsSync(join(path, 'dataset_description.json')), false)
  assert.equal(existsSync(join(path, 'project.json')), false)
})

test('a BIDS project gets its marker and only the BIDS badge', async () => {
  const path = await create('bids one', 'bids')
  await badges({ bids: true, prism: false })
  assert.equal(existsSync(join(path, 'project.json')), false)
})

test('a PRISM project gets both markers and only the PRISM badge; its first Save passes without a validator', async () => {
  const path = await create('prism one', 'prism')
  await badges({ bids: false, prism: true })
  assert.equal(JSON.parse(await readFile(join(path, 'dataset_description.json'), 'utf8')).BIDSVersion, '1.8.0')
  assert.match(JSON.parse(await readFile(join(path, 'project.json'), 'utf8')).PRISM.Version, /^\d+\.\d+\.\d+$/)
  await save('first save')
  await said('Saved')
  assert.match(tracked(path), /project\.json/)
  await writeFile(join(path, 'notes.txt'), 'x')
  await save('second save') // now checked: no validator, so Save still saves and says the data cannot be sent yet
  await said('Your data could not be checked, so it cannot be sent yet. Open Setup and install the PRISM Validator.')
  assert.match(tracked(path), /notes\.txt/)
})

const skip = process.platform === 'win32' ? 'fake validator is a shell script' : false
test('with the validator saying valid, a new PRISM project saves the first and the second time', { skip }, async () => {
  const bin = join(app.userDataDir, 'env', 'bin')
  await mkdir(bin, { recursive: true })
  await writeFile(join(bin, 'prism-validator'), `#!/bin/sh\necho '{"valid":true,"issues":[],"summary":{"errors":0}}'\n`)
  await chmod(join(bin, 'prism-validator'), 0o755)
  const path = await create('prism two', 'prism')
  await badges({ bids: false, prism: true })
  await save('first save')
  await said('Saved')
  await writeFile(join(path, 'notes.txt'), 'x')
  await save('second save')
  await said('Saved')
  assert.match(tracked(path), /notes\.txt/)
})

test('a PRISM study asks for authors and keywords, and writes what was typed', async () => {
  await click('#create-source-new')
  await click('#create-kind-plain')
  assert.equal(await run(() => document.getElementById('create-prism-details').hidden), true)
  await click('#create-kind-prism')
  assert.equal(await run(() => document.getElementById('create-prism-details').hidden), false)
  assert.equal(await run(() => document.getElementById('create-prism-authors').value), 'E2E Test', 'filled from the name set up for saves')
  await run(() => {
    document.getElementById('create-prism-authors').value = 'Ada Lovelace; Müller, Jörg'
    document.getElementById('create-prism-keywords').value = 'memory, fMRI , ageing'
  })
  const path = await create('prism three', 'prism')
  const written = JSON.parse(await readFile(join(path, 'dataset_description.json'), 'utf8'))
  assert.deepEqual([written.Authors, written.Keywords], [['Ada Lovelace', 'Müller, Jörg'], ['memory', 'fMRI', 'ageing']])
})
