// A project shows ONE kind: flat (no badge), BIDS (BIDS badge only) or PRISM (PRISM badge only), in any order of events.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'

let app
const dirs = {}
const env = { ...process.env, GIT_AUTHOR_NAME: 'x', GIT_AUTHOR_EMAIL: 'x@x.io', GIT_COMMITTER_NAME: 'x', GIT_COMMITTER_EMAIL: 'x@x.io' }
const make = async (root, name, files) => {
  const path = join(root, name)
  execFileSync('datalad', ['create', path], { stdio: 'ignore', env })
  // PRISM is recognised from what project.json says, not from the file being there.
  const says = { 'dataset_description.json': '{"Name":"x","BIDSVersion":"1.9.0"}\n', 'project.json': '{"PRISM":{"Version":"1.0"}}\n' }
  for (const file of files) await writeFile(join(path, file), says[file])
  if (files.length) execFileSync('datalad', ['-C', path, 'save', '-m', 'add'], { stdio: 'ignore', env })
  return path
}
const shown = () => app.page.evaluate(() => ({
  bids: !document.getElementById('current-project-bids-badge').hidden,
  prism: !document.getElementById('current-project-prism-badge').hidden
}))
// Both detections arrive asynchronously: wait until the badges settle on what is expected, then check that they stay.
const settles = async (expected) => {
  await app.page.waitForFunction((e) => {
    const bids = !document.getElementById('current-project-bids-badge').hidden
    const prism = !document.getElementById('current-project-prism-badge').hidden
    return bids === e.bids && prism === e.prism
  }, expected, { timeout: 30_000 })
  await new Promise((resolve) => setTimeout(resolve, 1500))
  assert.deepEqual(await shown(), expected)
}

test.before(async () => {
  const root = await mkdtemp(join(tmpdir(), 'dlad-e2e-kind-'))
  dirs.flat = await make(root, 'flat', [])
  dirs.bids = await make(root, 'bids', ['dataset_description.json'])
  dirs.prism = await make(root, 'prism', ['dataset_description.json', 'project.json'])
  app = await launchApp()
})

test.after(async () => {
  await app?.close()
})

test('a flat project shows no kind badge', async () => {
  await app.openProject(dirs.flat)
  await settles({ bids: false, prism: false })
})

test('a BIDS project shows only the BIDS badge', async () => {
  await app.openProject(dirs.bids)
  await settles({ bids: true, prism: false })
})

test('a PRISM project shows only the PRISM badge, with a plain-words tooltip', async () => {
  await app.openProject(dirs.prism)
  await settles({ bids: false, prism: true })
  const title = await app.page.evaluate(() => document.getElementById('current-project-prism-badge').title)
  assert.match(title, /BIDS dataset/)
})

test('switching from PRISM to BIDS to flat leaves exactly one badge, then none', async () => {
  await app.openProject(dirs.prism)
  await settles({ bids: false, prism: true })
  await app.openProject(dirs.bids)
  await settles({ bids: true, prism: false })
  await app.openProject(dirs.prism)
  await settles({ bids: false, prism: true })
  await app.openProject(dirs.flat)
  await settles({ bids: false, prism: false })
})

test('the BIDS badge may show before PRISM arrives, but never together with it', async () => {
  await app.openProject(dirs.flat)
  await app.page.evaluate(() => {
    window.e2eBoth = false
    new MutationObserver(() => {
      if (!document.getElementById('current-project-bids-badge').hidden && !document.getElementById('current-project-prism-badge').hidden) window.e2eBoth = true
    }).observe(document.getElementById('current-project-bids-badge').parentElement, { attributes: true, subtree: true, attributeFilter: ['hidden'] })
  })
  await app.openProject(dirs.prism)
  await settles({ bids: false, prism: true })
  assert.equal(await app.page.evaluate(() => window.e2eBoth), false)
})
