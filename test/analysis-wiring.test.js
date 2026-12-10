// The analysis handlers: what main.js checks itself (read as text, it imports Electron), what the actions behind
// them check (run here with stand-ins), and how the page is wired.
import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createAnalysisActions } from '../src/gui/analysis-actions.js'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const main = read('../src/gui/main.js')
const preload = read('../src/gui/preload.js')
const html = read('../src/gui/renderer/index.html')
const app = read('../src/gui/renderer/app.js')

// `config` = the answer to "is this an analysis folder?": exit 0 yes, 1 no, anything else: cannot tell.
function setup({ config = 1, state = 'new', confirmed = true, result = { ok: true, path: '/p-a', created: true }, trusted = () => true, raw = { ok: true, path: '/p' } } = {}) {
  const log = []
  const gate = {
    require: async (path) => { log.push(`require ${path}`); if (!trusted(path)) throw new Error('Folder not opened: it was not trusted.') },
    createdByApp: (path) => log.push(`createdByApp ${path}`)
  }
  const lib = {
    analysisInfo: async () => ({ kind: 'raw', branches: [] }),
    startAnalysis: async (_runner, path, { name }) => { log.push(`start ${path} ${name}`); return { ok: true, branch: name } },
    setAnalysisMark: async (_runner, path, { branch, on }) => { log.push(`mark ${path} ${branch} ${on}`); return { ok: true } },
    planAnalysisFolder: async () => ({ path: '/p-a‮', state }),
    findRawFolder: async (_runner, path, trust) => { log.push(`find ${path}`); if (raw.ok) await trust(raw.path); return raw },
    createAnalysisFolder: async (_adapter, path, branch, runOptions) => { log.push(`create ${path} ${branch} ${runOptions.signal}`); return result },
    getNewRawData: async (_adapter, path, runOptions) => { log.push(`getRaw ${path} ${runOptions.signal}`); return { ok: true, warnings: [] } }
  }
  const asked = []
  const actions = createAnalysisActions({
    adapter: { runner: { run: async () => ({ exitCode: config, failed: config !== 0 }) } },
    trustGate: () => gate,
    confirm: async (_event, question) => { asked.push(question); log.push('ask'); return confirmed },
    run: async (_event, runId, fn) => { log.push(`run ${runId}`); return fn({ signal: 'stop' }) },
    lib
  })
  return { actions, log, asked }
}

const BAD_NAMES = [undefined, null, 7, {}, ['analysis/a'], '', '-x', 'a b', 'a..b', 'git-annex', 'adjusted/main(unlocked)', `a/${'x'.repeat(300)}`]

test('every action refuses a branch name or switch value it was not given properly, before anything happens', async () => {
  const { actions, log } = setup()
  for (const name of BAD_NAMES) {
    await assert.rejects(actions.start('/p', name), /usable/, `start ${String(name)}`)
    await assert.rejects(actions.mark('/p', name, true), /usable/, `mark ${String(name)}`)
    await assert.rejects(actions.open({}, '/p', name, 'r'), /usable/, `open ${String(name)}`)
  }
  for (const on of [undefined, null, 'false', 0, 1]) await assert.rejects(actions.mark('/p', 'analysis/a', on), /on or off/)
  for (const runId of [7, {}, null]) {
    await assert.rejects(actions.open({}, '/p', 'analysis/a', runId), /run/)
    await assert.rejects(actions.getRaw({}, '/p', runId), /run/)
  }
  assert.deepEqual(log, [])
})

test('an analysis folder, or one that cannot be told apart, starts, marks and opens nothing', async () => {
  for (const config of [0, 128]) {
    const { actions, log } = setup({ config })
    for (const answer of [await actions.start('/p', 'analysis/a'), await actions.mark('/p', 'analysis/a', true), await actions.open({}, '/p', 'analysis/a', 'r')]) {
      assert.equal(answer.ok, false)
      assert.match(answer.reason, /raw data folder/)
    }
    assert.deepEqual(log, [])
    assert.equal((await actions.info('/p')).inAnalysisFolder, true)
  }
})

test('info, start and mark pass checked values on', async () => {
  const { actions, log } = setup()
  assert.deepEqual(await actions.info('/p'), { kind: 'raw', branches: [], inAnalysisFolder: false })
  await actions.start('/p', 'analysis/a')
  await actions.mark('/p', 'idea', false)
  assert.deepEqual(log, ['start /p analysis/a', 'mark /p idea false'])
})

