import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const app = readFileSync(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const start = app.indexOf("elements.timeMachineDetailOutput.addEventListener('click'")
const handler = app.slice(start, app.indexOf('\n})\n', start))

test('Restore checks the file against the save point first and says when nothing would change', () => {
  assert.notEqual(start, -1)
  const check = handler.indexOf("api.getFileDiff(projectPath, { path: filePath, against: commitHash, maxLines: 1 })")
  assert.ok(check > -1, 'compares the file with the save point')
  assert.ok(check < handler.indexOf('window.confirm'), 'before asking for confirmation')
  assert.match(handler, /kind === 'unchanged'/)
  assert.match(handler, /already (the same|identical)/i)
})

test('the Restore hint says the file comes back as it was right after the save point', () => {
  assert.match(app, /as it was right after this save point/)
  assert.match(app, /as it was just before this save point/)
})

test('each file offers Undo this change (the version before) and Use this version (the version after)', () => {
  assert.match(app, /data-restore-from="before"[^`]*>Undo this change</)
  assert.match(app, /data-restore-from="after"[^`]*>Use this version</)
  assert.match(handler, /details\??\.parentHash|timeMachineDetails\??\.parentHash/)
  assert.match(handler, /dataset\.restoreFrom/)
})

test('a Restore button is greyed out once it has been applied, or when there was nothing to change', () => {
  const identical = handler.slice(handler.indexOf("kind === 'unchanged'"), handler.indexOf('window.confirm'))
  assert.match(identical, /button\.disabled = true/)
  const success = handler.slice(handler.indexOf('if (result?.ok)'), handler.indexOf('} else if (result)'))
  assert.match(success, /button\.disabled = true/)
})
