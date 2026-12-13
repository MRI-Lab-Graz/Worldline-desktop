import test from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'

const doc = readFileSync(new URL('../SECURITY.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
const overview = readFileSync(new URL('../REVIEW-OVERVIEW.md', import.meta.url), 'utf8').replace(/\r\n/g, '\n')

// Every control SECURITY.md names must be real, and nothing it names may be removed.
test('SECURITY.md names the admin policy and it exists in code', () => {
  assert.match(doc, /policy\.json/)
  assert.match(doc, /trustedRoots/)
  assert.doesNotMatch(doc, /WORLDLINE_DESKTOP_DISABLE_CONSOLE|consoleDisabled/)
})

test('every source file SECURITY.md points at exists', () => {
  for (const [, path] of doc.matchAll(/`((?:src|build|e2e|test|tests|scripts)\/[\w./-]+\.\w+)`/g)) {
    assert.ok(existsSync(new URL(`../${path}`, import.meta.url)), `SECURITY.md references missing ${path}`)
  }
})

test('the security docs no longer describe the removed Rust adapter or an unverified installer', () => {
  for (const text of [doc, overview]) {
    assert.doesNotMatch(text, /Rust adapter|rust-core|WORLDLINE_DESKTOP_USE_RUST_ADAPTER/)
    assert.doesNotMatch(text, /no hash check|unpinned/i)
  }
})

test('SECURITY.md states the limits honestly', () => {
  for (const topic of [/folder trust/i, /not a security control/i, /Windows/, /signed/i]) {
    assert.match(doc, topic)
  }
})

// The admin policy must live where an update cannot erase it, and the doc must say where.
test('SECURITY.md documents the system locations that policyFiles really uses', async () => {
  const { policyFiles } = await import('../src/gui/policy.js')
  const env = { ProgramData: 'C:\\ProgramData' }
  assert.ok(doc.includes('%ProgramData%\\Worldline Desktop'))
  assert.ok(doc.includes(policyFiles({ platform: 'darwin', env, resourcesDir: '/r' })[0].replace('/policy.json', '/')))
  assert.ok(doc.includes(policyFiles({ platform: 'linux', env, resourcesDir: '/r' })[0].replace('/policy.json', '/')))
})

test('SECURITY.md says releases are unsigned and how to verify them', () => {
  assert.match(doc, /releases are \*{0,2}unsigned/i)
  assert.match(doc, /SHA256SUMS/)
  assert.match(doc, /gh attestation verify/)
})

test('SECURITY.md documents that dataset-shipped datalad procedures are neutralised', () => {
  assert.match(doc, /DATALAD_LOCATIONS_DATASET__PROCEDURES/)
  assert.match(doc, /\.datalad\/procedures/)
  const runner = readFileSync(new URL('../src/datalad/process-runner.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(runner, /DATALAD_LOCATIONS_DATASET__PROCEDURES/)
})

test('SECURITY.md documents the execution layer: app-owned hooks, no reckless clones, exact allowlists, native confirmations', () => {
  assert.match(doc, /core\.hooksPath/)
  assert.match(doc, /DATALAD_CLONE_RECKLESS/)
  assert.match(doc, /not fully scanned/i)
  assert.match(doc, /native (dialog|confirmation)/i)
  const runner = readFileSync(new URL('../src/datalad/process-runner.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(runner, /core\.hooksPath/)
  assert.match(runner, /DATALAD_CLONE_RECKLESS/)
  assert.ok(existsSync(new URL('../build/git-hooks/pre-commit', import.meta.url)))
})

test('SECURITY.md documents the git-annex own hooks and the per-launch "not fully scanned" acceptance', () => {
  assert.match(doc, /pre-commit-annex/)
  assert.match(doc, /this launch|current launch|this session/i)
})

test('SECURITY.md lists the git-annex hooks and every place they are looked for, including remotes and the push-time check', () => {
  for (const hook of ['pre-commit-annex', 'post-update-annex', 'freezecontent-annex', 'thawcontent-annex', 'secure-erase-annex', 'commitmessage-annex', 'http-headers-annex', 'pre-init-annex']) {
    assert.ok(doc.includes(hook), hook)
  }
  assert.match(doc, /local-path remote/i)
  assert.match(doc, /right before a push/i)
  assert.match(doc, /safe\.bareRepository/)
  assert.doesNotMatch(doc, /two hooks of its own/)
})

test("SECURITY.md says a local remote is judged like an opened repository, and why", () => {
  assert.match(doc, /clears[^.]*GIT_CONFIG/i)
  assert.match(doc, /receive-side|pre-receive/)
  assert.match(doc, /stock git-annex hooks/i)
})

test('SECURITY.md states the trust-before-run rule, its sources, and its limits', () => {
  assert.match(doc, /trust before run/i)
  assert.match(doc, /trustedRoots/)
  assert.match(doc, /Trust everything inside this folder/)
  assert.match(doc, /created[^.]*empty/i)
  assert.match(doc, /share'?s? own permissions/i)
  assert.match(doc, /ownership/i)
  const main = readFileSync(new URL('../src/gui/main.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(main, /policy\.trustedRoots/)
})

test('SECURITY.md describes the push-time remote list, the nesting re-check and the clone-source exception', () => {
  assert.match(doc, /annexUrl/)
  assert.match(doc, /cannot (be )?read safely|refus\w+ the push/i)
  assert.match(doc, /createSubdataset|nest/i)
  assert.match(doc, /clone source/i)
})

// The doc describes the new commands' controls; each phrase below is backed by code or a test named in it.
test('SECURITY.md documents the controls of the science-workflow commands, and the code has them', () => {
  const adapter = readFileSync(new URL('../src/datalad/adapter.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  const runner = readFileSync(new URL('../src/datalad/process-runner.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(doc, /protocol\.ext\.allow=never/)
  assert.match(runner, /\['protocol\.ext\.allow', 'never'\]/)
  assert.match(doc, /never with `--reckless`/)
  assert.equal(adapter.match(/['"`]--reckless/g).length, 1) // as an argument: only the separate dropReckless case; a comment may name it
  assert.match(doc, /dropReckless/)
  assert.match(doc, /never `--tags`/)
  assert.doesNotMatch(adapter, /'--tags'/)
  assert.match(doc, /isUnsafeBackupLocation/)
  assert.match(doc, /trusted\*? remote|marks? a remote as \*trusted\*/)
  assert.match(doc, /Passwords and tokens in URLs/)
})

test('SECURITY.md documents that file diffs never run repository-named programs, and the code does the same', () => {
  assert.match(doc, /--no-ext-diff/)
  assert.match(doc, /--no-textconv/)
  const adapter = readFileSync(new URL('../src/datalad/adapter.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(adapter, /DIFF_SAFE_FLAGS = \['--no-ext-diff', '--no-textconv'/)
  assert.match(adapter, /must never run a program named by repository content/)
})

test('SECURITY.md documents Run & record: native confirmation, the admin switch, and its honest limit', () => {
  assert.match(doc, /Run & record/)
  assert.match(doc, /Advanced → Run & record/)
  assert.match(doc, /WORLDLINE_DESKTOP_DISABLE_RUN/)
  assert.match(doc, /runDisabled/)
  assert.match(doc, /native (dialog|confirmation)/i)
  assert.match(doc, /not a sandbox/i)
  const policy = readFileSync(new URL('../src/gui/policy.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(policy, /WORLDLINE_DESKTOP_DISABLE_RUN/)
})

test('SECURITY.md documents the validator auto-update, the update notices and the admin switch, and the code has them', () => {
  assert.match(doc, /prism-validator/)
  assert.match(doc, /3 days/)
  assert.match(doc, /only announced/i)
  assert.match(doc, /WORLDLINE_DESKTOP_DISABLE_UPDATE_CHECK/)
  assert.match(doc, /updateCheckDisabled/)
  const policy = readFileSync(new URL('../src/gui/policy.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(policy, /updateCheckDisabled/)
  assert.match(policy, /WORLDLINE_DESKTOP_DISABLE_UPDATE_CHECK/)
  const upd = readFileSync(new URL('../src/datalad/validator-update.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(upd, /DEPENDENCY_COOLDOWN_DAYS/)
  assert.match(upd, /--only-binary/)
})

test('SECURITY.md lists the update network requests, and the code uses those hosts and fixed settings', () => {
  assert.match(doc, /formulae\.brew\.sh/)
  assert.match(doc, /`formulae\.brew\.sh` \(git-annex, and DataLad when it came from Homebrew\)/)
  assert.match(doc, /`datalad` only when DataLad is found on this computer/)
  assert.match(doc, /`uv venv` may download a Python build from GitHub when `uv` has no cached copy/)
  assert.match(doc, /IP address and the plain User-Agent `Worldline-Desktop`/)
  assert.match(doc, /uv's standard User-Agent/)
  assert.match(doc, /checked again from its final place/)
  assert.doesNotMatch(doc, /Nothing runs while a Save/)
  assert.match(doc, /never swaps a new version in while a Save or validation is running/)
  assert.match(doc, /installed as soon as it is released/)
  assert.match(doc, /no waiting time protects users/)
  assert.match(doc, /dependencies still wait 3 days/)
  assert.doesNotMatch(doc, /Update now/)
  const notices = readFileSync(new URL('../src/datalad/tool-notices.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(notices, /formulae\.brew\.sh/)
  const upd = readFileSync(new URL('../src/datalad/validator-update.js', import.meta.url), 'utf8').replace(/\r\n/g, '\n')
  assert.match(upd, /DEPENDENCY_COOLDOWN_DAYS = 3\b/)
  assert.match(upd, /--exclude-newer-package/)
  assert.match(upd, /--exclude-newer/)
  assert.match(upd, /https:\/\/pypi\.org\/simple/)
})

test('SECURITY.md describes raw data and analyses, including what is not covered', () => {
  for (const topic of [/\*\*Raw data and analyses\*\*/, /\.worldline-analysis\.json/, /worldline\.rawfolder/, /outside (the app|Worldline)/, /not (locked|write-protected) on disk/, /log\.showSignature/]) {
    assert.match(doc, topic)
  }
})
