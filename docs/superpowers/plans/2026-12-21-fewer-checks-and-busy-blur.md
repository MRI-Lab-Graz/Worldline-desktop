# Fewer Repeated Checks and Busy Blur Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A Save asks "what has changed?" fewer times, and steps the person waits for blur the window after half a second.

**Architecture:** A per-project refresh queue (one running, one waiting) replaces `createLatestWins`. The check gate reuses a snapshot it already has. A half-second timer drives the existing `global-busy-overlay`.

**Tech Stack:** Electron, plain ES modules, Node built-in test runner. No new packages.

**Spec:** [docs/superpowers/specs/2026-12-21-fewer-checks-and-busy-blur-design.md](../specs/2026-12-21-fewer-checks-and-busy-blur-design.md)

## Global Constraints

- TDD: write the test, watch it fail for the stated reason, then the code.
- Save and Send never trust a remembered or older answer.
- Nothing runs more programs at the same time than today.
- No new dependencies. Nothing may make the window scroll sideways.
- Words on screen are plain, without jargon.
- Blur delay: exactly 500 ms.
- Windows first: tests with shell-script fakes are skipped on Windows; all others must pass there.
- Branch: `feature/fewer-checks-busy-blur`. End commit messages with `Co-Authored-By: Claude Sonnet 5.5 <noreply@anthropic.com>`.
- Line numbers drift; find code by the names given.

## Review Focus

- Another project is opened while a refresh of the old one waits: the old one must not run or draw over the new one (Task 1).
- A refresh fails (drive unplugged): the next one still runs (Task 1).
- A step ends early or fails before half a second: no blur appears later (Task 3).
- Stop during a Send while a download runs: the download carries on (Task 4).
- Nesting takes over the blur while an opening is slow: the opening's end must not hide the nesting blur (Task 4).

---

### Task 1: Refresh queue for changed files and file list

**Files:**
- Modify: `src/gui/renderer/latest-wins.js` (replace `createLatestWins`, keep `reusePendingFetch`)
- Modify: `src/gui/renderer/app.js` (`refreshWorkingTreeStatus`, `loadWorkingTreeStatus`, `refreshFileBrowser`, the after-Save "Not everything was saved" lookup in `saveProject`)
- Test: `test/latest-wins.test.js`, create `test/refresh-queue-page.test.js`

**Interfaces:**
- Produces: `createRefreshQueue(): (key: string, task: () => Promise<T>) => Promise<T>`

- [ ] **Step 1: Write the failing tests** in `test/latest-wins.test.js`, replacing the three `createLatestWins` tests

```js
const deferred = () => { let resolve, reject; const promise = new Promise((a, b) => { resolve = a; reject = b }); return { promise, resolve, reject } }

test('while one runs, later calls share one follow-up with the newest task, and everyone gets its result', async () => {
  const run = createRefreshQueue()
  const first = deferred()
  const started = []
  const task = (name, result) => () => { started.push(name); return result }
  const a = run('p', task('a', first.promise))
  const b = run('p', task('b', Promise.resolve('b')))
  const c = run('p', task('c', Promise.resolve('c')))
  assert.deepEqual(started, ['a'])
  first.resolve('stale')
  assert.deepEqual(await Promise.all([a, b, c]), ['c', 'c', 'c'])
  assert.deepEqual(started, ['a', 'c'])
})

test('another project never waits', () => {
  const run = createRefreshQueue()
  const started = []
  run('p', () => { started.push('p'); return new Promise(() => {}) })
  run('q', () => { started.push('q'); return new Promise(() => {}) })
  assert.deepEqual(started, ['p', 'q'])
})

test('when nothing runs, a call starts at once', async () => {
  const run = createRefreshQueue()
  assert.equal(await run('p', async () => 'one'), 'one')
  let started = false
  run('p', async () => { started = true })
  assert.equal(started, true)
})

test('a failed run does not block the next', async () => {
  const run = createRefreshQueue()
  const first = deferred()
  const a = run('p', () => first.promise)
  const b = run('p', async () => 'fine')
  first.reject(new Error('drive gone'))
  assert.equal(await b, 'fine')
  assert.equal(await a, 'fine')
  await assert.rejects(run('p', async () => { throw new Error('again') }), /again/)
  assert.equal(await run('p', async () => 'ok'), 'ok')
})
```