test('a new folder is asked about with its path, then the project is checked for trust before anything is copied', async () => {
  const { actions, log, asked } = setup()
  assert.equal((await actions.open({}, '/p', 'analysis/a', 'r1')).path, '/p-a')
  assert.deepEqual(log, ['ask', 'run r1', 'require /p', 'create /p analysis/a stop', 'createdByApp /p-a'])
  assert.match(asked[0].message, /^Create .*p-a\?$/)
  assert.doesNotMatch(asked[0].message, /‮/)
})

test('declining creates nothing', async () => {
  const { actions, log } = setup({ confirmed: false })
  assert.deepEqual(await actions.open({}, '/p', 'analysis/a', 'r'), { ok: false, cancelled: true })
  assert.deepEqual(log, ['ask'])
})

test('a folder that was already there is checked like any folder, never taken as the app\'s own', async () => {
  const { actions, log } = setup({ state: 'ready', result: { ok: true, path: '/p-a', created: false } })
  await actions.open({}, '/p', 'analysis/a', 'r')
  assert.deepEqual(log, ['run r', 'require /p', 'create /p analysis/a stop', 'require /p-a'])
  const refused = setup({ state: 'ready', result: { ok: true, path: '/p-a', created: false }, trusted: (path) => path === '/p' })
  await assert.rejects(refused.actions.open({}, '/p', 'analysis/a', 'r'), /not trusted/)
  assert.ok(!refused.log.some((line) => line.startsWith('createdByApp')))
})

test('an untrusted project copies nothing, and a failed copy trusts nothing', async () => {
  const untrusted = setup({ trusted: () => false })
  await assert.rejects(untrusted.actions.open({}, '/p', 'analysis/a', 'r'), /not trusted/)
  assert.ok(!untrusted.log.some((line) => line.startsWith('create')))
  const failed = setup({ result: { ok: false, path: '/p-a', reason: 'no' } })
  assert.deepEqual(await failed.actions.open({}, '/p', 'analysis/a', 'r'), { ok: false, path: '/p-a', reason: 'no' })
  assert.deepEqual(failed.log, ['ask', 'run r', 'require /p', 'create /p analysis/a stop'])
})

test('Get new raw data checks trust inside the run, before it fetches', async () => {
  const { actions, log } = setup({ config: 0 })
  assert.deepEqual(await actions.getRaw({}, '/p-a', 'r2'), { ok: true, warnings: [] })
  assert.deepEqual(log, ['run r2', 'require /p-a', 'getRaw /p-a stop'])
  const untrusted = setup({ config: 0, trusted: () => false })
  await assert.rejects(untrusted.actions.getRaw({}, '/p-a', 'r'), /not trusted/)
  assert.ok(!untrusted.log.some((line) => line.startsWith('getRaw')))
})

test('Raw data: this folder is checked for trust, then the raw folder it was made from, never one the page names', async () => {
  const { actions, log } = setup({ config: 0 })
  assert.deepEqual(await actions.openRaw({}, '/p-a', '/evil'), { ok: true, path: '/p' })
  assert.deepEqual(log, ['require /p-a', 'find /p-a', 'require /p'])
  assert.equal(actions.openRaw.length, 2)
  const untrusted = setup({ config: 0, trusted: (path) => path !== '/p' })
  await assert.rejects(untrusted.actions.openRaw({}, '/p-a'), /not trusted/)
  const lost = setup({ config: 0, raw: { ok: false, reason: 'gone' } })
  assert.deepEqual(await lost.actions.openRaw({}, '/p-a'), { ok: false, reason: 'gone' })
  assert.deepEqual(lost.log, ['require /p-a', 'find /p-a'])
  assert.ok(!log.some((line) => line.startsWith('createdByApp')))
})

test('turning a mark on says when the folder for it is already there', async () => {
  assert.deepEqual(await setup({ state: 'ready' }).actions.mark('/p', 'idea', true), { ok: true, folderExists: true })
  assert.deepEqual(await setup({ state: 'ready' }).actions.mark('/p', 'idea', false), { ok: true })
  assert.deepEqual(await setup().actions.mark('/p', 'idea', true), { ok: true })
  assert.match(app, /markedText\(on, result\.folderExists\)/)
})

