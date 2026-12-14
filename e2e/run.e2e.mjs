// Real DataLad + git-annex: Run & record from its tool panel records the command as a save; an unsaved project is
// refused with a hint; a missing input and a path leaving the project give friendly errors; the admin switch
// removes the tile and the main process refuses. Run via `npm run test:e2e`.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { launchApp } from './electron-driver.mjs'

let app
let project

const sh = (cmd, args, cwd) => execFileSync(cmd, args, { cwd, encoding: 'utf8' })
const call = (request, runId) =>
  app.page.evaluate((args) => window.worldlineDesktop.runCommand('run', args.request, args.runId), { request, runId })
const openTool = (target) =>
  app.page.evaluate((name) => {
    document.querySelector(`[data-nav-target="${name}"]`).click()
  }, target)
const openRun = async () => {
  await app.page.waitForSelector('#project-nav-tile-run:not([hidden])', { state: 'attached' })
  await openTool('run-record-section')
}
const runDisabled = () => app.page.evaluate(() => document.getElementById('run-submit').disabled)

test.before(async () => {
  const base = await mkdtemp(join(tmpdir(), 'dlad-e2e-run-'))
  project = join(base, 'study')
  sh('datalad', ['create', project])
  await writeFile(join(project, 'data.csv'), 'a,b\n1,2\n')
  // A script file, never inline quotes: the same command works through sh and cmd.exe.
  await writeFile(join(project, 'summarize.js'), "const fs = require('fs'); fs.writeFileSync('summary.txt', fs.readFileSync('data.csv', 'utf8').toUpperCase())\n")
  sh('datalad', ['save', '-m', 'seed'], project)
  sh('datalad', ['create', join(base, 'other')])
  app = await launchApp({ trustedPaths: [project, join(base, 'other')] })
  await app.openProject(project)
})

test.after(async () => {
  await app?.close()
})

test('Run & record from its panel saves the result together with its command, then empties the form', async () => {
  await openRun()
  await app.page.fill('#run-command', 'node summarize.js')
  await app.page.fill('#run-inputs', 'data.csv')
  await app.page.fill('#run-outputs', 'summary.txt')
  assert.equal(await app.page.inputValue('#run-message'), 'Run: node summarize.js')
  await openTool('files-panel') // a look elsewhere keeps what was typed
  await openRun()
  assert.equal(await app.page.inputValue('#run-command'), 'node summarize.js')
  await app.page.click('#run-submit')
  await app.page.waitForFunction(() => document.getElementById('run-command').value === '', null, { timeout: 60_000 })
  assert.match(sh('git', ['log', '--all', '--format=%s'], project), /\[DATALAD RUNCMD\] Run: node summarize\.js/)
  await access(join(project, 'summary.txt'))
  assert.equal(await app.page.inputValue('#run-message'), '')
  await openTool('time-machine-zone')
  await app.page.waitForSelector('.run-chip', { timeout: 30_000 })
})

// Through the form, as a person would: the screen holds its status refresh back while a command runs. Started behind
// its back, the refresh (`git status` writes the index) can take index.lock just as DataLad commits.
test('braces in a command run exactly as typed (awk, JSON, ${VAR} would otherwise be refused as placeholders)', async () => {
  await openRun()
  await app.page.fill('#run-command', `node -e "require('fs').writeFileSync('braces.txt', JSON.stringify({a: 1}))"`)
  await app.page.fill('#run-outputs', 'braces.txt')
  await app.page.click('#run-submit')
  await app.page.waitForFunction(() => document.getElementById('run-command').value === '', null, { timeout: 60_000 })
  assert.equal(await readFile(join(project, 'braces.txt'), 'utf8'), '{"a":1}')
  assert.equal(sh('git', ['status', '--porcelain'], project).trim(), '')
})

test('a project with unsaved changes cannot be run until saved, and the typed command stays', async () => {
  await writeFile(join(project, 'scratch.txt'), 'x\n')
  await app.page.waitForFunction(() => /scratch\.txt/.test(document.getElementById('changed-files-output').textContent), null, { timeout: 30_000 })
  await openRun()
  await app.page.fill('#run-command', 'node summarize.js')
  assert.equal(await runDisabled(), true)
  assert.match(await app.page.textContent('#run-hint'), /Save your changes first/)
  await rm(join(project, 'scratch.txt'))
  await app.page.waitForFunction(() => !document.getElementById('run-submit').disabled, null, { timeout: 30_000 })
  assert.equal(await app.page.inputValue('#run-command'), 'node summarize.js')
})

test('a command typed for one project is gone when another is opened', async () => {
  const other = join(project, '..', 'other')
  await openRun()
  await app.page.fill('#run-command', 'node summarize.js')
  await app.openProject(other)
  await app.page.waitForFunction(() => document.getElementById('run-command').value === '', null, { timeout: 30_000 })
  await app.openProject(project)
  assert.equal(await app.page.inputValue('#run-command'), '')
})

test('a missing input gives a friendly error and a path leaving the project is refused before DataLad', async () => {
  const missing = await call({ projectPath: project, message: 'x', command: 'node summarize.js', inputs: ['nope.txt'] }, 'e2e-run-missing')
  assert.equal(missing.ok, false)
  assert.equal(missing.userError.code, 'RUN_INPUT_MISSING')
  assert.match(missing.userError.message, /nope\.txt/)
  await assert.rejects(
    () => call({ projectPath: project, message: 'x', command: 'node summarize.js', outputs: ['../escape.txt'] }, 'e2e-run-escape'),
    /inside the project/
  )
})

test('the admin switch hides the tile and the main process refuses', async () => {
  const locked = await launchApp({ env: { WORLDLINE_DESKTOP_DISABLE_RUN: '1' }, trustedPaths: [project] })
  try {
    await locked.openProject(project)
    assert.equal(await locked.page.evaluate(() => document.getElementById('project-nav-tile-run').hidden), true)
    await assert.rejects(
      () => locked.page.evaluate((p) => window.worldlineDesktop.runCommand('run', { projectPath: p, message: 'x', command: 'node summarize.js' }, 'e2e-run-locked'), project),
      /disabled by your administrator/
    )
  } finally {
    await locked.close()
  }
})
