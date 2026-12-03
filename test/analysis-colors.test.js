// The navigation and "Work on this project" take the colour of what is worked on; the rest of the page keeps its
// colours. Text on those colours must stay readable (WCAG 4.5:1).
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const css = '\n' + readFileSync(new URL('../src/gui/renderer/styles.css', import.meta.url), 'utf8').replace(/\r\n/g, '\n').replace(/\/\*[\s\S]*?\*\//g, '')
const vars = (selector) => {
  const at = css.indexOf(`\n${selector} {`)
  assert.ok(at !== -1, `${selector} is missing`)
  return Object.fromEntries([...css.slice(at, css.indexOf('\n}', at)).matchAll(/(--[\w-]+):\s*([^;]+);/g)].map((m) => [m[1], m[2].trim()]))
}
const luminance = (hex) => {
  assert.match(hex, /^#[0-9a-f]{6}$/i, `a plain colour is needed to check it, not ${hex}`)
  const [r, g, b] = [1, 3, 5].map((at) => parseInt(hex.slice(at, at + 2), 16) / 255)
    .map((c) => (c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4))
  return 0.2126 * r + 0.7152 * g + 0.0722 * b
}
const contrast = (a, b) => {
  const [low, high] = [luminance(a), luminance(b)].sort((x, y) => x - y)
  return (high + 0.05) / (low + 0.05)
}

const root = vars(':root')
const parts = ':is(.view-switch, .work-bar, .tools-nav, .save-view)'
const names = ['raw', 'analysis', 'unknown']
const body = Object.fromEntries(names.map((view) => [view, vars(`body[data-view='${view}']`)]))
const views = Object.fromEntries(names.map((view) => [view, { ...body[view], ...vars(`body[data-view='${view}'] ${parts}`) }]))

test('each view has its own colour: warm brown, blue #2f6f8f, grey', () => {
  assert.equal(views.raw['--view-accent'], '#9f680a')
  assert.equal(views.analysis['--view-accent'], '#2f6f8f')
  const grey = views.unknown['--view-accent']
  assert.equal(new Set([views.raw['--view-accent'], '#2f6f8f', grey]).size, 3)
  for (const view of Object.values(views)) assert.equal(view['--teal'], 'var(--view-accent)')
})

test('only the navigation and "Work on this project" change: the page keeps its colours', () => {
  for (const name of names) assert.deepEqual(Object.keys(body[name]), ['--view-accent'], name)
  assert.doesNotMatch(css, /body\[data-view[^{]*::after/, 'no frame around the window')
  for (const [, selector] of css.matchAll(/\n(body\[data-view[^{\n]*) \{/g)) {
    assert.ok(/^body\[data-view='\w+'\]( :is\(.*\)| \.view-banner::before)?$/.test(selector), selector)
  }
})

test('text stays readable in every view (4.5:1 at least)', () => {
  for (const [name, view] of Object.entries(views)) {
    const accent = view['--view-accent']
    const pairs = [['#ffffff', accent], [accent, '#ffffff']]
    pairs.push([root['--ink'], view['--teal-soft']], [root['--ink-soft'], view['--teal-soft']])
    for (const [text, background] of pairs) {
      assert.ok(contrast(text, background) >= 4.5, `${name}: ${text} on ${background} is only ${contrast(text, background).toFixed(2)}`)
    }
  }
})

test('the banner and the chosen button are white on the view colour', () => {
  for (const selector of ['.view-banner', ".view-button[aria-current='true']"]) {
    const at = css.indexOf(`\n${selector} {`)
    assert.ok(at !== -1, `${selector} is missing`)
    const rule = css.slice(at, css.indexOf('\n}', at))
    assert.match(rule, /background:\s*var\(--view-accent\)/)
    assert.match(rule, /(?<!-)color:\s*#ffffff/)
  }
})

test('colour is never the only sign: icons and a tick', () => {
  assert.match(css, /\[aria-current='true'\] \.view-button-title::before \{\s*content: '✓'/)
  for (const view of ['raw', 'analysis', 'unknown']) {
    assert.match(css, new RegExp(`body\\[data-view='${view}'\\] \\.view-banner::before \\{\\s*content: '`))
  }
})

// Browns inside those parts follow the view through two variables set only there; everywhere else the colour is the
// one written.
test('browns follow the view inside those parts, and stay as written everywhere else', () => {
  const turned = [...css.matchAll(/oklch\(from (#[0-9a-f]+|rgba?\([^)]*\)) l ([^()]*\([^()]*\)) ([^()]*\([^()]*\))\)/gi)]
  assert.ok(turned.length > 50, `only ${turned.length}`)
  for (const [, , chroma, hue] of turned) assert.deepEqual([chroma, hue], ['var(--view-c, c)', 'var(--view-h, h)'])
  assert.doesNotMatch(css.slice(0, css.indexOf("\nbody[data-view='raw']")), /--view-[ch]:/)
  assert.equal(root['--view-h'], undefined)
  assert.equal(views.raw['--view-h'], undefined, 'raw data keeps the browns as they are')
  assert.equal(views.analysis['--view-h'], '232')
  assert.equal(views.unknown['--view-c'], '0')
})