test('the top bar has the two buttons, the banner sits above every panel, and the Save area names the view', () => {
  const body = html.slice(html.indexOf('<body>'))
  assert.ok(body.indexOf('id="view-banner"') < body.indexOf('class="app-shell"'), 'banner must be outside every panel')
  assert.match(html, /<p id="view-banner"[^>]*role="status"[^>]*hidden/)
  // Next to the version, so it is there on every screen of the project.
  const strip = html.slice(html.indexOf('data-app-version'), html.indexOf('class="hero-meta-stack"'))
  assert.match(strip, /id="view-switch"[^>]*role="group"[^>]*hidden/)
  assert.match(strip, /id="view-raw"[^>]*title="What was measured"[\s\S]*?🧪[\s\S]*?Raw data/)
  assert.match(strip, /<details id="view-analysis"[\s\S]*?<summary id="view-analysis-button"[\s\S]*?📊[\s\S]*?Analysis[\s\S]*?<\/summary>[\s\S]*?id="view-analysis-list"/)
  assert.ok(html.indexOf('id="save-view"') < html.indexOf('id="save-project"'))
  assert.match(html, /<h4 id="analysis-list-heading"[^>]*>Branches<\/h4>\s*<ul id="analysis-list"[^>]*aria-labelledby="analysis-list-heading"/)
})

