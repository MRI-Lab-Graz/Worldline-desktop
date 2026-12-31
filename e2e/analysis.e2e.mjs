// Drives the real app: start an analysis under Branches, it opens in its own folder next to the raw data.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { access, mkdir, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { launchApp } from './electron-driver.mjs'
import { createTempRoot } from './fixtures.mjs'

let app
let project
let folder
let plain
let bids
// The app reads status in the same folders: git's lock can be taken for a moment, so wait and try again.
const git = (cwd, ...args) => {
  for (let tries = 1; ; tries++) {
    try {
      return execFileSync('git', args, { cwd, encoding: 'utf8' }).trim()
    } catch (error) {
      if (tries === 20 || !String(error.stderr).includes('index.lock')) throw error
      Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 100)
    }
  }
}
const until = (fn, arg) => app.page.waitForFunction(fn, arg, { timeout: 60_000 })
const text = (id) => app.page.evaluate((i) => document.getElementById(i).textContent, id)
const rows = () => app.page.evaluate(() => [...document.querySelectorAll('#analysis-list li')].map((li) => ({
  name: li.querySelector('.analysis-name').textContent,
  checked: li.querySelector('input').checked,
  disabled: li.querySelector('input').disabled,
  action: li.querySelector('button')?.textContent ?? null
})))
// git-annex's own branches may or may not be there (the adjusted one, on Windows, where the raw data sits on it).
const offered = async (id) => (await app.page.evaluate((i) => [...document.getElementById(i).options].map((o) => o.value), id)).filter((name) => name !== 'git-annex' && !name.startsWith('adjusted/'))
// What was committed by hand on an adjusted branch (Windows) reaches the branch underneath, the one that is shared, only this way.
const commit = (cwd, message) => {
  git(cwd, 'commit', '-qm', message)
  if (git(cwd, 'branch', '--show-current').startsWith('adjusted/')) git(cwd, 'annex', 'sync', '--no-commit', '--no-pull', '--no-push', '--no-content')
}
const listed = (name) => until((n) => [...document.querySelectorAll('#analysis-list .analysis-name')].some((e) => e.textContent === n), name)

test.before(async () => {
  project = join(await createTempRoot(), 'study ü')
  await mkdir(project)
  git(project, 'init', '-q', '-b', 'main')
  git(project, 'config', 'user.email', 'e2e@example.org')
  git(project, 'config', 'user.name', 'E2E Test')
  git(project, 'config', 'core.autocrlf', 'false')
  await writeFile(join(project, 'data.tsv'), 'raw\n')
  git(project, 'add', '.')
  git(project, 'commit', '-qm', 'raw')
  git(project, 'branch', 'idea')
  folder = join(dirname(project), 'study-ü-first') // spaces become dashes in the folder name
  plain = join(dirname(project), 'plain')
  bids = join(dirname(project), 'bids')
  for (const dir of [plain, bids]) {
    await mkdir(dir)
    git(dir, 'init', '-q', '-b', 'main')
    git(dir, 'config', 'user.email', 'e2e@example.org')
    git(dir, 'config', 'user.name', 'E2E Test')
    await writeFile(join(dir, dir === bids ? 'dataset_description.json' : 'data.tsv'), '{"Name":"x","BIDSVersion":"1.9.0"}\n')
    git(dir, 'add', '.')
    git(dir, 'commit', '-qm', 'start')
  }
  app = await launchApp({ trustedPaths: [project, plain, bids] })
  await app.openProject(project)
})

test.after(async () => {
  await app?.close()
})