In `test/refresh-queue-page.test.js`, use `loadAppFunctions` from `./helpers-app-fns.js` with a real `createRefreshQueue`:

```js
test('a waiting refresh of a project that was left neither asks nor draws', ...)
// refreshWorkingTreeStatus('/a') (api pending), refreshWorkingTreeStatus('/a'), refreshWorkingTreeStatus('/b');
// then release /a. Assert api.getWorkingTreeStatus was called with ['/a', '/b'] only,
// and state.workingTreeSnapshot is /b's.
test('a waiting file list of a project that was left is not loaded', ...)
// same order with refreshFileBrowser; assert loadFileDirectory was never called for '/a' after '/b' was asked for.
test('Save looks for files left behind with the shared refresh', ...)
// appFunctionSource('saveProject') does not match /api\.getWorkingTreeStatus/
// and matches /unsavedLeftovers\(selectedPaths,/
```

- [ ] **Step 2:** Run `node --test test/latest-wins.test.js test/refresh-queue-page.test.js`. Expected: FAIL, `createRefreshQueue` is not exported.

- [ ] **Step 3: Implement** in `latest-wins.js`

```js
// One run per key at a time. Calls made meanwhile share one follow-up that starts afterwards, with the newest task,
// so nobody gets an answer older than their request.
// ponytail: a git that never returns holds up this project's refreshes; give the run a time limit if that happens.
export function createRefreshQueue() {
  const running = new Map()
  const start = (key, task) => {
    const entry = {}
    running.set(key, entry)
    const result = (async () => task())()
    entry.done = result.catch(() => {}).then(() => { if (!entry.next) running.delete(key) })
    return result.then(
      (value) => entry.next ?? value,
      (error) => { if (entry.next) return entry.next; throw error }
    )
  }
  return (key, task) => {
    const entry = running.get(key)
    if (!entry) return start(key, task)
    entry.task = task
    return (entry.next ??= entry.done.then(() => start(key, entry.task)))
  }
}
```

In `app.js`:
- `refreshWorkingTreeStatus(projectPath, options)` takes `nextRequestToken('workingTree')` **at request time** and passes it to `loadWorkingTreeStatus(projectPath, requestToken, options)` through `latestWorkingTreeRefresh(projectPath ?? '', …)`.
- `loadWorkingTreeStatus` returns `null` at once when that token is no longer the latest (before it shows "Scanning…").
- `refreshFileBrowser` keeps its immediate part (reset for a new project, `updateDataPanelVisibility`) and queues the loading part as `loadFileBrowser(projectPath)` under `latestFileBrowserRefresh`. `loadFileBrowser` returns at once when `state.fileBrowserProject !== projectPath`, and takes its `'files'` token itself.
- In `saveProject`, the leftover lookup becomes `await refreshWorkingTreeStatus(projectPath, { includeCommandOutputOnFailure: false })`.

- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit: `perf: never pile up refreshes of the changed files and the file list`

### Task 2: One snapshot fewer after a passed check

**Files:**
- Modify: `src/datalad/prism-gate.js` (`fingerprint`, `keepForBadge`)
- Test: `test/save-keeps-verdict.test.js`

**Interfaces:**
- Produces: `hashOf(snapshot, args): string` (module-private), used by `fingerprint` and `keepForBadge`.

- [ ] **Step 1: Write the failing tests.** Both wrap `setup.common.runner` after `gateSave` and before `gate.keep()`.

```js
test('keeping the answer looks at the changed files once', ...)
// count runner calls whose args include 'status' during gate.keep(); assert.equal(count, 1)

test('a file that appears while the answer is kept is checked again', ...)
// the wrapper writes join(projectPath, 'late.txt') right after the first 'status' call returns;
// then await checkProject(setup.common); assert.equal(setup.seen.validations, 2)
```

