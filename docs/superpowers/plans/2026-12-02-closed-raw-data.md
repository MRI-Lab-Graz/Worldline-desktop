# Closed Raw Data Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** When a PRISM project's last saved `project.json` says `RawData.Status` is `"closed"`, the app refuses every command that would change a file inside `rawdata/sub-*` or `sourcedata/sub-*`, and says so in the top banner.

**Architecture:** One new module `src/datalad/closed-raw.js` holds the reading of the closed state and the refusal. The refusal is one more link in the chain `analysisRefusal` (`src/datalad/analysis.js:1759`), which every adapter command already passes (`adapter.js:1009`). `analysisInfo` gets a `closed` flag and `describeView` shows it in the banner.

**Tech Stack:** Node 22 built-ins only (zero-dependency posture), real `git` in tests (`node --test`), real git-annex for the adjusted-branch tests.

**Spec:** `docs/superpowers/specs/2026-12-02-closed-raw-data-design.md`

## Global Constraints

- Only the exact string `"closed"` in `RawData.Status` closes. Missing file, missing key, unreadable, not JSON, larger than 1 MiB: **open**.
- "Closed" is read from the last saved version (`git show HEAD:project.json`), never from the working tree.
- Locked: everything inside `sub-*` folders of `rawdata/` and `sourcedata/` (also new `sub-*` folders). Editable: everything else, `participants.*` included.
- Refusal text: `The raw data is closed. Reopen it in PRISM Studio to change subject data.` followed by up to five names (reuse `listed` from `analysis.js`). Code: `RAW_IS_CLOSED`.
- Windows first: compare paths case-insensitively (reuse `fold`/`overlap` from `analysis.js`), non-ASCII names (é, spaces) must work, adjusted branches must work.
- Nothing may make the window scroll sideways (`e2e/no-wide-pages.e2e.mjs`). No new dependencies.
- Not in scope: tag `rawdata-v<Version>`, showing `Exclusions`, recording the version in derivatives, a Send guard, locks on disk, git hooks.

## Review Focus

- `rawdata/` and each `sub-*` are nested datasets (their own repositories): a change deep inside shows at the project level only as a changed folder entry. Expected: still refused, and the message names the subject file.
- A Save started from inside a subject folder (the app opened on `rawdata/sub-01`): refused, same as from the top.
- `project.json` edited to `"closed"` but not saved yet: still open. Edited back to `"open"` but not saved: still closed.
- `Rawdata/SUB-01/x.tsv` on a case-insensitive Windows disk, and `sub-é 1`: still locked.
- A project with no commit yet, or `project.json` as a 5 MiB file or a symlink: open, no crash.

---

### Task 1: Read the closed state

**Files:**
- Create: `src/datalad/closed-raw.js`
- Test: `test/closed-raw-real-git.test.js`

**Interfaces:**
- Produces: `export async function rawDataClosed(runner, repo): Promise<boolean>` and `export const isLockedPath = (relativePath: string): boolean` (path relative to the project root, `/` separators, case-insensitive; true for `rawdata/sub-x`, `rawdata/sub-x/y/z`, `sourcedata/sub-x/...`; false for `rawdata/participants.tsv`, `rawdata/dataset_description.json`, `sub-01/x` at the top, `derivatives/sub-01/x`).

- [ ] **Step 1: Write the failing tests** in `test/closed-raw-real-git.test.js` (real temp repos, `execFileSync('git')`, runner = the real process runner used by `test/analysis-guard-real-git.test.js`): `rawDataClosed` is true only for `{"RawData":{"Status":"closed"}}` committed in HEAD; false for `"open"`, `"Closed"`, no key, `[]`, invalid JSON, no `project.json`, a repository with no commit, a 5 MiB `project.json`; false when only the working tree says closed; true when HEAD says closed and the working tree says open. Plus `isLockedPath` table from the Interfaces line, including `Rawdata/SUB-01/a.tsv` and `rawdata/sub-é 1/a.tsv`.
- [ ] **Step 2: Run** `node --test test/closed-raw-real-git.test.js`. Expected: FAIL, module not found.
- [ ] **Step 3: Implement** both exports in `src/datalad/closed-raw.js`. Read with `git -C <repo> show HEAD:project.json` through `runner.run`, cut at 1 MiB, `JSON.parse` in try/catch, compare `=== 'closed'`.
- [ ] **Step 4: Run** the same command. Expected: PASS.
- [ ] **Step 5: Commit** `feat: read whether the raw data is closed`.

### Task 2: Refuse writes into closed subject data

**Files:**
- Modify: `src/datalad/closed-raw.js`, `src/datalad/analysis.js:1759` (add to the chain, first)
- Test: `test/closed-raw-real-git.test.js`

**Interfaces:**
- Consumes: `rawDataClosed`, `isLockedPath` (Task 1); `statusEntries`, `repositoriesAround`, `listed`, `WRITES` from `analysis.js` (export what is not exported yet).
- Produces: `export async function closedRefusal(runner, commandName, request): Promise<{code:'RAW_IS_CLOSED', message:string} | null>`.

Rule: the project root is the outermost level of `repositoriesAround` whose HEAD holds a closed `project.json`; none, or not closed, returns null. Only `WRITES` commands are judged here (merge and update: Task 3). A command whose own repository lies inside a locked path is refused. Otherwise the working-tree status of the command's repository (`statusEntries`, untracked files included) is read, and each entry that is a nested dataset (`mode 160000`, or `nested`) is followed into its own repository, prefixing paths with where it sits; any resulting project-relative path for which `isLockedPath` is true counts. Commands that name their paths (`request.paths` / `request.targetPath`) are judged by those paths as well. A failure to read anything returns `cannotTell`-style refusal (fail closed), not null.

