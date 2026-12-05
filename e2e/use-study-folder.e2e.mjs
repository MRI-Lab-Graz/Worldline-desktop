// Real Electron. A study folder that already exists becomes a project through "Use a study folder I already have":
// the app says what it found, saves none of the person's files, and the first Save does.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, readFile, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot } from './fixtures.mjs'

let app
let study
let plain
let claimed
const saved = () => execFileSync('git', ['-C', study, 'ls-tree', '--name-only', 'HEAD'], { encoding: 'utf8' })
const wait = (fn, arg) => app.page.waitForFunction(fn, arg, { timeout: 90_000 })

test.before(async () => {
  const root = await createTempRoot()
  study = join(root, 'my old study')
  await mkdir(join(study, 'sub-001'), { recursive: true })
  await writeFile(join(study, 'dataset_description.json'), '{"Name":"x","BIDSVersion":"1.8.0"}')
  await writeFile(join(study, 'sub-001', 'a.tsv'), 'a\n')
  plain = join(root, 'interviews')
  claimed = join(root, 'not yet bids')
  for (const dir of [plain, claimed]) {
    await mkdir(join(dir, 'sub-001'), { recursive: true })
    await writeFile(join(dir, 'sub-001', 'a.tsv'), 'a\n')
    await writeFile(join(dir, 'project.json'), '{"name":"web app"}')
  }
  await writeFile(join(plain, 'dataset_description.json'), '{"Name":"x"}')
  app = await launchApp({ trustedPaths: [study, plain, claimed] })
})
test.after(async () => { await app?.close() })

test('the study is described, set up without saving any file of it, and not nested yet', async () => {
  await app.page.evaluate(() => {
    document.getElementById('onboarding-tile-create').click()
    document.getElementById('create-source-existing').click()
  })
  assert.equal(await app.page.evaluate(() => document.getElementById('create-project-name-row').hidden), true)
  await app.page.evaluate((path) => {
    const input = document.getElementById('create-project-path')
    input.value = path
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('blur'))
  }, study)
  await wait(() => /Found: a BIDS study, 1 subject folder/.test(document.getElementById('create-project-target').textContent))
  await app.page.evaluate(() => document.getElementById('create-project').click())
  await wait(() => /Nothing of yours is saved yet/.test(document.getElementById('create-project-output').textContent))
  assert.doesNotMatch(saved(), /sub-001|dataset_description/)
  assert.equal(existsSync(join(study, 'sub-001', '.git')), false)
  await wait(() => document.getElementById('changed-files-output').textContent.includes('sub-001'))
})

// Chooses the folder under "Use a study folder I already have" and waits until the app said what it found.
async function choose(path) {
  await app.page.evaluate((value) => {
    document.getElementById('onboarding-tile-create').click()
    document.getElementById('create-source-existing').click()
    const input = document.getElementById('create-project-path')
    input.value = value
    input.dispatchEvent(new Event('input', { bubbles: true }))
    input.dispatchEvent(new Event('blur'))
  }, path)
  await wait(() => /ordinary folder with 1 subject folder/.test(document.getElementById('create-project-target').textContent))
  assert.equal(await app.page.evaluate(() => document.getElementById('create-project-found-bids-row').hidden), false)
  assert.equal(await app.page.evaluate(() => document.getElementById('create-project-found-bids').checked), false)
}
async function setUp(path) {
  await app.page.evaluate(() => {
    document.getElementById('create-project-output').textContent = ''
    document.getElementById('create-project').click()
  })
  await wait((value) => document.getElementById('current-project-path').textContent === value &&
    /Nothing of yours is saved yet/.test(document.getElementById('create-project-output').textContent), path)
}

test('without the tick the folder stays ordinary: no marker, files can be picked, and the page says why', async () => {
  await choose(plain)
  await setUp(plain)
  await wait(() => document.getElementById('current-project-check-note').textContent.includes('has no BIDSVersion'))
  assert.equal(await readFile(join(plain, 'dataset_description.json'), 'utf8'), '{"Name":"x"}')
  await wait(() => document.getElementById('changed-files-output').textContent.includes('sub-001'))
  assert.deepEqual(await app.page.evaluate(() => [
    document.getElementById('current-project-bids-badge').hidden,
    document.getElementById('current-project-prism-badge').hidden,
    document.getElementById('changed-files-hint').textContent
  ]), [true, true, 'Choose which changed files this save should include.'])
})

test('the tick makes it a BIDS study', async () => {
  await choose(claimed)
  await app.page.evaluate(() => document.getElementById('create-project-found-bids').click())
  await setUp(claimed)
  await wait(() => !document.getElementById('current-project-bids-badge').hidden)
  assert.equal(JSON.parse(await readFile(join(claimed, 'dataset_description.json'), 'utf8')).BIDSVersion, '1.8.0')
  assert.equal(await app.page.evaluate(() => document.getElementById('current-project-check-note').hidden), true)
})
