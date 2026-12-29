import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { describeFolders, describeTypeBadge, describeValidity, moreProblemsLine, saveButtonLabels } from '../src/gui/renderer/project-card.js'

const read = (path) => readFileSync(new URL(`../${path}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const html = read('src/gui/renderer/index.html')
const app = read('src/gui/renderer/app.js')
const ds = (...paths) => ['.', ...paths].map((relativePath) => ({ relativePath }))
const subs = (n) => Array.from({ length: n }, (_, i) => `sub-${String(i + 1).padStart(2, '0')}`)

// --- folder line ---

test('a BIDS/PRISM project names its subject folders and says each is tracked on its own', () => {
  assert.equal(describeFolders(ds(...subs(43)), { bidsLike: true }), '43 subject folders, each tracked on its own')
  assert.equal(describeFolders(ds('sub-01'), { bidsLike: true }), '1 subject folder, tracked on its own')
})

test('other top-level folders that are tracked on their own are named after the subjects', () => {
  assert.equal(
    describeFolders(ds(...subs(2), 'derivatives', 'sourcedata'), { bidsLike: true }),
    '2 subject folders, each tracked on its own. Also on their own: derivatives, sourcedata'
  )
  assert.equal(describeFolders(ds('derivatives'), { bidsLike: true }), 'Contains 1 separately tracked folder: derivatives')
})

test('a project that is not BIDS/PRISM, or has no subjects, says "separately tracked folders" (no jargon)', () => {
  assert.equal(describeFolders(ds('a', 'b'), { bidsLike: false }), 'Contains 2 separately tracked folders')
  assert.equal(describeFolders(ds('sub-01', 'sub-02'), { bidsLike: false }), 'Contains 2 separately tracked folders')
  assert.equal(describeFolders(ds('x'), { bidsLike: false }), 'Contains 1 separately tracked folder')
})

test('nothing nested, no project, or only the root: no line; deeper folders are not counted as subjects', () => {
  assert.equal(describeFolders([], { bidsLike: true }), '')
  assert.equal(describeFolders(undefined, { bidsLike: true }), '')
  assert.equal(describeFolders(ds(), { bidsLike: true }), '')
  assert.equal(describeFolders(ds('sub-01', 'sub-01/ses-1'), { bidsLike: true }), '1 subject folder, tracked on its own')
})

test('more than three other folders are cut short', () => {
  assert.match(describeFolders(ds('sub-01', 'a', 'b', 'c', 'd'), { bidsLike: true }), /Also on their own: a, b, c and 1 more$/)
})

// --- type badge ---

test('only a plain Git folder (or an unknown one) gets a type badge; DataLad projects show none', () => {
  assert.equal(describeTypeBadge('git').hidden, false)
  assert.equal(describeTypeBadge('git').text, 'Git')
  assert.match(describeTypeBadge('git').title, /data on demand/i)
  for (const c of ['dataset', 'superdataset']) assert.equal(describeTypeBadge(c).hidden, true)
  assert.equal(describeTypeBadge('dataset').text, 'DataLad')
  assert.equal(describeTypeBadge('superdataset').text, 'DataLad') // no more "DataLad + Links"
  assert.equal(describeTypeBadge(undefined).text, 'Unknown')
})

// --- validity badge ---

test('validity: valid, invalid, checking and not checked, each with plain words', () => {
  assert.deepEqual(describeValidity({ label: 'PRISM', check: { verdict: 'valid' } }), { text: 'PRISM ✓ valid', tone: 'ok', title: 'Checked with the validator: no problems found.' })
  assert.equal(describeValidity({ label: 'BIDS', check: { verdict: 'invalid', errorCount: 3 } }).text, 'BIDS ✗ 3 problems')
  assert.equal(describeValidity({ label: 'BIDS', check: { verdict: 'invalid', errorCount: 1 } }).text, 'BIDS ✗ 1 problem')
  assert.equal(describeValidity({ label: 'BIDS', check: { verdict: 'invalid', errorCount: 0 } }).text, 'BIDS ✗ not valid')
  assert.equal(describeValidity({ label: 'PRISM', check: { verdict: 'checking' } }).text, 'PRISM · checking…')
  const missing = describeValidity({ label: 'PRISM', check: { verdict: 'unchecked', reason: 'validator-missing' } })
  assert.equal(missing.text, 'PRISM · not checked')
  assert.match(missing.title, /Setup/)
  assert.equal(describeValidity({ label: 'PRISM', check: { verdict: 'unchecked', reason: 'failed' } }).tone, 'unknown')
})

test('validity: names the validator that checked, and keeps the version written in the study apart from it', () => {
  const by = 'prism-validator 1.27.2'
  const valid = describeValidity({ label: 'PRISM', studyVersion: '1.26.2', check: { verdict: 'valid', validatorVersion: by } })
  assert.equal(valid.text, 'PRISM ✓ valid')
  assert.equal(valid.title, 'Checked with prism-validator 1.27.2: no problems found. This study was made with PRISM 1.26.2.')
  const invalid = describeValidity({ label: 'PRISM', check: { verdict: 'invalid', errorCount: 2, validatorVersion: by } })
  assert.equal(invalid.title, 'Checked with prism-validator 1.27.2. Click to see what to fix.')
  assert.equal(describeValidity({ label: 'PRISM', studyVersion: '1.26.2', check: null }).title, 'This study was made with PRISM 1.26.2.')
})

test('the study version is not part of the badge text, and the check says which validator it used', () => {
  assert.doesNotMatch(app, /`PRISM \$\{version\}`/)
  assert.match(app, /describeValidity\(\{ label, check, studyVersion/)
  const main = readFileSync(new URL('../src/gui/main.js', import.meta.url), 'utf8')
  assert.match(/handle\('prism:check'[\s\S]*?\n\}\)/.exec(main)[0], /\{ \.\.\.result, validatorVersion \}/)
})

test('validity: no result yet, or a nonsense one, never reads as valid', () => {
  for (const check of [null, undefined, {}, { verdict: 'VALID' }, { verdict: 'valid-ish' }, 'valid']) {
    const out = describeValidity({ label: 'PRISM', check })
    assert.equal(out.text, 'PRISM', JSON.stringify(check))
    assert.equal(out.tone, 'unknown')
  }
  assert.equal(describeValidity({ label: 'PRISM', check: { verdict: 'invalid', errorCount: '<b>9</b>' } }).text, 'PRISM ✗ not valid')
})

// --- markup ---

test('Switch Project is the first button in the header, left of Setup', () => {
  const header = /<header id="app-header"[\s\S]*?<\/header>/.exec(html)?.[0] ?? ''
  const actions = /class="hero-actions"[\s\S]*?id="open-docs"/.exec(header)?.[0] ?? ''
  assert.ok(actions.indexOf('id="switch-project"') >= 0, 'Switch Project is in the header actions')
  assert.ok(actions.indexOf('id="switch-project"') < actions.indexOf('id="open-settings"'), 'before Setup')
  assert.ok(!/<section id="project-strip"[\s\S]*?id="switch-project"[\s\S]*?<\/section>/.test(html), 'no longer in the project card')
})

test('the project card has a "project" part and a "right now" part', () => {
  const strip = /<section id="project-strip"[\s\S]*?<\/section>/.exec(html)?.[0] ?? ''
  const about = strip.indexOf('id="project-strip-about"')
  const now = strip.indexOf('id="project-strip-now"')
  assert.ok(about >= 0 && now > about, 'two parts, project first')
  for (const id of ['current-project-title', 'current-project-path', 'current-project-nested-info', 'current-project-badge', 'current-project-bids-badge', 'current-project-prism-badge']) {
    assert.ok(strip.indexOf(`id="${id}"`) > about && strip.indexOf(`id="${id}"`) < now, `${id} is in the project part`)
  }
  for (const id of ['project-status-line', 'last-commit-meta', 'last-action-state']) {
    assert.ok(strip.indexOf(`id="${id}"`) > now, `${id} is in the right-now part`)
  }
})

test('the BIDS and PRISM badges are buttons; their problem list and Check again live in the Save area', () => {
  assert.match(html, /<button[^>]*id="current-project-bids-badge"/)
  assert.match(html, /<button[^>]*id="current-project-prism-badge"/)
  assert.doesNotMatch(html, /id="validity-details"/)
})

test('the project block is compact: facts share lines, no "Right now" heading, "Current project" only read aloud', () => {
  assert.match(html, /<p id="current-project-title" class="sr-only">Current Project<\/p>/)
  assert.doesNotMatch(html, />Right now</i)
  assert.match(html, /<div class="strip-facts">\s*<p id="current-project-path"[^>]*>[^<]*<\/p>\s*<p id="current-project-nested-info"[^>]*><\/p>\s*<p id="current-project-check-note"[^>]*><\/p>\s*<\/div>/)
  assert.match(html, /<div class="strip-saved">\s*<p id="project-status-line"[^>]*>[^<]*<\/p>\s*<p id="last-commit-meta"[^>]*>[^<]*<\/p>\s*<\/div>/)
  const css = readFileSync(new URL('../src/gui/renderer/styles.css', import.meta.url), 'utf8')
  for (const selector of ['.strip-facts', '.strip-saved']) {
    const rule = new RegExp(`\\n\\${selector}(?: |,[^{]*)\\{([^}]*)\\}`).exec(css.replace(/\r\n/g, '\n'))?.[1] ?? ''
    assert.match(rule, /flex-wrap:\s*wrap/, `${selector} puts things side by side and wraps`)
    assert.doesNotMatch(rule, /flex-direction:\s*column/, selector)
  }
})

// --- wiring ---

test('the check runs when a project is opened and after a Save, cancels the one before, and shows text with textContent only', () => {
  assert.match(app, /async function refreshValidity\(/)
  const body = app.slice(app.indexOf('async function refreshValidity('), app.indexOf('async function refreshValidity(') + 2500)
  assert.match(body, /api\.cancelCommand\(/)
  assert.match(body, /api\.checkPrism\(projectPath, runId, fresh\)/)
  assert.match(body, /projectPath !== state\.rootProjectPath/)
  assert.doesNotMatch(body, /innerHTML/)
  assert.match(app, /void refreshValidity\(projectPath\)/) // on open
  assert.match(app, /commandName === 'save'[^\n]*refreshValidity\(nextProjectPath\)/) // after a Save, also a blocked one
})

test('moreProblemsLine: says how many problems are not listed, singular for one, nothing for odd numbers', () => {
  assert.equal(moreProblemsLine(11, 10), '... and 1 more problem not shown here')
  assert.equal(moreProblemsLine(113, 10), '... and 103 more problems not shown here')
  for (const [c, l] of [[10, 10], [3, 10], [12.5, 10], [Infinity, 10], [NaN, 10], [undefined, 10], ['13', 10]]) assert.equal(moreProblemsLine(c, l), null)
})

test('projectKind: a project is flat, BIDS or PRISM, and PRISM implies BIDS', async () => {
  const { projectKind } = await import('../src/gui/renderer/project-card.js')
  assert.equal(projectKind({ isBids: false, prism: null }), 'flat')
  assert.equal(projectKind({ isBids: false }), 'flat')
  assert.equal(projectKind({}), 'flat')
  assert.equal(projectKind(), 'flat')
  assert.equal(projectKind({ isBids: true, prism: null }), 'bids')
  assert.equal(projectKind({ isBids: true, prism: { kind: 'bids' } }), 'bids')
  assert.equal(projectKind({ isBids: true, prism: { kind: 'prism' } }), 'prism')
  assert.equal(projectKind({ isBids: false, prism: { kind: 'prism' } }), 'prism')
  assert.equal(projectKind({ isBids: undefined, prism: { kind: 'prism' } }), 'prism')
})

test('badgeVisibility: never both badges, a flat project has none', async () => {
  const { badgeVisibility } = await import('../src/gui/renderer/project-card.js')
  assert.deepEqual(badgeVisibility('flat'), { bids: false, prism: false })
  assert.deepEqual(badgeVisibility('bids'), { bids: true, prism: false })
  assert.deepEqual(badgeVisibility('prism'), { bids: false, prism: true })
  assert.deepEqual(badgeVisibility('nonsense'), { bids: false, prism: false })
})

test('app.js decides badge visibility in one place', () => {
  assert.equal((app.match(/currentProjectBidsBadge\.hidden\s*=/g) ?? []).length, 1)
  assert.equal((app.match(/currentProjectPrismBadge\.hidden\s*=/g) ?? []).length, 1)
  assert.match(app, /function renderKindBadges\(/)
  assert.match(app, /badgeVisibility\(projectKind\(/)
})

test('the PRISM badge keeps saying it is a BIDS dataset with PRISM extras, also after a check result', () => {
  assert.match(html, /id="current-project-prism-badge"[^>]*title="PRISM project \(a BIDS dataset/)
  assert.match(app, /PRISM_BADGE_TITLE/)
})

import { describeSyncScope } from '../src/gui/renderer/project-card.js'

test('describeSyncScope: says what is sent and what stays on this computer', () => {
  const scope = (currentBranch, localBranches, kind = null) => describeSyncScope({ currentBranch, localBranches, kind })
  assert.equal(scope('main', ['main']), '')
  assert.equal(scope(null, ['main', 'wip'], 'bids'), '')
  assert.equal(scope('main', ['main', 'wip']), 'Send shares the branch you are on: main. Your other branch wip stays on this computer.')
  assert.equal(scope('main', ['main', 'a', 'b', 'c', 'd']), 'Send shares the branch you are on: main. Your other branches stay on this computer: a, b, c and 1 more.')
  assert.equal(scope('main', ['main', 'a', 'b']), 'Send shares the branch you are on: main. Your other branches stay on this computer: a, b.')
  assert.equal(scope('main', ['main'], 'bids'), 'Only data that passes the BIDS check is sent.')
  assert.equal(scope('main', ['main', 'wip'], 'prism'), 'Send shares the branch you are on: main. Your other branch wip stays on this computer. Only data that passes the PRISM check is sent.')
  // Windows keeps an internal copy of the branch; it is the same work, not another branch.
  assert.equal(scope('adjusted/main(unlocked)', ['adjusted/main(unlocked)', 'main', 'git-annex']), '')
})

test('describeSyncScope: git-annex internals (synced/*) are never listed as other branches', () => {
  const scope = (currentBranch, localBranches) => describeSyncScope({ currentBranch, localBranches, kind: null })
  assert.equal(scope('main', ['main', 'synced/main']), '')
  assert.equal(scope('adjusted/main(unlocked)', ['adjusted/main(unlocked)', 'synced/main', 'wip']),
    'Send shares the branch you are on: main. Your other branch wip stays on this computer.')
})

// --- Save buttons ---

test('saveButtonLabels: plain words for the four cases', () => {
  assert.deepEqual(saveButtonLabels({ kind: null, hasRemote: false }), { main: 'Save this step', secondary: null })
  assert.deepEqual(saveButtonLabels({ kind: 'bids', hasRemote: false }), { main: 'Validate and save', secondary: null })
  assert.deepEqual(saveButtonLabels({ kind: 'prism', hasRemote: false }), { main: 'Validate and save', secondary: null })
  assert.deepEqual(saveButtonLabels({ kind: null, hasRemote: true }), { main: 'Save and send', secondary: 'Save on this computer only' })
  assert.deepEqual(saveButtonLabels({ kind: 'bids', hasRemote: true }), { main: 'Validate, save and send', secondary: 'Validate and save on this computer only' })
})
