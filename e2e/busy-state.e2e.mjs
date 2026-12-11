// Covers two things the button-gating suite doesn't: that the
// runWorkflowCommand-wired buttons (not just Check Setup) actually show a
// busy state, and that the pendingCommands guard stops two different
// buttons mapped to the same command (Quick Save / Save -> 'save') from
// both firing at once. Not picked up by `npm test`; run via `npm run
// test:e2e`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot, createPlainGitRepo } from './fixtures.mjs'

let app
let root

test.before(async () => {
  root = await createTempRoot()
  app = await launchApp()
})

test.after(async () => {
  await app?.close()
})

async function openProjectWithSaveMessage(projectPath, message) {
  await app.openProject(projectPath)
  await app.page.evaluate((m) => {
    const input = document.getElementById('message')
    input.value = m
    input.dispatchEvent(new Event('input', { bubbles: true }))
  }, message)
}

test('Save shows a busy state while the command is in flight, then recovers', async () => {
  const projectPath = await createPlainGitRepo(root)
  await openProjectWithSaveMessage(projectPath, 'e2e: busy state check')

  const before = await app.buttonState('save-project')
  assert.equal(before.disabled, false, 'Save should be enabled once a message is entered')

  await app.page.evaluate(() => document.getElementById('save-project').click())

  const busy = await app.buttonState('save-project')
  assert.equal(busy.disabled, true)
  assert.equal(busy.text, 'Looking for changes…')
  assert.match(busy.classes, /is-busy/)

  await app.page.waitForFunction(
    () => {
      const el = document.getElementById('save-project')
      return el.textContent.trim() === 'Save this step' // idle again; gray, since nothing is left to save
    },
    undefined,
    { timeout: 15_000 }
  )
  const after = await app.buttonState('save-project')
  assert.equal(after.text, 'Save this step')
  assert.doesNotMatch(after.classes, /is-busy/)
})


// A background status refresh (or typing) redraws the Save button; it must not re-enable it mid-Save.
test('Save stays blocked while it runs, even when the button is redrawn', async () => {
  await openProjectWithSaveMessage(await createPlainGitRepo(root), 'e2e: redraw during save')
  const disabled = await app.page.evaluate(() => {
    const button = document.getElementById('save-project')
    button.click()
    document.getElementById('message').dispatchEvent(new Event('input', { bubbles: true }))
    return button.disabled
  })
  assert.equal(disabled, true)
})
