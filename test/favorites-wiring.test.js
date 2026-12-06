import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(p, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const html = read('../src/gui/renderer/index.html')
const app = read('../src/gui/renderer/app.js')

test('Setup has the Connection Favorites section and Create project has a row of saved servers under each source type', () => {
  assert.match(html, />Connection favorites<\/h4>/)
  for (const id of ['favorites-list', 'favorites-name', 'favorites-address', 'favorites-add', 'favorites-note', 'url-favorites', 'network-favorites']) {
    assert.match(html, new RegExp(`id="${id}"`), id)
  }
})

test('the page loads favorites through cleanFavorites, guarded storage, and shows them as text', () => {
  assert.match(app, /from '\.\/favorites\.js'/)
  assert.match(app, /cleanFavorites\(JSON\.parse\(localStorage\.getItem\(FAVORITES_STORAGE_KEY\)/)
  const at = app.indexOf('function renderFavorites')
  assert.ok(at !== -1)
  const body = app.slice(at, app.indexOf('\n}\n', at))
  assert.match(body, /textContent/)
  assert.doesNotMatch(body, /innerHTML/)
})

test('clicking a saved server only fills the field of its source type', () => {
  const at = app.indexOf('function favoriteIcon')
  assert.ok(at !== -1)
  const body = app.slice(at, app.indexOf('\n}\n', at))
  assert.match(body, /textContent/)
  assert.match(body, /dispatchEvent\(new Event\('input'/)
  assert.doesNotMatch(body, /innerHTML|runCommand|createProject\(|sshBrowse/)
  assert.match(app, /favoriteTarget\(/)
})

test('the Add-favorite row gives the name a narrow column, the address the wide one, and Add its own', () => {
  const css = read('../src/gui/renderer/styles.css')
  assert.match(html, /<div class="field-row favorites-form">/)
  const rule = css.match(/\.favorites-form\s*\{([^}]*)\}/)
  assert.ok(rule, '.favorites-form rule')
  assert.match(rule[1], /grid-template-columns:\s*minmax\(0,\s*1fr\)\s+minmax\(0,\s*3fr\)\s+auto/)
})

test('the start flow text does not mention ssh outside the advanced fold', () => {
  const visible = html
    .replace(/<details class="advanced-ssh"[\s\S]*?<\/details>/g, '')
    .replace(/<div id="ssh-browse-overlay"[\s\S]*?<\/div>\s*<\/div>\s*<\/div>/, '')
    .replace(/<(script|style)[\s\S]*?<\/\1>/g, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/\s(id|class|for|aria-labelledby|aria-controls)="[^"]*"/g, '')
  assert.doesNotMatch(visible, /\bssh\b/i)
  assert.match(html, /<details class="advanced-ssh"><summary>Server with an SSH login \(advanced\)<\/summary>/)
  assert.equal((html.match(/<details class="advanced-ssh"/g) || []).length, 2)
  assert.doesNotMatch(html, /<details class="advanced-ssh" open/)
})