test('starting an analysis creates and opens its own folder, where nothing can be switched', async () => {
  await listed('idea')
  await app.page.evaluate(() => {
    document.getElementById('new-analysis-name').value = 'analysis/first'
    document.getElementById('start-analysis').click()
  })
  await until((p) => document.getElementById('current-project-path').textContent === p, folder)
    .catch(async (error) => { throw new Error(`${error.message}\n${await text('analysis-status')}`) })
  assert.equal(git(folder, 'symbolic-ref', '--short', 'HEAD').replace(/^adjusted\/(.+)\(\w+\)$/, '$1'), 'analysis/first')
  await until(() => !document.getElementById('analysis-folder-note').hidden)
  for (const id of ['switch-branch', 'create-branch', 'merge-branch', 'start-analysis', 'tm-branch-from-here']) {
    assert.equal(await app.page.evaluate((i) => document.getElementById(i).disabled, id), true, id)
  }
  assert.match(await text('analysis-folder-note'), /stays on it/)
  const shown = (await rows()).map((r) => [r.name, r.disabled, r.action])
  // Seen once on Windows CI: an empty list. The message says what git told the app.
  const seen = shown.length ? '' : JSON.stringify(await app.page.evaluate((p) => window.worldlineDesktop.analysisInfo(p), folder))
  assert.deepEqual(shown, [['analysis/first', true, null], ['idea', true, null], ['main', true, null]], seen || undefined)
  assert.equal(await app.page.evaluate(() => document.getElementById('get-raw-data').hidden), false)
})

test('Get new raw data brings a new raw save into the analysis', async () => {
  await writeFile(join(project, 'more.tsv'), 'new raw\n')
  git(project, 'add', '.')
  commit(project, 'more raw')
  await app.page.evaluate(() => document.getElementById('get-raw-data').click())
  await until(() => /New raw data/.test(document.getElementById('analysis-status').textContent))
  assert.equal(git(folder, 'show', 'HEAD:more.tsv'), 'new raw')
  // Long after opening: nothing switched these back on.
  for (const id of ['switch-branch', 'create-branch', 'merge-branch', 'start-analysis', 'tm-branch-from-here']) {
    assert.equal(await app.page.evaluate((i) => document.getElementById(i).disabled, id), true, id)
  }
})

