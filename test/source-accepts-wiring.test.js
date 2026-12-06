import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

const read = (path) => readFileSync(new URL(path, import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const main = read('../src/gui/main.js')
const preload = read('../src/gui/preload.js')
const block = (start) => {
  const at = main.indexOf(start)
  assert.ok(at !== -1, `missing ${start}`)
  return main.slice(at, main.indexOf('\n})\n', at))
}

test('setSourceAccepts checks the project first, then validates the answer in main', () => {
  const body = block("handle('adapter:setSourceAccepts'")
  const guard = body.indexOf('requireAuthorizedRoot(payload.projectPath)')
  const check = body.search(/value !== 'yes' && payload\.value !== 'no'|\['yes', 'no'\]\.includes\(payload\.value\)/)
  assert.ok(guard !== -1 && check > guard && check < body.indexOf('adapter.setSourceAccepts('))
})

test('clearSourceAccepts checks the project first and takes no free-text value', () => {
  const body = block("handle('adapter:clearSourceAccepts'")
  assert.ok(body.indexOf('requireAuthorizedRoot(projectPath)') !== -1)
  assert.ok(body.indexOf('requireAuthorizedRoot(') < body.indexOf('adapter.clearSourceAccepts('))
})

test('the page can only ask for yes, no or clearing, through the preload', () => {
  assert.match(preload, /setSourceAccepts: \(projectPath, value\) => ipcRenderer\.invoke\('adapter:setSourceAccepts', \{ projectPath, value \}\)/)
  assert.match(preload, /clearSourceAccepts: \(projectPath\) => ipcRenderer\.invoke\('adapter:clearSourceAccepts', projectPath\)/)
})

const app = read('../src/gui/renderer/app.js')
const handlerOf = (start) => {
  const at = app.indexOf(start)
  assert.ok(at !== -1, `missing ${start}`)
  return app.slice(at, app.indexOf('\n})\n', at))
}

test('the question row is a labelled group of real buttons, with every text escaped', () => {
  const body = app.slice(app.indexOf('function renderAttentionRows'), app.indexOf('function renderProjectHealth'))
  assert.match(body, /role="group" aria-label="\$\{escapeHtml\(row\.groupLabel\)\}"/)
  assert.match(body, /button\(`data-source-answer="\$\{escapeHtml\(answer\.answer\)\}"`, answer\.text\)/)
  assert.match(body, /type="button" \$\{attrs\}>\$\{escapeHtml\(text\)\}<\/button>/)
  assert.match(body, /data-source-undo/)
  assert.match(body, /data-add-remote/)
})

test('Yes and No are stored through the API; Not sure is remembered in memory only', () => {
  const body = handlerOf("elements.attentionRows.addEventListener('click'")
  assert.match(body, /api\.setSourceAccepts\(projectPath, answer\)/)
  assert.match(body, /answer === 'unsure'[\s\S]{0,200}state\.sourceNotSure\.add\(projectPath\)/)
  assert.match(body, /answer === 'yes' \|\| answer === 'no'/)
  assert.match(body, /api\.clearSourceAccepts\(projectPath\)/)
  assert.match(body, /openRemoteSettings\(\{ openForm: true \}\)/)
  assert.match(app, /sourceNotSure: new Set\(\)/)
})

test('the status line and rows are built from the health with the session answer applied', () => {
  const body = app.slice(app.indexOf('function renderProjectHealth'), app.indexOf('function chipHtml'))
  assert.match(body, /withSessionAnswer\(state\.projectHealthSnapshot, state\.sourceNotSure\)/)
})

test('Publish learns "does not accept changes" only from a refused push, then says so plainly', () => {
  const body = handlerOf('elements.publishProjectButton.addEventListener')
  const push = body.indexOf("runWorkflowCommand('push'")
  const learn = body.search(/isSourceRefusal\('push', result\)[\s\S]{0,200}api\.setSourceAccepts\(projectPath, 'no'\)/)
  assert.ok(push !== -1 && learn > push)
  assert.match(body, /setLastActionState\(REFUSED_PUBLISH_MESSAGE, 'warning'\)/)
  assert.match(body, /refreshProjectHealth\(projectPath, \{ fresh: true \}\)/)
})

test('the question and read-only buttons are disabled while a command runs; the group label is short', () => {
  const gating = app.slice(app.indexOf('function syncAttentionRowGating'), app.indexOf('function renderAttentionRows'))
  assert.match(gating, /button\[data-source-answer\], button\[data-source-undo\], button\[data-add-remote\]/)
  assert.match(gating, /state\.pendingCommands\.size > 0/)
  const chips = read('../src/gui/renderer/project-health-chips.js')
  assert.match(chips, /groupLabel: 'Can you send changes back\?'/)
})

test('the refusal message is hedged and does not contradict the credentials help', () => {
  const src = read('../src/gui/renderer/source-accepts.js')
  assert.match(src, /Sending your saves was refused\. Either this place does not accept changes from you, or your login is not valid\. If this project came from a public source such as OpenNeuro, add your own remote to share these saves\./)
})

const html = read('../src/gui/renderer/index.html')

test('Setup has a This project section with a labelled select and the plain-words options', () => {
  assert.match(html, /<h3 class="setup-section-title">This project<\/h3>/)
  assert.match(html, /<label[^>]*for="source-accepts-select"[^>]*>\s*Does the place this project came from accept your changes\?/)
  const sel = html.match(/<select[^>]*id="source-accepts-select"[\s\S]*?<\/select>/)?.[0] ?? ''
  assert.match(sel, /value="ask"[^>]*>Ask me when there are unsent saves/)
  assert.match(sel, /value="yes"[^>]*>Yes, I can send my saves there/)
  assert.match(sel, /value="no"[^>]*>No, it is read-only for me/)
  assert.match(html, /Send my saves is always really attempted/)
})

test('Setup writes the answer only through settingAction, then refreshes health', () => {
  const at = app.indexOf("sourceAcceptsSelect.addEventListener('change'")
  assert.ok(at !== -1)
  const body = app.slice(at, app.indexOf('\n})\n', at))
  assert.match(body, /settingAction\(/)
  assert.match(body, /api\.setSourceAccepts\(projectPath, action\.value\)/)
  assert.match(body, /api\.clearSourceAccepts\(projectPath\)/)
  assert.ok(body.indexOf('refreshProjectHealth(projectPath, { fresh: true })') > body.indexOf('api.clearSourceAccepts'))
  assert.match(body, /Saved for this project\./)
  assert.match(body, /readProjectPath\(\)/)
})

test('the Setup control follows the health snapshot when Setup opens and when health renders', () => {
  assert.match(app, /function renderSourceAcceptsSetting\(\)[\s\S]*settingState\(state\.projectHealthSnapshot/)
  const render = app.slice(app.indexOf('function renderProjectHealth'), app.indexOf('function renderProjectHealth') + 600)
  assert.match(render, /renderSourceAcceptsSetting\(\)/)
  const open = app.slice(app.indexOf("elements.openSettingsButton.addEventListener('click'"), app.indexOf('async function refreshGitIdentity'))
  assert.match(open, /renderSourceAcceptsSetting\(\)/)
})

test('actions that change the project refresh health with fresh: true', () => {
  const add = app.slice(app.indexOf("} finally {\n    await refreshProjectHealth"), app.indexOf("} finally {\n    await refreshProjectHealth") + 120)
  assert.match(add, /refreshProjectHealth\(projectPath, \{ fresh: true \}\)/)
  const answers = handlerOf("button[data-source-answer]").length ? app.slice(app.indexOf("const answer = event.target.closest('button[data-source-answer]')"), app.indexOf('function renderSourceAcceptsSetting')) : ''
  assert.match(answers, /refreshProjectHealth\(projectPath, \{ fresh: true \}\)/)
  const setup = app.slice(app.indexOf("sourceAcceptsSelect.addEventListener('change'"), app.indexOf('function attentionTargetButton'))
  assert.match(setup, /refreshProjectHealth\(projectPath, \{ fresh: true \}\)/)
  assert.match(setup, /sourceAcceptsSelect\.disabled = true/)
  assert.match(setup, /finally \{[\s\S]*sourceAcceptsSelect\.disabled = false/)
  assert.match(app, /reusePendingFetch\(\{ pendingPath: state\.pendingHealthFetch\?\.path, projectPath, fresh \}\)/)
})

test('the Setup help says the Send my saves button and the Home view', () => {
  assert.doesNotMatch(html, /Publish bar|Home bar/)
  assert.match(html, /the Send my saves button works as usual/)
})

const connectHandler = () => handlerOf("elements.addRemoteConnect.addEventListener('click'")

test('connecting with access read adds the remote, fetches it, tracks it as read-only and never calls the send', () => {
  const body = connectHandler()
  const readOnly = body.search(/const readOnly = Boolean\(place\) && elements\.addRemoteAccessWrite\.checked !== true/)
  const added = body.indexOf("runWorkflowCommand('addRemote'")
  const branch = body.indexOf('if (readOnly) {', added)
  const push = body.indexOf('const pushed = ')
  assert.ok(readOnly !== -1 && added > readOnly && branch > added && push > branch)
  const readPath = body.slice(branch, push)
  const fetched = readPath.indexOf("runWorkflowCommand('fetchRemote', { projectPath, remoteName }, elements.addRemoteConnect)")
  const tracked = readPath.indexOf("api.trackRemote(projectPath, remoteName, 'no')")
  assert.ok(fetched !== -1 && tracked > fetched)
  assert.match(readPath, /undoAddedRemote\(projectPath, remoteName\)/)
  assert.match(readPath, /You can now press Get updates; your saves stay on this computer\./)
  assert.doesNotMatch(readPath, /push|setSourceAccepts/)
})

test('a read-only connect leaves an existing place for saves alone', () => {
  const body = connectHandler()
  // Read before anything runs; a snapshot of another project (or none yet) counts as "has one": fail closed.
  assert.match(body, /const keepUpstream = state\.projectHealthSnapshot\?\.projectPath !== projectPath \|\| state\.projectHealthSnapshot\.hasUpstream === true/)
  assert.ok(body.indexOf('const keepUpstream') < body.indexOf("runWorkflowCommand('addRemote'"))
  const readPath = body.slice(body.indexOf('if (readOnly) {'), body.indexOf('const pushed = '))
  const keep = readPath.indexOf('if (keepUpstream) {')
  assert.ok(keep !== -1 && keep < readPath.indexOf("runWorkflowCommand('fetchRemote'"))
  const keepBlock = readPath.slice(keep, readPath.indexOf('return', keep))
  assert.match(keepBlock, /Connected to \$\{remoteName\} for downloading\. Your existing place for saves is unchanged\./)
  assert.doesNotMatch(keepBlock, /trackRemote|setSourceAccepts|fetchRemote/)
})

test('the Add a Remote text is true for both the read-only and the sending path', () => {
  assert.doesNotMatch(html, /The first time, all your saves are sent\./)
  assert.doesNotMatch(html, /Adding a remote makes it the place Get updates and Send my saves use from now on\./)
})

test('access write keeps today\'s "Connect and send my saves" path', () => {
  const body = connectHandler()
  const push = body.indexOf("runWorkflowCommand('push', { projectPath, remoteName }, elements.addRemoteConnect)")
  assert.ok(push !== -1 && body.indexOf('api.trackRemote(projectPath, remoteName)') > push)
  assert.match(body, /Connected to \$\{remoteName\} and sent your saves\./)
  assert.match(html, /<button id="add-remote-connect"[^>]*>Connect and send my saves<\/button>/)
})

test('the address is recomputed from the dataset number at click time, never read back from the field', () => {
  const body = connectHandler()
  assert.match(body, /const location = place \? placeAddress\(place, elements\.addRemoteDatasetId\.value\.trim\(\)\) : elements\.addRemoteLocation\.value\.trim\(\)/)
  assert.match(body, /if \(place && !location\)/)
  assert.match(body, /if \(!place && elements\.addRemoteModeFolder\.checked\)/)
})

test('the quick choice is a pressed-state button above the Folder / Web address choice, with a read-only address', () => {
  const form = html.slice(html.indexOf('<details id="add-remote"'), html.indexOf('</details>', html.indexOf('<details id="add-remote"')))
  assert.match(form, /Quick choices/)
  const badge = form.search(/<button id="add-remote-place-openneuro"[^>]*type="button"[^>]*aria-pressed="false"[^>]*>OpenNeuro<\/button>/)
  assert.ok(badge !== -1 && badge < form.indexOf('id="add-remote-mode-folder"'))
  assert.match(form, /<input type="radio" name="add-remote-access" id="add-remote-access-read" value="read" checked \/> Only download \(read\)/)
  assert.match(form, /<input type="radio" name="add-remote-access" id="add-remote-access-write" value="write" \/> Download and send my saves \(read and write\)/)
  assert.match(form, /<span>Dataset number<\/span>\s*<input id="add-remote-dataset-id"[^>]*placeholder="ds000001"/)
  assert.match(app, /import \{ placeAddress \} from '\.\/known-places\.js'/)
  const sync = app.slice(app.indexOf('function syncAddRemotePlace'), app.indexOf('function setAddRemotePlace'))
  assert.match(sync, /addRemoteLocation\.readOnly = Boolean\(place\)/)
  assert.match(sync, /addRemoteConnect\.textContent = /)
  assert.match(sync, /addRemoteDatasetMessage\.textContent = /)
  assert.doesNotMatch(sync, /innerHTML/)
})
