import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { setupGroups } from '../src/gui/renderer/setup-badge.js'

const html = readFileSync(new URL('../src/gui/renderer/index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const card = /<section id="settings-card"[\s\S]*?<\/section>/.exec(html)[0]
const group = (id) => {
  const start = card.indexOf(`id="${id}"`)
  const next = card.indexOf('<details class="setup-section', start)
  return card.slice(start, next < 0 ? undefined : next)
}

test('Setup is four folded groups: You, This project, Preferences, Tools on this computer', () => {
  const found = [...card.matchAll(/<details class="setup-section"[^>]*id="([^"]+)"([^>]*)>\s*<summary><h3 class="setup-section-title">([^<]+)</g)]
  assert.deepEqual(found.map((m) => [m[1], m[3]]), [
    ['setup-you', 'You'], ['setup-project', 'This project'], ['setup-prefs', 'Preferences'], ['setup-tools', 'Tools on this computer']
  ])
  for (const m of found) assert.doesNotMatch(m[0], /\sopen[\s>]/, `${m[1]} starts folded`)
})

test('every setting is in its group, deleting is folded away, long explanations are behind "What is this?"', () => {
  for (const [id, parts] of [
    ['setup-you', ['identity-open', 'favorites-add']],
    ['setup-project', ['source-accepts-select', 'add-remote', 'disconnect-remote', 'delete-project-open']],
    ['setup-prefs', ['bids-auto-nest-toggle', 'save-tips-toggle', 'command-log-toggle']],
    ['setup-tools', ['check-env', 'environment-output', 'prism-env-status', 'prism-env-install']]
  ]) for (const part of parts) assert.ok(group(id).includes(`id="${part}"`), `${part} in ${id}`)
  assert.match(card, /<details class="danger-zone">\s*<summary[^>]*>Delete this project…<\/summary>/)
  for (const help of ['bids-auto-nest-help', 'save-tips-help', 'command-log-help']) {
    assert.match(card, new RegExp(`<summary>What is this\\?</summary>\\s*<(div|p) id="${help}"`), help)
  }
})

test('a group asks for attention only when something is known to be missing', () => {
  const ok = setupGroups({ identity: { complete: true, name: 'Ada', email: 'a@x.org' }, toolsMissing: 0, validatorReady: true })
  assert.deepEqual(ok, { you: { state: 'Ada', needs: false }, tools: { state: 'All ready', needs: false } })
  const unknown = setupGroups({})
  assert.deepEqual(unknown, { you: { state: '', needs: false }, tools: { state: '', needs: false } })
  const bad = setupGroups({ identity: { complete: false }, toolsMissing: 2, validatorReady: false })
  assert.deepEqual(bad.you, { state: 'Name and email missing', needs: true })
  assert.deepEqual(bad.tools, { state: '2 tools missing', needs: true })
  assert.deepEqual(setupGroups({ toolsMissing: 0, validatorReady: false }).tools, { state: 'Data checker not installed', needs: true })
  assert.deepEqual(setupGroups({ validatorReady: true }).tools, { state: '', needs: false }) // tools not checked yet
})
