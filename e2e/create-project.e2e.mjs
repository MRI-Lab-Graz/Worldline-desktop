// Real Electron. Create Project: the placeholder asks for the right folder, and saved servers are one click away.
import test from 'node:test'
import assert from 'node:assert/strict'
import { launchApp } from './electron-driver.mjs'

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
