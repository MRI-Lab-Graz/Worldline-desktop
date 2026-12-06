// Real Electron. With DataLad missing from PATH the start page says so in one plain line, and its button opens Setup at Tools.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile, chmod } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join, delimiter } from 'node:path'
import { launchApp } from './electron-driver.mjs'

let app
// On Windows the app only runs .exe/.com tools (never a .cmd shim) and no test hook fakes a missing tool, so this
// cannot be staged there; the startNotice unit tests cover the logic.
const skip = process.platform === 'win32' && 'a missing tool cannot be faked on Windows (only .exe/.com are looked up)'

test.before(async () => {
  if (skip) return
  // A datalad that always fails counts as missing.
  const bin = await mkdtemp(join(tmpdir(), 'dlad-e2e-nodatalad-'))
  await writeFile(join(bin, 'datalad'), '#!/bin/sh\nexit 1\n')
  await chmod(join(bin, 'datalad'), 0o755)
  app = await launchApp({ env: { PATH: `${bin}${delimiter}${process.env.PATH}` } })
})
test.after(async () => { await app?.close() })

test('a missing tool shows one calm line and its button opens Setup at Tools', { skip }, async () => {
  const page = app.page
  await page.waitForSelector('#start-notice:not([hidden])', { timeout: 30_000 })
  assert.match(await page.textContent('#start-notice-text'), /missing on this computer/)
  assert.equal(await page.getAttribute('#start-notice', 'role'), 'status')
  assert.equal(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth), true)
  await page.evaluate(() => { document.getElementById('setup-tools').open = false })
  await page.click('#start-notice-button')
  await page.waitForFunction(() => document.getElementById('setup-tools').open && !document.getElementById('settings-card').hidden, null, { timeout: 10_000 })
})
