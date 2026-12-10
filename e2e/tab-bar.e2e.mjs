// Real Electron: the start-up render selects Save without throwing, opening another project lands on Save,
// and the tab list says which way it runs.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'

let app
let a
let b
const errors = []

async function repo(name) {
  const dir = await mkdtemp(join(tmpdir(), `dlad-e2e-tabs-${name}-`))
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8' })
  git('init', '-q', '-b', 'main')
  git('config', 'user.email', 'ana@example.org')
  git('config', 'user.name', 'Ana')
  await writeFile(join(dir, 'notes.txt'), 'base\n')
  git('add', '--', '.')
  git('commit', '-qm', 'base')
  return dir
}

test.before(async () => {
  a = await repo('a')
  b = await repo('b')
  app = await launchApp({ trustedPaths: [a, b] })
})
test.after(async () => { await app?.close() })

const selected = () => app.page.evaluate(() => document.querySelector('#project-nav-group [role="tab"][aria-selected="true"]')?.dataset.navTarget)

test('loading the page runs the first render without an error, and Save is the selected tab', async () => {
  app.page.on('pageerror', (error) => errors.push(error.message))
  await app.page.reload()
  await app.page.waitForSelector('#open-settings', { timeout: 20_000 })
  // The page script awaits a few things before the first render; the tab is selected once it has run.
  await app.page.waitForFunction(() => document.querySelector('#project-nav-group [role="tab"][aria-selected="true"]'), null, { timeout: 20_000 })
  assert.deepEqual(errors, [])
  assert.equal(await selected(), 'project-home')
})

test('the tab list runs vertically on a wide window and horizontally when the tabs are a row', async () => {
  const [orientation, narrow] = await app.page.evaluate(() => [
    document.querySelector('#project-nav-group [role="tablist"]').getAttribute('aria-orientation'),
    matchMedia('(max-width: 980px)').matches
  ])
  assert.equal(orientation, narrow ? 'horizontal' : 'vertical')
})

test('opening project B while project A shows Files lands on the Save tab', async () => {
  await app.openProject(a)
  await app.page.click('[data-nav-target="files-panel"]')
  assert.equal(await selected(), 'files-panel')
  await app.openProject(b)
  assert.equal(await selected(), 'project-home')
})
