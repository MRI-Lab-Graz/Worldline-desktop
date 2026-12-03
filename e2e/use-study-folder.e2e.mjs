// Real Electron. A study folder that already exists becomes a project through "Use a study folder I already have":
// the app says what it found, saves none of the person's files, and the first Save does.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot } from './fixtures.mjs'

let app
let study
const saved = () => execFileSync('git', ['-C', study, 'ls-tree', '--name-only', 'HEAD'], { encoding: 'utf8' })
const wait = (fn, arg) => app.page.waitForFunction(fn, arg, { timeout: 90_000 })

test.before(async () => {
  const root = await createTempRoot()
  study = join(root, 'my old study')
  await mkdir(join(study, 'sub-001'), { recursive: true })
  await writeFile(join(study, 'dataset_description.json'), '{"Name":"x","BIDSVersion":"1.8.0"}')
  await writeFile(join(study, 'sub-001', 'a.tsv'), 'a\n')
  app = await launchApp({ trustedPaths: [study] })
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
