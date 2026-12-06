import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (p) => readFileSync(new URL(`../src/gui/renderer/${p}`, import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// Body of the first rule whose selector list contains exactly `sel`.
function ruleBody (css, sel) {
  for (const m of css.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    if (m[1].split(',').map((s) => s.trim()).includes(sel)) return m[2]
  }
  return null
}

test('BIDS/PRISM badge: two-class ok/bad rules exist with the green/red colours', () => {
  const css = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const ok = ruleBody(css, '.badge-bids.badge-ok')
  const bad = ruleBody(css, '.badge-bids.badge-bad')
  // two classes = higher specificity than the single-class .badge-bids that comes later
  assert.ok(ok, 'rule .badge-bids.badge-ok exists')
  assert.ok(bad, 'rule .badge-bids.badge-bad exists')
  assert.match(ok, /background:\s*#e3f3e6/i)
  assert.match(ok, /color:\s*#1f6b34/i)
  assert.match(bad, /background:\s*#fbe3e3/i)
  assert.match(bad, /color:\s*#9b1c1c/i)
})

test('the last-action message has a heading right before the pill', () => {
  const html = read('index.html')
  assert.match(
    html,
    /<div class="strip-state-group">\s*<p class="strip-label">Last action<\/p>\s*<span id="last-action-state"/
  )
})

test('the last-action heading and pill sit side by side, like the project badges', () => {
  const css = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, '')
  const html = read('index.html')
  assert.doesNotMatch(ruleBody(css, '.strip-state-group'), /flex-direction:\s*column/)
  assert.doesNotMatch(css, /\.strip-state-column\s*\{[^}]*flex-direction:\s*column/)
  const groups = [...html.matchAll(/<div class="(strip-state-group[^"]*)">([\s\S]*?)<\/div>/g)]
  const last = groups.find((g) => g[2].includes('id="last-action-state"'))
  assert.ok(last)
  assert.ok(!groups.some((g) => g[2].includes('id="open-tools"')), 'the Tools bar is its own row, not a badge')
})

test('the wait notice reads "your project is still opening" and is cleared when opening ends', () => {
  const app = read('app.js')
  assert.ok(!app.includes('the other folder is still opening'))
  assert.equal(app.split('Wait: your project is still opening.').length - 1, 3)
  assert.match(app, /function clearWaitNotice\(\)/)
  const sw = app.match(/function setSwitching\(switching\) \{[\s\S]*?\n\}/)[0]
  assert.match(sw, /clearWaitNotice\(\)/)
  const opening = app.match(/async function showingOpening[\s\S]*?\n\}/)[0]
  assert.match(opening, /state\.pendingView = before[\s\S]*clearWaitNotice\(\)/)
})

test('the last-saved pill uses the neutral chip colour, not the pink reminder', () => {
  const css = read('styles.css').replace(/\/\*[\s\S]*?\*\//g, '')
  assert.equal(ruleBody(css, '.hero-meta-reminder'), ruleBody(css, '.hero-meta-idle'))
})
