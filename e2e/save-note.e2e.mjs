// Real DataLad: Ctrl/Cmd+S saves, the optional notes arrive in the save as written (also on Windows, where the
// message travels on the command line), and the start screen lists recent projects. Run via `npm run test:e2e`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'

let app
const dirs = []
const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8' })

test.before(async () => {
  const base = await mkdtemp(join(tmpdir(), 'dlad-e2e-note-'))
  for (const name of ['first', 'second']) {
    const dir = join(base, name)
    sh('datalad', ['create', dir])
    dirs.push(dir)
  }
  app = await launchApp({ trustedPaths: dirs })
  for (const dir of dirs) await app.openProject(dir)
})

test.after(async () => {
  await app?.close()
})

test('Ctrl/Cmd+S saves the one line and the notes under it', async () => {
  await writeFile(join(dirs[1], 'notes.txt'), 'x\n')
  await app.page.waitForFunction(() => document.getElementById('changed-files-output').textContent.includes('notes.txt'), null, { timeout: 30_000 })
  await app.page.fill('#message', 'Add pilot notes')
  await app.page.fill('#message-details', 'Why: Müller\'s run was repeated.\n# "second" line & 100% kept')
  await app.page.keyboard.press(process.platform === 'darwin' ? 'Meta+s' : 'Control+s')
  await app.page.waitForFunction(() => /Save (completed|failed)/.test(document.getElementById('last-action-state').textContent), null, { timeout: 60_000 })
  assert.equal(
    // Found by its title, not as HEAD: on Windows git-annex keeps a commit of its own on top (adjusted branch).
    sh('git', ['log', '--all', '-1', '--grep=^Add pilot notes$', '--format=%B'], dirs[1]).replace(/\r\n/g, '\n').trim(),
    'Add pilot notes\n\nWhy: Müller\'s run was repeated.\n# "second" line & 100% kept'
  )
  assert.equal(await app.page.inputValue('#message-details'), '')
})

test('Switch Project shows the recent projects without opening a panel first', async () => {
  await app.page.click('#switch-project')
  await app.page.waitForSelector('#recent-projects-output [data-recent-project-path]', { state: 'visible', timeout: 10_000 })
  assert.equal(await app.page.isVisible('#open-project-panel'), false)
})