- [ ] **Step 2:** Run `node --test test/save-keeps-verdict.test.js`. Expected: FAIL with 2 status calls, and 1 validation instead of 2.
- [ ] **Step 3: Implement.** `hashOf` is the `createHash` expression now inside `fingerprint`. `keepForBadge` stores `hashOf(saved, args)` and drops its call to `fingerprint`. All existing comparisons and both `return true` / early `return` paths stay.
- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5:** Commit: `perf: keep the check's answer from the snapshot already taken`

### Task 3: The half-second timer

**Files:**
- Create: `src/gui/renderer/busy-delay.js`
- Test: `test/busy-delay.test.js`

**Interfaces:**
- Produces: `afterDelay(show: () => (() => void) | undefined, delayMs = 500): () => void`. Calls `show` after `delayMs` unless the returned `done` was called first. `done` runs the function `show` returned, once.

- [ ] **Step 1: Write the failing test** (use `t.mock.timers.enable({ apis: ['setTimeout'] })`)

```js
test('a step shorter than half a second shows nothing', ...)   // done() after tick(499), tick(1000): shown === 0
test('a longer step shows at 500 ms and hides once', ...)      // tick(500): shown === 1; done(); done(): hidden === 1
test('show may decline', ...)                                  // show returns undefined; done() does not throw
```