test('a file in both can only keep the raw data version, with the usual merge banner', async () => {
  git(folder, 'config', 'user.email', 'e2e@example.org')
  git(folder, 'config', 'user.name', 'E2E Test')
  for (const [cwd, content] of [[folder, 'result'], [project, 'raw']]) {
    await writeFile(join(cwd, 'both.tsv'), `${content}\n`)
    git(cwd, 'add', 'both.tsv')
    commit(cwd, content)
  }
  await app.page.evaluate(() => document.getElementById('get-raw-data').click())
  await until(() => !document.getElementById('merge-banner').hidden)
  assert.match(await text('merge-summary'), /Only the raw data's version can be kept/)
  assert.deepEqual(await app.page.evaluate(() => [...document.querySelectorAll('#merge-conflict-list button')].map((b) => b.textContent)),
    ["Keep the raw data's version"])
  assert.match(await text('command-output'), /Keep the raw data's version, or cancel the merge/)
  await app.page.evaluate(() => document.querySelector('#merge-conflict-list button').click())
  await until(() => !document.getElementById('merge-finish').disabled)
  await app.page.evaluate(() => document.getElementById('merge-finish').click())
  await until(() => /Finish Merge completed/.test(document.getElementById('last-action-state').textContent))
  assert.equal(git(folder, 'show', 'HEAD:both.tsv'), 'raw')
})

test('the raw data folder offers Open for the analysis and leaves it out of Switch and Merge; marks can be switched', async () => {
  await app.openProject(project)
  await until(() => document.getElementById('analysis-folder-note').hidden)
  await listed('analysis/first')
  assert.deepEqual(await rows(), [
    { name: 'analysis/first', checked: true, disabled: false, action: 'Open' },
    { name: 'idea', checked: false, disabled: false, action: 'Switch' },
    { name: 'main', checked: false, disabled: true, action: null }
  ])
  assert.deepEqual(await offered('branch-select'), ['idea', 'main'])
  assert.deepEqual(await offered('merge-branch-select'), ['idea'])
  assert.equal(await app.page.evaluate(() => document.getElementById('get-raw-data').hidden), true)

  // Show the panel: only what is visible can hold the keyboard.
  await app.page.evaluate(() => {
    document.querySelector('[data-nav-target="project-setup-zone"]').click()
    document.getElementById('parallel-work').open = true // the branch list is folded; a hidden box cannot take focus
  })

  await app.page.evaluate(() => document.querySelector('#analysis-list input[data-branch="idea"]').click())
  await until(() => /only sends the branch that is open/.test(document.getElementById('analysis-status').textContent))
  // The list is rebuilt, and the keyboard stays on the switch.
  await until(() => document.activeElement?.matches('#analysis-list input[data-branch="idea"]:checked:enabled'))

  // Turning it off asks first; Cancel leaves it on.
  await app.page.evaluate(() => {
    window.confirm = (question) => { window.asked = question; return false }
    document.querySelector('#analysis-list input[data-branch="idea"]').click()
  })
  assert.match(await app.page.evaluate(() => window.asked), /Stop treating "idea" as an analysis\?/)
  assert.equal(await app.page.evaluate(() => document.querySelector('#analysis-list input[data-branch="idea"]').checked), true)
  await app.page.evaluate(() => {
    window.confirm = () => true
    document.querySelector('#analysis-list input[data-branch="idea"]').click()
  })
  await until(() => !document.querySelector('#analysis-list input[data-branch="idea"]').checked)

  // Open goes to the folder that is already there.
  await app.page.evaluate(() => document.querySelector('#analysis-list button[data-branch="analysis/first"]').click())
  await until((p) => document.getElementById('current-project-path').textContent === p, folder)
})

const view = () => app.page.evaluate(() => ({
  view: document.body.dataset.view ?? null,
  banner: document.getElementById('view-banner').hidden ? null : document.getElementById('view-banner').textContent,
  save: document.getElementById('save-view').hidden ? null : document.getElementById('save-view').textContent,
  buttons: document.getElementById('view-switch').hidden ? null
    : ['view-raw', 'view-analysis-button'].map((id) => document.getElementById(id).getAttribute('aria-current'))
}))
// The two buttons take no second click while they are still opening something.
const idle = () => until(() => !document.getElementById('view-switch').hasAttribute('aria-busy'))
const click = async (selector) => {
  await idle()
  await app.page.evaluate((s) => document.querySelector(s).click(), selector)
}
const at = (path) => until((p) => document.getElementById('current-project-path').textContent === p && !document.body.hasAttribute('data-opening'), path)
const shows = (mode) => until((m) => document.body.dataset.view === m, mode)
// Whatever way a colour is written, what ends up on the screen.
const pixel = (selector, property) => app.page.evaluate(([s, p]) => {
  const context = document.createElement('canvas').getContext('2d')
  context.fillStyle = getComputedStyle(document.querySelector(s))[p]
  context.fillRect(0, 0, 1, 1)
  return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)]
}, [selector, property])
// A colour that fades (CSS transition) is read once it has arrived; the assert on the result stays strict.
const settledPixel = async (selector, property, expected) => {
  await app.page.waitForFunction(([s, p, e]) => {
    const context = document.createElement('canvas').getContext('2d')
    context.fillStyle = getComputedStyle(document.querySelector(s))[p]
    context.fillRect(0, 0, 1, 1)
    return [...context.getImageData(0, 0, 1, 1).data.slice(0, 3)].join() === e.join()
  }, [selector, property, expected], { timeout: 3_000 }).catch(() => {}) // timed out: the assert shows the colour
  return pixel(selector, property)
}
const exists = (path) => access(path).then(() => true, () => false)

