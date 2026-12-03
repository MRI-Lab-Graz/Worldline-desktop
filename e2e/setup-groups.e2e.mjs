// Real Electron. Setup opens as four folded groups; only a group that needs something opens by itself.
import test from 'node:test'
import assert from 'node:assert/strict'
import { launchApp } from './electron-driver.mjs'

let app
test.before(async () => { app = await launchApp() })
test.after(async () => { await app?.close() })

test('with a name set and no data checker, only the tools group is open', async () => {
  const page = app.page
  await page.evaluate(() => {
    document.getElementById('close-settings').click()
    for (const group of document.querySelectorAll('#settings-card > details')) group.open = false
    document.getElementById('open-settings').click()
  })
  await page.waitForFunction(() => document.getElementById('setup-tools').open, null, { timeout: 30_000 })
  const open = await page.evaluate(() => [...document.querySelectorAll('#settings-card > details')].filter((g) => g.open).map((g) => g.id))
  assert.deepEqual(open, ['setup-tools'])
  assert.match(await page.evaluate(() => document.getElementById('setup-you-state').textContent), /E2E Test/)
  assert.equal(await page.isVisible('#delete-project-open'), false)
  await page.click('#setup-you > summary')
  assert.equal(await page.isVisible('#identity-open'), true)
})
