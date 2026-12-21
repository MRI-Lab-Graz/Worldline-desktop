// A step the person waits for blurs the window only when it takes longer than half a second. A fake `datalad` makes
// Send quick or slow. POSIX only: the fake is a shell script.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { chmod, mkdir, readFile, rm, writeFile } from 'node:fs/promises'
import { join } from 'node:path'
import { setTimeout as sleep } from 'node:timers/promises'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot, createGitRepoWithRemote } from './fixtures.mjs'

const skip = process.platform === 'win32' && 'fake datalad is a shell script'

let app
let logFile
let slowFile

test.before(async () => {
  if (skip) return
  const root = await createTempRoot()
  const binDir = join(root, 'bin')
  logFile = join(root, 'fake-datalad.log')
  slowFile = join(root, 'slow')
  await mkdir(binDir)
  await writeFile(logFile, '')
  await writeFile(
    join(binDir, 'datalad'),
    '#!/bin/sh\ncase "$*" in\n  *push*) [ -e "$FAKE_SLOW" ] && sleep 3 ;;\nesac\necho "$*" >> "$FAKE_DATALAD_LOG"\nexit 0\n'
  )
  await chmod(join(binDir, 'datalad'), 0o755)
  process.env.PATH = `${binDir}:${process.env.PATH}`
  process.env.FAKE_DATALAD_LOG = logFile
  process.env.FAKE_SLOW = slowFile
  const project = await createGitRepoWithRemote(root)
  execFileSync('git', ['-C', project, 'branch', 'other'])
  const remote = execFileSync('git', ['-C', project, 'remote', 'get-url', 'origin']).toString().trim()
  app = await launchApp({ trustedPaths: [project, remote] })
  await app.openProject(project)
})

test.after(async () => {
  await app?.close()
})

const pushes = async () => (await readFile(logFile, 'utf8')).split('\n').filter((line) => line.includes('push')).length

// Clicks a button and returns how long it stayed busy and what the window showed meanwhile. until: for a step that is
// busy more than once, what must have happened before 'not busy' means it is over.
async function press(id, until = async () => {}) {
  await app.page.waitForFunction((id) => !document.getElementById(id).disabled && document.getElementById('global-busy-overlay').hidden, id, { timeout: 30_000 })
  await app.page.evaluate((id) => {
    const overlay = document.getElementById('global-busy-overlay')
    const button = document.getElementById(id)
    window.e2eBlur = []
    window.e2eDone = false
    window.e2eObservers?.forEach((observer) => observer.disconnect())
    const blur = new MutationObserver(() => {
      if (overlay.hidden) return
      window.e2eBlur.push({
        text: document.getElementById('global-busy-text').textContent,
        stop: !document.getElementById('global-busy-stop').hidden,
        inert: document.querySelector('.app-shell').inert
      })
    })
    blur.observe(overlay, { attributes: true, childList: true, subtree: true, characterData: true })
    let busy = false
    const state = new MutationObserver(() => {
      if (button.classList.contains('is-busy')) busy = true
      else if (busy) window.e2eDone = true
    })
    state.observe(button, { attributes: true })
    window.e2eObservers = [blur, state]
    window.e2eStart = performance.now()
    button.click()
  }, id)
  await until()
  await app.page.waitForFunction((id) => window.e2eDone && !document.getElementById(id).classList.contains('is-busy'), id, { timeout: 30_000 })
  const took = await app.page.evaluate(() => performance.now() - window.e2eStart)
  await sleep(700) // a timer that was not cancelled would show now
  return app.page.evaluate((took) => ({
    took,
    shown: window.e2eBlur,
    hidden: document.getElementById('global-busy-overlay').hidden,
    inert: document.querySelector('.app-shell').inert
  }), took)
}

test('a slow Send blurs, offers Stop, and ends', { skip }, async () => {
  await writeFile(slowFile, '')
  const pushed = async () => {
    for (let waited = 0; waited < 20_000 && !(await readFile(logFile, 'utf8')).includes('push'); waited += 100) await sleep(100)
    assert.ok((await readFile(logFile, 'utf8')).includes('push'), 'the send ran')
  }
  const seen = await press('publish-project', pushed)
  await rm(slowFile)
  assert.ok(seen.shown.some((look) => look.text === 'Sending…' && look.stop && look.inert), JSON.stringify(seen.shown))
  assert.equal(seen.hidden, true)
  assert.equal(seen.inert, false)
})

test('a quick step never blurs', { skip }, async (t) => {
  await app.page.waitForFunction(() => [...document.getElementById('branch-select').options].some((option) => option.value === 'other'), undefined, { timeout: 30_000 })
  await app.page.evaluate(() => { document.getElementById('branch-select').value = 'other'; document.getElementById('branch-select').dispatchEvent(new Event('change', { bubbles: true })) })
  const seen = await press('switch-branch')
  t.diagnostic(`switching took ${Math.round(seen.took)} ms`)
  // A slow machine may rightly blur: the promise is only about steps under half a second.
  if (seen.took < 450) assert.deepEqual(seen.shown, [])
  assert.equal(seen.hidden, true)
  assert.equal(seen.inert, false)
})