test('an analysis folder is blue and says so; a save there stays out of the raw data; Raw data goes back', async () => {
  await at(folder)
  await shows('analysis')
  assert.deepEqual(await view(), {
    view: 'analysis', banner: 'You are working on analysis: analysis/first',
    save: null, buttons: ['false', 'true']
  })
  assert.deepEqual(await pixel('#view-banner', 'backgroundColor'), [47, 111, 143])
  assert.deepEqual(await pixel('#view-banner', 'color'), [255, 255, 255])
  assert.deepEqual(await settledPixel('[data-nav-target="project-home"]', 'borderTopColor', [47, 111, 143]), [47, 111, 143], 'the chosen tab is blue')
  const [r, , b] = await pixel('.project-strip-icon', 'borderTopColor')
  assert.ok(r > b, `the rest of the page changed colour: ${r} ${b}`)
  // The banner stays on every tab.
  await click('[data-nav-target="files-panel"]')
  assert.equal(await app.page.isVisible('#view-banner'), true)
  await click('[data-nav-target="project-home"]')

  await writeFile(join(folder, 'result.tsv'), 'result\n')
  await click('#changed-files-refresh')
  await until(() => /result\.tsv/.test(document.getElementById('changed-files-output').textContent))
  await app.page.fill('#message', 'First result of the analysis')
  await click('#changed-files-select-all')
  await until(() => !document.getElementById('save-project').disabled)
  await click(await app.page.isVisible('#save-local-project') ? '#save-local-project' : '#save-project') // a server is connected: the main button would also send
  await until(() => /Save completed/.test(document.getElementById('last-action-state').textContent))
  assert.equal(git(folder, 'ls-tree', '--name-only', 'HEAD', 'result.tsv'), 'result.tsv') // kept by git-annex where installed

  await click('#view-raw')
  await at(project)
  await shows('raw')
  assert.deepEqual(await view(), {
    view: 'raw', banner: 'You are working on the original', save: null, buttons: ['true', 'false']
  })
  assert.equal(await exists(join(project, 'result.tsv')), false)
  assert.doesNotMatch(git(project, 'log', 'main', '--name-only', '--format='), /result\.tsv/)
  assert.deepEqual(await pixel('#view-banner', 'backgroundColor'), [159, 104, 10])
  await until(() => document.activeElement?.id === 'view-raw')
})

// What the window says the moment a button has been clicked, before anything has been opened.
const clickAndLook = async (selector) => {
  await idle()
  return app.page.evaluate((s) => {
    document.querySelector(s).click()
    return {
      view: document.body.dataset.view,
      banner: document.getElementById('view-banner').textContent,
      saveOff: document.getElementById('save-project').disabled
    }
  }, selector)
}

test('one click in the top bar changes colour at once, there and back', async () => {
  assert.equal(await app.page.evaluate(() => Boolean(document.querySelector('#app-header #view-switch'))), true)
  assert.deepEqual(await clickAndLook('#view-analysis-button'),
    { view: 'analysis', banner: 'Opening the analysis: analysis/first…', saveOff: true })
  await at(folder)
  await until(() => document.getElementById('view-banner').textContent === 'You are working on analysis: analysis/first')
  assert.deepEqual(await clickAndLook('#view-raw'), { view: 'raw', banner: 'Opening the original…', saveOff: true })
  await at(project)
  await until(() => document.getElementById('view-banner').textContent === 'You are working on the original')
})

test('the keyboard works too: one analysis opens directly, and inside it the list opens', async () => {
  await idle()
  await app.page.focus('#view-analysis-button')
  await app.page.keyboard.press('Enter')
  await at(folder)
  await shows('analysis')
  assert.equal(await text('view-analysis-name'), 'analysis/first')
  await idle()
  await app.page.focus('#view-analysis-button')
  await app.page.keyboard.press('Enter')
  assert.deepEqual(await app.page.evaluate(() => [...document.querySelectorAll('#view-analysis-list button')].map((b) => b.textContent)),
    ['analysis/first', 'New analysis…'])
  await app.page.keyboard.press('Escape')
  assert.deepEqual(await app.page.evaluate(() => [document.getElementById('view-analysis').open, document.activeElement.id]),
    [false, 'view-analysis-button'])
})