test('the view is drawn from describeView, as text, and cleared when another project is opened', () => {
  const render = app.slice(app.indexOf('function drawView'))
  const body = render.slice(0, render.indexOf('\n}\n'))
  assert.match(body, /describeView\(/)
  assert.match(body, /document\.body\.dataset\.view = view\.mode/)
  assert.match(body, /delete document\.body\.dataset\.view/)
  assert.doesNotMatch(body, /innerHTML/)
  const header = app.slice(app.indexOf('function setCurrentProjectHeader'))
  assert.match(header.slice(0, header.indexOf('\n}\n')), /projectPath !== state\.headerProjectPath[\s\S]*?nextRequestToken\('branches'\)[\s\S]*?renderView\(null\)/)
  const refresh = app.slice(app.indexOf('async function loadBranchList'))
  assert.match(refresh.slice(0, refresh.indexOf('\n}\n')), /renderView\([^\n]*failed: true/)
  // A branch switched outside the app must not leave the old claim standing.
  assert.match(app, /window\.addEventListener\('focus', \(\) => void recheckView\(\)\)/)
  assert.match(app.slice(app.indexOf('api.onFilesChanged')).slice(0, 600), /recheckView\(\)/)
})

test('the view is still drawn when the list of nested datasets fails', () => {
  assert.match(app, /if \(!datasetsRefreshed\) \{\s*await refreshBranchList\(/)
})

const functionBody = (start) => {
  const from = app.indexOf(start)
  assert.ok(from !== -1, `${start} is missing`)
  return app.slice(from, app.indexOf('\n}', from))
}

test('while another project is opening, nothing is committed, sent or merged', () => {
  assert.match(functionBody('function readProjectPath'), /if \(state\.switching\) \{[\s\S]*?return null/)
  assert.match(functionBody('async function runWorkflowCommand'), /if \(state\.switching \|\|[\s\S]*?return null/)
  assert.match(functionBody('function updateSaveButtonState'), /gating\.disabled \|\| state\.switching/)
  assert.match(functionBody('function drawView'), /describeView\(state\.switching \? null : state\.viewInfo, /)
  // The folder that is acted on changes only once the new one is open.
  assert.doesNotMatch(functionBody('async function openRecentProject'), /commandProjectPath/)
  assert.match(functionBody('async function detectProjectType'), /catch[\s\S]*commandProjectPath\.value = state\.rootProjectPath \?\? ''/)
  for (const flow of ['async function runCreateFromRemote']) {
    assert.doesNotMatch(functionBody(flow), /commandProjectPath|setCurrentProjectHeader/)
  }
  assert.doesNotMatch(app, /commandProjectPath\.value = targetPath/)
})

test('the window shows that a folder is opening, and a switch that was not taken is put back', () => {
  assert.match(functionBody('function setSwitching'), /document\.body\.toggleAttribute\('data-opening', switching\)/)
  assert.match(read('../src/gui/renderer/styles.css'), /body\[data-opening\] \{[^}]*cursor: progress/)
  assert.match(functionBody("elements.analysisList.addEventListener('change'"), /if \(!projectPath\) \{\s*box\.checked = !box\.checked/)
})

test('a deleted project leaves no colour or claim behind', () => {
  assert.match(app, /state\.rootProjectPath = null\s*elements\.commandProjectPath\.value = ''\s*renderView\(null\)/)
})

test('Save, Run & record and Send look again right before they act', () => {
  assert.match(functionBody('async function viewStillHolds'), /api\.analysisInfo\([\s\S]*Nothing was done[\s\S]*return false/)
  for (const [start, command] of [
    ["elements.saveProjectButton.addEventListener('click'", "runWorkflowCommand('save'"],
    ["elements.runForm.addEventListener('submit'", "runWorkflowCommand('run'"],
    ["elements.publishProjectButton.addEventListener('click'", 'api.prepareSubjectRemotes']
  ]) {
    const body = functionBody(start)
    const guard = body.indexOf('await viewStillHolds(projectPath')
    assert.ok(guard !== -1 && guard < body.indexOf(command), `${start} does not look again first`)
  }
  // Save: after the scan (its own errors are said first), before anything is committed.
  const save = functionBody("elements.saveProjectButton.addEventListener('click'")
  const guard = save.indexOf('await viewStillHolds(projectPath')
  assert.ok(save.indexOf('await refreshWorkingTreeStatus(') < guard && guard < save.indexOf("'nestSubdatasets'"))
  assert.match(app, /state\.watchRefreshPending = false\s*void recheckView\(\)/)
})

test('the look right before acting compares with what the window showed at the click, not at the end of a scan', () => {
  assert.match(app, /async function viewStillHolds\(projectPath, drawn = state\.viewInfo\)/)
  assert.match(functionBody('async function viewStillHolds'), /claim\(info \?\? \{ failed: true \}\) === claim\(drawn\)/)
  const save = functionBody("elements.saveProjectButton.addEventListener('click'")
  const taken = save.indexOf('const drawn = state.viewInfo')
  assert.ok(taken !== -1 && taken < save.indexOf('await '), 'Save takes it before it waits for anything')
  assert.match(save, /await viewStillHolds\(projectPath, drawn\)/)
})

test('Raw data is shown as current only when clicking it changes nothing', () => {
  assert.match(app, /viewRaw\.setAttribute\('aria-current', String\(Boolean\(view\.offer\) \|\| \(view\.mode === 'raw' && !view\.rawGoes\)\)\)/)
})

test('the pull-down closes with Escape and when the keyboard leaves it', () => {
  assert.match(app, /viewAnalysis\.addEventListener\('keydown'[\s\S]{0,200}'Escape'[\s\S]{0,200}viewAnalysisButton\.focus\(\)/)
  assert.match(app, /viewAnalysis\.addEventListener\('focusout'/)
})

test('while one change of view runs, the buttons show it: a second click is not silently lost', () => {
  const fn = app.slice(app.indexOf('async function changeView'))
  const body = fn.slice(0, fn.indexOf('\n}\n'))
  assert.match(body, /setAttribute\('aria-busy', 'true'\)[\s\S]*finally[\s\S]*removeAttribute\('aria-busy'\)/)
  assert.match(read('../src/gui/renderer/styles.css'), /\.view-switch\[aria-busy='true'\] \{[^}]*cursor: progress/)
})

test('keyboard focus is kept after Switch, and names are shown clean', () => {
  const fn = app.slice(app.indexOf('async function switchToBranch'))
  const body = fn.slice(0, fn.indexOf('\n}\n'))
  assert.match(body, /Switched to \$\{displayName\(branchName\)\}/)
  assert.match(body, /\.focus\(\)/)
})

test('every analysis channel is for an authorized folder only', () => {
  for (const name of ['info', 'start', 'mark', 'open', 'openRaw', 'getRaw']) {
    const at = main.indexOf(`handle('analysis:${name}'`)
    assert.ok(at !== -1, `analysis:${name} is missing`)
    const body = main.slice(at, main.indexOf('\n})\n', at))
    assert.match(body, new RegExp(`requireAuthorizedRoot\\(projectPath\\)\\s*return analysisActions\\.${name}\\(`))
  }
  assert.match(main, /createAnalysisActions\(\{ adapter, trustGate, confirm: confirmNative, run: runWithHandle \}\)/)
})

test('the page gets one named function per channel', () => {
  for (const [name, channel] of [['analysisInfo', 'info'], ['startAnalysis', 'start'], ['markAnalysis', 'mark'], ['openAnalysis', 'open'], ['openRawData', 'openRaw'], ['getNewRawData', 'getRaw']]) {
    assert.match(preload, new RegExp(`${name}: \\([^)]*\\) => ipcRenderer\\.invoke\\('analysis:${channel}'`))
    assert.match(app, new RegExp(`api\\.${name}\\(`), `app.js never calls ${name}`)
  }
})

test('the panel has the New analysis box, the list and Get new raw data', () => {
  assert.match(html, /<input id="new-analysis-name"[^>]*value="analysis\/"/)
  assert.match(html, />\s*Start analysis\s*</)
  assert.match(html, /It starts from the current raw data, is marked automatically, and opens in its own folder\./)
  for (const id of ['new-analysis-name', 'start-analysis', 'analysis-list', 'analysis-status', 'analysis-folder-note', 'get-raw-data']) {
    assert.match(html, new RegExp(`id="${id}"`))
    assert.match(app, new RegExp(`getElementById\\('${id}'\\)`))
  }
})

test('the list is built from text, and turning a mark off asks first', () => {
  const list = app.slice(app.indexOf('function renderAnalysisList'))
  const body = list.slice(0, list.indexOf('\n}\n'))
  assert.doesNotMatch(body, /innerHTML/)
  assert.match(body, /type = 'checkbox'/)
  const change = app.slice(app.indexOf("elements.analysisList.addEventListener('change'"))
  assert.match(change.slice(0, 900), /window\.confirm\(markConfirmText\([\s\S]*?api\.markAnalysis\(/)
})

test('Open and Get new raw data are tracked runs, so Stop reaches them', () => {
  for (const call of ['openAnalysis', 'getNewRawData']) {
    assert.match(app, new RegExp(`trackedRun\\([^\\n]*api\\.${call}\\(`))
  }
})

test('a branch list that cannot be read leaves no old analyses or locks behind', () => {
  const refresh = app.slice(app.indexOf('async function loadBranchList'))
  const failed = refresh.slice(refresh.indexOf('} catch (error)'), refresh.indexOf("setBranchStatus('Could not load branches.'"))
  assert.match(failed, /state\.analysis = null\s*renderAnalysisList\(\)/)
})

test('starting, marking and getting raw data ask for name and email first, like Save does', () => {
  const guard = app.slice(app.indexOf('async function identityMissingForAnalysis'))
  assert.match(guard.slice(0, 400), /shouldBlockForIdentity\('save'[\s\S]*?refreshGitIdentity\(\)[\s\S]*?openIdentityDialog\(\)/)
  assert.equal((app.match(/await identityMissingForAnalysis\(\)/g) ?? []).length, 3)
})

test('what kind of project it is decides how the two buttons look, and is drawn again once known', () => {
  assert.match(functionBody('function drawView'), /describeView\([\s\S]*dataset: isDatasetProject\(\)/)
  assert.match(functionBody('function drawView'), /elements\.viewSwitch\.hidden = !\(view\.show \|\| view\.offer\)/)
  assert.match(functionBody('async function refreshPrismInspect'), /drawView\(\)/)
})

test('a click changes colour and words at once, and nothing is saved or sent while the folder opens', () => {
  assert.match(functionBody('function drawView'), /state\.pendingView \?/)
  assert.match(functionBody('async function showingOpening'), /state\.pendingView = [\s\S]*drawView\(\)[\s\S]*finally/)
  assert.match(functionBody('async function openAnalysisBranch'), /showingOpening\('analysis'/)
  assert.match(functionBody('async function viewStillHolds'), /if \(state\.pendingView\) \{[\s\S]*?return false/)
  assert.match(functionBody('async function runWorkflowCommand'), /state\.pendingView && commandName !== 'switchBranch'/)
  assert.match(functionBody('function updateSaveButtonState'), /Boolean\(state\.pendingView\)/)
})

test('a new analysis is started from the switch at the top only: the project card holds no offer', () => {
  const html = readFileSync(new URL('../src/gui/renderer/index.html', import.meta.url), 'utf8')
  assert.doesNotMatch(html, /view-offer/)
  // Without an analysis the menu says what one is, above New analysis…
  assert.match(functionBody('function drawView'), /keep results apart from your data/)
})