- [ ] **Step 1: Write the failing tests** (same file; build a project with committed `project.json` closed, `rawdata` and `rawdata/sub-01` as nested repos): `save` with a modified `rawdata/sub-01/a.tsv` → code `RAW_IS_CLOSED` and the message names `rawdata/sub-01/a.tsv`; a new `rawdata/sub-99/a.tsv` → refused; modified `rawdata/participants.tsv` and `CITATION.cff` and `project.json` → `null`; `sourcedata/sub-01/x` refused; command run with `projectPath` = `rawdata/sub-01` refused; same project with `Status` open → `null`; the focus cases from Review Focus (unsaved flip of `project.json`, `Rawdata/SUB-01`, `sub-é 1`, no commit).
- [ ] **Step 2: Run** the file. Expected: FAIL (`closedRefusal` not a function).
- [ ] **Step 3: Implement** `closedRefusal` per the rule above and put `(await closedRefusal(runner, commandName, request)) ??` at the front of `analysisRefusal`'s chain.
- [ ] **Step 4: Run** the file and `node --test test/analysis-*.test.js`. Expected: PASS, no analysis test changes.
- [ ] **Step 5: Real git-annex test** in `test/closed-raw-real-annex.test.js` (skip pattern as in `test/analysis-readonly-real-annex.test.js`): the same save refusal on a project whose nested datasets are on adjusted branches, using `onlyAdjusted`/`settle` from `test/helpers-adjusted.js`. Run it; expected PASS.
- [ ] **Step 6: Commit** `feat: closed raw data refuses changes to subject data`.

### Task 3: Refuse incoming changes to closed subject data

**Files:**
- Modify: `src/datalad/closed-raw.js`
- Test: `test/closed-raw-real-git.test.js`

**Interfaces:**
- Consumes: `request.incoming` (`[{ref, name}]`) for `update`, `request.branchName` for `merge` (see `analysisFolderRefusal` at `analysis.js:1141` for how they are read).
- Produces: `closedRefusal` also judges `update`, `merge` and `finishMerge`: refused when the incoming commits (`git diff --name-only -z HEAD...<ref>`) touch a locked path, or move the folder entry of a locked `sub-*` or of `rawdata`/`sourcedata` when that entry holds a locked change. A teammate's change to `project.json` or `participants.tsv` comes in.

- [ ] **Step 1: Write the failing tests:** a second clone commits a change to `rawdata/sub-01/a.tsv` → `update` and `merge` refused; a clone that only changes `participants.tsv` → `null`; a clone that reopens (`Status: "open"` in `project.json`) → `null` (the way out stays open).
- [ ] **Step 2: Run** the file. Expected: FAIL for the first case.
- [ ] **Step 3: Implement** the incoming check inside `closedRefusal`.
- [ ] **Step 4: Run** the file. Expected: PASS.
- [ ] **Step 5: Commit** `feat: closed raw data refuses incoming subject changes`.

### Task 4: Show it in the banner

**Files:**
- Modify: `src/datalad/analysis.js` (`analysisInfo` at line 184: add `closed: boolean` using `rawDataClosed`), `src/gui/renderer/analysis-view.js` (`describeView`, line 35)
- Test: `test/analysis-view.test.js`, `e2e/closed-raw.e2e.mjs`, `e2e/no-wide-pages.e2e.mjs`

**Interfaces:**
- Consumes: `rawDataClosed` (Task 1).
- Produces: `describeView(info)` returns `show: true` and `banner: 'You are working on raw data. The raw data is closed: subject data cannot be changed.'` for a raw view with `info.closed`, also for a project without analyses; analysis views are unchanged.

- [ ] **Step 1: Write the failing tests:** in `test/analysis-view.test.js`, `describeView({kind:'raw', closed:true, ...})` gives that banner with `show: true` and an open project is unchanged. In `e2e/closed-raw.e2e.mjs` (real Electron, like `e2e/analysis.e2e.mjs`): a closed project shows the banner, Save on a changed `sub-01` file shows the refusal text, a changed `participants.tsv` saves. Add a closed project with very long names to `e2e/no-wide-pages.e2e.mjs` (banner wraps).
- [ ] **Step 2: Run** `node --test test/analysis-view.test.js` and the e2e file. Expected: FAIL.
- [ ] **Step 3: Implement** the `closed` flag and the banner line.
- [ ] **Step 4: Run** both plus `npm run test:e2e`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: the banner says when the raw data is closed`.

### Task 5: Write it down and verify

**Files:**
- Modify: `SECURITY.md`, `CHANGELOG.md`, a short section in `docs/` where the raw data / analysis folders are described
- [ ] **Step 1:** SECURITY.md: what is refused, reading from HEAD, fail-closed on unreadable status, and the stated limit (other programs and a hand edit of `project.json` are not stopped).
- [ ] **Step 2:** CHANGELOG entry in plain words; docs section.
- [ ] **Step 3:** Run `npm test`, `npm run test:e2e`, then the repo's pre-merge skills: `ponytail:ponytail-audit`, `security-review`, `superpowers:verification-before-completion`; read the CI results before saying anything is done.
- [ ] **Step 4: Commit** `docs: closed raw data`.