test('New analysis… from an analysis goes to the raw data folder and its name box', async () => {
  await click('#view-analysis-button')
  await click('#view-analysis-list button[data-new]')
  await at(project)
  await until(() => document.activeElement?.id === 'new-analysis-name' && !document.activeElement.disabled)
  assert.equal(await app.page.isVisible('#new-analysis-name'), true)
  assert.equal(await app.page.inputValue('#new-analysis-name'), 'analysis/')
})

test('switched to an analysis outside the app, the raw data folder says so, and Raw data switches back', async () => {
  git(project, 'checkout', '-q', 'analysis/first')
  await app.page.evaluate(() => window.dispatchEvent(new Event('focus')))
  await shows('unknown')
  const seen = await view()
  assert.match(seen.banner, /^This is the original folder, but it is on an analysis: analysis\/first\./)
  assert.match(seen.save, /cannot tell/)
  assert.deepEqual(seen.buttons, ['false', 'false'])
  await click('[data-nav-target="project-home"]')
  await click('#view-raw')
  await until(() => document.getElementById('view-banner').textContent === 'You are working on the original')
  assert.equal(git(project, 'symbolic-ref', '--short', 'HEAD'), 'main')
})

test('Switch keeps the keyboard in the list, and the open branch cannot be marked', async () => {
  git(project, 'branch', 'side') // never marked: 'idea' was, so the raw data folder no longer switches to it
  await click('[data-nav-target="project-setup-zone"]')
  await click('#refresh-branches')
  await listed('side')
  await click('#analysis-list button[data-branch="side"]')
  await until(() => document.activeElement?.matches('#analysis-list li[data-branch="side"]'))
  assert.equal(git(project, 'symbolic-ref', '--short', 'HEAD'), 'side')
  assert.deepEqual(await app.page.evaluate(() => {
    const row = document.querySelector('#analysis-list li[data-branch="side"]')
    return [row.querySelector('input').disabled, /switch to the original first/.test(row.textContent)]
  }), [true, true])
  await until(() => /branch: side/.test(document.getElementById('view-banner').textContent))
  // On another branch Raw data is not "where you are": clicking it goes there.
  assert.equal((await view()).buttons[0], 'false')
  await click('[data-nav-target="project-home"]')
  await click('#view-raw')
  await until(() => document.getElementById('view-banner').textContent === 'You are working on the original')
  assert.equal(git(project, 'symbolic-ref', '--short', 'HEAD'), 'main')
})

// Something to save, with the Save button ready.
const readyToSave = async (name) => {
  await click('[data-nav-target="project-home"]')
  await writeFile(join(project, name), `${name}\n`)
  await click('#changed-files-refresh')
  await until((n) => document.getElementById('changed-files-output').textContent.includes(n), name)
  await app.page.fill('#message', `Add ${name}`)
  await click('#changed-files-select-all')
  await until(() => !document.getElementById('save-project').disabled)
}
// What the page looks like the moment "Check Project Folder" has been clicked.
const pendingOpen = (path, alsoActive) => app.page.evaluate(([p, active]) => {
  document.getElementById('project-path').value = p
  if (active) document.getElementById('command-project-path').value = p // as the folder picker does
  document.getElementById('detect-project').click()
  return {
    saveDisabled: document.getElementById('save-project').disabled,
    banner: !document.getElementById('view-banner').hidden,
    view: document.body.dataset.view ?? null
  }
}, [path, alsoActive])
const activePath = () => app.page.evaluate(() => document.getElementById('command-project-path').value)

test('while another folder opens, Save is off and nothing is claimed; a failed open puts everything back', async () => {
  await readyToSave('pending.tsv')
  const notAProject = join(dirname(project), 'not-a-project')
  await mkdir(notAProject)
  assert.deepEqual(await pendingOpen(notAProject, true), { saveDisabled: true, banner: false, view: null })
  await until(() => /Could not check this project folder/.test(document.getElementById('last-action-state').textContent))
  await until(() => !document.getElementById('save-project').disabled)
  assert.equal(await activePath(), project)
  assert.equal((await view()).banner, 'You are working on the original')

  await until(() => !document.getElementById('detect-project').disabled)
  assert.deepEqual(await pendingOpen(plain, false), { saveDisabled: true, banner: false, view: null })
  assert.equal(await activePath(), project) // not the new folder before it is open
  await at(plain)
  await until((p) => document.getElementById('command-project-path').value === p, plain)
})