- [ ] **Step 2:** Run `node --test test/busy-delay.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** `afterDelay`.
- [ ] **Step 4:** Run the test. Expected: PASS.
- [ ] **Step 5:** Commit: `feat: run something only when a step takes longer than half a second`

### Task 4: Blur the window for steps the person waits for

**Files:**
- Modify: `src/gui/renderer/app.js`
- Test: `test/busy-blur.test.js` (create), `test/status-polish.test.js` (add a `blurWhileSlow: () => () => {}` stub), `e2e/slow-blur.e2e.mjs` (create)

**Interfaces:**
- Consumes: `afterDelay` (Task 3).
- Produces: `blurWhileSlow(text: string): () => void`, `syncBusyStop(): void`, `stopBusyStep(): void`; `state.blurOwner`, `state.blurRunId`; `elements.appShell`.

- [ ] **Step 1: Write the failing tests** in `test/busy-blur.test.js`, driving the page's own functions with `loadAppFunctions`, stub `elements`, and mock timers. One test per line:
  - `blurWhileSlow` shows the overlay with its text only after 500 ms, and `done()` hides it.
  - While shown, `elements.appShell.inert` is `true`; after hiding it is `false`, and the element focused before gets focus back when focus fell to the body.
  - If `showGlobalBusyOverlay` is called after the delayed blur (nesting takes over), `done()` leaves it shown.
  - If the overlay is already shown, `blurWhileSlow(...)` changes neither its text nor, on `done()`, its visibility.
  - A delayed blur with `state.blurRunId === null` hides `elements.globalBusyStop`; setting a run id and calling `syncBusyStop()` shows it. An immediate overlay always shows it.
  - `stopBusyStep()` with `state.blurRunId = 'save-1'` and runs `save-1` and `get-1` calls `api.cancelCommand` with `'save-1'` only. With `blurRunId = null` it cancels both, as today.

  Source checks in the same file:
  - `runWorkflowCommand` calls `blurWhileSlow` after `state.pendingCommands.add(` (so after the name-and-email question) and calls its `done` in `finally`.
  - `BLUR_TEXT` has exactly these keys: `switchBranch`, `save`, `push`, `update`, `merge`, `finishMerge`, `abortMerge` (no `get`, `drop`, `run`).

- [ ] **Step 2:** Run `node --test test/busy-blur.test.js`. Expected: FAIL, `no function blurWhileSlow in app.js`.
- [ ] **Step 3: Implement.**

```js
const BLUR_TEXT = { switchBranch: 'Switching…', save: 'Saving…', push: 'Sending…', update: 'Getting updates…',
  merge: 'Merging…', finishMerge: 'Finishing the merge…', abortMerge: 'Cancelling the merge…' }
```

- `showGlobalBusyOverlay` sets `state.blurOwner = null`, remembers `document.activeElement`, sets `elements.appShell.inert = true`, calls `syncBusyStop()`. `hideGlobalBusyOverlay` undoes this.
- `blurWhileSlow(text)` returns `afterDelay(...)`. Its `show` declines when the overlay is already shown; otherwise it shows it, sets a fresh object as `state.blurOwner`, and returns a hide that acts only while that object is still the owner.
- `syncBusyStop`: the Stop button is hidden exactly when `state.blurOwner && !state.blurRunId`.
- `stopBusyStep` is the body of the `globalBusyStop` click listener: sets `sequenceStopRequested`, shows "Stopping…", cancels `state.blurRunId`'s run if there is one, else every active run.
- Where to blur (`done()` in a `finally`):

| Place | Text | Run id for Stop |
| --- | --- | --- |
| `runWorkflowCommand`, for `BLUR_TEXT` commands | `BLUR_TEXT[commandName]` | its `runId` |
| `saveProject`, from "Looking for changes…" on | `'Saving…'` | set by `runWorkflowCommand` |
| `publishProjectButton` listener | `'Sending…'` | set by `runWorkflowCommand` |
| `detectProjectType`, only when another project is being opened; also `done()` right after `setSwitching(false)` | `'Opening your project…'` | none |
| `showingOpening` | its `Opening ${what}…` | none, unless set below |
| `openAnalysisBranch`, inside the `trackedRun` callback | (inherits) | its `runId`, cleared after |
| `startAnalysisButton` listener, around `api.startAnalysis` | `'Starting the analysis…'` | none |

  Whoever sets `state.blurRunId` clears it only if it still holds its own id, then calls `syncBusyStop()`.

- [ ] **Step 4:** Run `npm test`. Expected: all pass.
- [ ] **Step 5: Write `e2e/slow-blur.e2e.mjs`** in the style of `e2e/cancel-convert.e2e.mjs` (fake `datalad` on `PATH`, `skip` on Windows), with `createGitRepoWithRemote` and both folders in `launchApp({ trustedPaths })`. The fake sleeps 3 s on `*push*` only while the file `$FAKE_SLOW` exists. A `MutationObserver` records whether `#global-busy-overlay` was ever shown. Two tests, each clicking `#publish-project`:
  - `'a quick Send never blurs'`: never shown.
  - `'a slow Send blurs, offers Stop, and ends'`: shown with "Sending…", `#global-busy-stop` visible, `.app-shell` inert; afterwards hidden and not inert.
- [ ] **Step 6:** Run `env -u ELECTRON_RUN_AS_NODE npm run test:e2e`. Expected: all pass.
- [ ] **Step 7:** Commit: `feat: blur the window when a step you wait for takes longer than half a second`

### Task 5: Measure, note, verify

**Files:**
- Modify: `CHANGELOG.md` (add an "Unreleased" section above 0.9.0)

- [ ] **Step 1: Count and time a Save, before and after.** In the scratchpad (nothing committed): a `git` shim first on `PATH` that logs its arguments and runs the real git; a 100-subject BIDS test study; one changed file; click Save in the app. Do it on `main` and on the branch. Report the number of `status` calls and the time for both. Expected: about 10 before, about 7 after; say so plainly if not.
- [ ] **Step 2:** Changelog, two lines: fewer repeated checks after Save; the window blurs while you wait, with Stop where the step can be stopped.
- [ ] **Step 3:** Run `npm test` and `env -u ELECTRON_RUN_AS_NODE npm run test:e2e`; read the output.
- [ ] **Step 4:** Run `ponytail:ponytail-audit` over the changes and `security-review`; fix or consciously decline each finding.
- [ ] **Step 5:** Commit: `docs: changelog for fewer checks and the busy blur`
- [ ] **Step 6:** Hand over for a click-through. Pushing and the PR wait for the user; CI's Windows job must be green before merge, and a hand test on a Windows PC stays open.
