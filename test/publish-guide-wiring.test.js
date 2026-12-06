// The Sync tab's pre-publish list and where-to-publish guide, read as text (the page needs a window).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { isAllowedExternalUrl } from '../src/gui/external-links.js'
import { loadAppFunctions } from './helpers-app-fns.js'

const html = readFileSync(new URL('../src/gui/renderer/index.html', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const sync = html.slice(html.indexOf('id="sync-data-section"'), html.indexOf('id="files-panel"'))

test('Mark as version is in the Sync tab, next to Send, and no longer in History', () => {
  assert.match(sync, /id="tm-mark-version"/)
  assert.match(sync, /id="tm-version-name"/)
  assert.ok(sync.indexOf('id="publish-project"') < sync.indexOf('id="tm-mark-version"'))
  assert.equal((html.match(/id="tm-mark-version"/g) ?? []).length, 1)
})

test('the Sync tab has the checklist and three where-to-publish blocks, each with one allowed https link', () => {
  assert.match(sync, /id="publish-checklist"/)
  const links = [...sync.matchAll(/<a\b[^>]*>/g)].map((m) => m[0])
  assert.equal(links.length, 3)
  for (const tag of links) {
    assert.ok(isAllowedExternalUrl(/href="([^"]+)"/.exec(tag)[1]), tag)
    assert.match(tag, /rel="noopener noreferrer"/)
    assert.match(tag, /target="_blank"/)
  }
  for (const name of ['OpenNeuro', 'Zenodo', 'OSF']) assert.match(sync, new RegExp(name))
})

test('the checklist is drawn with textContent from publishChecklist', () => {
  assert.match(app, /import \{ publishChecklist \} from '\.\/publish-check\.js'/)
  const calls = []
  const makeItem = () => ({ children: [], className: '', textContent: '', set dataset(v) {} })
  const { renderPublishChecklist } = loadAppFunctions(['renderPublishChecklist'], {
    state: { projectHealthSnapshot: { hasUpstream: true, ahead: 1 }, workingTreeSnapshot: { totalChanged: 0 }, rootProjectIsBids: false, rootProjectPrism: null, rootProjectCheck: null, ownVersionCount: 0, projectDescription: null },
    elements: { publishChecklist: { replaceChildren: (...items) => calls.push(...items) } },
    document: { createElement: () => makeItem() },
    publishChecklist: (h) => { calls.push(h); return [{ id: 'saved', ok: false, text: '<b>x</b>' }] },
    projectKind: () => 'flat'
  })
  renderPublishChecklist()
  assert.equal(calls[0].unsaved, 0)
  assert.equal(calls[0].ahead, 1)
  assert.equal(calls[0].kind, 'flat')
  assert.equal(calls[1].textContent, 'To do: <b>x</b>')
})