test('Save stops when the branch changed outside the app since the window was drawn', async () => {
  await app.openProject(project)
  await shows('raw')
  await readyToSave('late.tsv')
  await app.page.waitForTimeout(2000) // the watcher's redraw for late.tsv must not see the switch below before the click
  git(project, 'checkout', '-q', '-b', 'behind-the-back') // same files: nothing tells the app
  await click('#save-project')
  await until(() => /Nothing was done/.test(document.getElementById('command-output').textContent))
  await until(() => /branch: behind-the-back/.test(document.getElementById('view-banner').textContent))
  assert.equal(git(project, 'log', '--all', '--format=%s', '--grep=Add late.tsv'), '')
})

test('a project without analyses keeps its look and is told about them; BIDS shows the two buttons', async () => {
  await app.openProject(plain)
  await until(() => !document.getElementById('view-switch').hidden)
  assert.deepEqual(await view(), { view: null, banner: null, save: null, buttons: ['true', 'false'] })
  await until(() => !document.getElementById('project-nav-tile-run').hidden) // scripts are fine in a flat project
  await click('#view-analysis-button')
  assert.match(await text('view-analysis-list'), /keep results apart from your data/)
  await click('#view-analysis-list button[data-new]')
  await until(() => document.activeElement?.id === 'new-analysis-name')
  await click('[data-nav-target="project-home"]')
  assert.equal(await app.page.inputValue('#new-analysis-name'), 'analysis/')
  // Today's browns, unchanged.
  const [r, g, b] = await pixel('.project-strip-icon', 'borderTopColor')
  assert.ok(Math.abs(r - 186) < 3 && Math.abs(g - 172) < 3 && Math.abs(b - 148) < 3, `${r} ${g} ${b}`)
  await app.openProject(bids)
  await until(() => document.getElementById('new-analysis-name').value === 'derivatives')
  // Opening a folder is not something that went wrong or has to be waited for.
  assert.doesNotMatch(await text('last-action-state'), /Wait:/)
  await shows('raw')
  assert.deepEqual((await view()).buttons, ['true', 'false'])
  assert.deepEqual([await text('view-raw-label'), await text('view-analysis-label')], ['Raw data', 'Derivatives'])
  await until(() => document.getElementById('project-nav-tile-run').hidden) // none on BIDS raw data
  assert.equal(await text('view-analysis-name'), '')
  await click('#view-analysis-list button[data-new]')
  await until(() => document.activeElement?.id === 'new-analysis-name')
})

test('the analysis menu of the top switch lies on top of the page, so New analysis… can be clicked', async () => {
  await app.openProject(plain)
  await app.page.waitForFunction(() => !document.getElementById('view-switch').hidden)
  await new Promise((resolve) => setTimeout(resolve, 1500)) // the project and its cards are drawn
  await app.page.evaluate(() => window.scrollTo(0, 0))
  await app.page.click('#view-analysis-button') // a real click, as a person does
  await app.page.waitForSelector('#view-analysis-list button[data-new]', { state: 'visible' })
  assert.equal(await app.page.evaluate(() => document.getElementById('view-analysis').open), true, 'the menu is open')
  const covered = await app.page.evaluate(() => {
    const button = document.querySelector('#view-analysis-list button[data-new]')
    const box = button.getBoundingClientRect()
    const top = document.elementFromPoint(box.x + box.width / 2, box.y + box.height / 2)
    return top === button || button.contains(top) ? null : `${top?.tagName}#${top?.id}.${top?.className}`
  })
  assert.equal(covered, null)
})
