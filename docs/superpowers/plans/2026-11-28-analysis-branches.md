# Raw Data and Analyses Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Analysis results live on their own branches, each in its own folder, can never reach the raw data through the app, and the whole window shows which of the two you are working on.

**Architecture:** A new module `src/datalad/analysis.js` reads labels and history and answers one question, "may this command run here?". `DataLadAdapter.runCommand` asks it before every command, so no UI path can skip it. A second module `src/datalad/analysis-folder.js` makes the per-analysis folders. The renderer only displays what these report.

**Tech Stack:** Electron, Node built-ins, `node --test`, real git and DataLad in tests. No new dependencies.

**Spec:** `docs/superpowers/specs/2026-11-28-results-folder-design.md`

## Global Constraints

- Priorities: security, then usability, then disk space. Windows first.
- Fail closed: if the folder or branch kind cannot be told, refuse save, merge and send and say why.
- The raw data is **read-only** from an analysis.
- No `derivatives` branch or branch name is forced. `analysis/` is only a suggestion.
- A project with no analysis behaves exactly as today.
- Plain words in every message. Nothing may make the window scroll sideways.
- All git calls go through the existing `ProcessRunner`. Branch names from a page or a label pass `assertAnalysisBranchName` before reaching git.
- No server or lab names in code, tests or docs (public repository).
- TDD for every task. Real-tool tests skip without `datalad`, as in `test/merge-real-git.test.js`.

## Review Focus

1. Windows adjusted branches (`adjusted/main(unlocked)`): every rule must act on the base branch, and untouched subject folders must not count as changed. (Tasks 1, 5)
2. Two branch names that give one folder name (`analysis/A`, `a`), or Windows-illegal names (`con`, trailing dot): never reuse or overwrite a folder. (Task 7)
3. A hostile label (over 4096 bytes, not JSON, wrong types, names another branch): ignored, never crashes. (Task 1)
4. Folder creation stopped half-way: the half folder is reported, never treated as ready and never deleted. (Task 7)
5. No raw branch ref (shallow or single-branch download, detached HEAD): refuse with a reason. (Tasks 1, 5)

---

### Task 0: Land what is already built

The worktree holds the uncommitted progress bar and "not sent" message. The main folder holds another session's uncommitted work in `adapter.js`, `app.js`, `run-activity.js`, `styles.css`.

- [ ] **Step 1:** Ask the user whether the other session has finished. Do not touch its files.
- [ ] **Step 2:** In the worktree, create branch `feat/progress-and-not-sent`, run `npm test`, commit the two changes, open a PR.
- [ ] **Step 3:** Branch this feature as `feat/analysis-branches` from the result, merged with whatever of the other session's work is on `origin/main` by then. Commit the spec and this plan.

### Task 1: Labels and branch kinds

**Files:** Create `src/datalad/analysis.js`; modify `src/gui/folder-trust.js` (`HARMLESS_KEYS`); test `test/analysis-label-real-git.test.js`, extend `test/folder-trust.test.js`.

**Produces:**
- `LABEL_FILE = '.worldline-analysis.json'`, `LABEL_MAX_BYTES = 4096`
- Label: `{"analysis": "<branch>", "rawBranch": "<branch>", "note": "Analysis results. Never merge this into <rawBranch>."}`
- `assertAnalysisBranchName(name: string): void`: throws unless `git check-ref-format --branch` rules hold; also refuses a leading `-`, `HEAD`, `git-annex`, `adjusted/*`, `synced/*`.
- `parseLabel(text: string, branch: string): {rawBranch} | null`: null unless `analysis === branch`.
- `findRawBranch(runner, repo): Promise<string|null>`: `refs/remotes/origin/HEAD`, else local config `worldline.rawbranch`, else null.
- `analysisInfo(runner, repo): Promise<{rawBranch, current, kind: 'raw'|'analysis'|'other'|'unknown', analyses: string[], branches: {name, kind}[], reason?}>`. Reads local and `origin/*` branches with `git show <ref>:.worldline-analysis.json`, no checkout. `current` is the base name of an adjusted branch. No analyses → `kind: 'raw'`, `analyses: []`.

- [ ] **Step 1:** Failing tests: valid label counts; label naming another branch counts for nothing; oversize, non-JSON, array, numeric `rawBranch`, and `rawBranch` differing from `findRawBranch` give no analysis; remote-only labelled branch is listed; `adjusted/main(unlocked)` reports `current: 'main'`; detached HEAD with an analysis present gives `kind: 'unknown'`; `-x`, `a..b`, `git-annex` throw.
- [ ] **Step 2:** Test in `folder-trust.test.js`: a repo with only `worldline.rawbranch=main` needs no trust prompt; `worldline.rawbranch=-x` does.
- [ ] **Step 3:** Run, see them fail; implement; run, see them pass.
- [ ] **Step 4:** Commit `feat: tell raw data and analysis branches apart`.

### Task 2: History guard for the raw data

**Files:** Modify `src/datalad/analysis.js`, `src/datalad/adapter.js` (`runCommand`, before the `nestSubdataset` early returns), `src/datalad/errors.js`; test `test/analysis-guard-real-git.test.js`.

**Consumes:** `analysisInfo`, `LABEL_FILE`.

**Produces:**
- `hasAnalysisHistory(runner, repo, ref, rawBranch): Promise<boolean>`: `git log --full-history -1 --format=%H <ref> ^<rawBranch> -- .worldline-analysis.json` is non-empty. A git failure returns `true`.
- `analysisRefusal(runner, commandName, request): Promise<{code, message} | null>`: the single gate. `runCommand` returns a failed command result with it.

Refused on a raw or other branch, code `ANALYSIS_INTO_RAW`: `merge` and `finishMerge` bringing analysis history into the raw branch; `switchBranch` to a branch with analysis history; `restoreFileFromCommit` from a commit with analysis history. Message: `This holds analysis results. They never go into the raw data. Open the analysis instead.`

- [ ] **Step 1:** Failing tests, each asserting the raw branch's HEAD and files are unchanged: merge of a labelled branch; of a renamed one; of a branch made from an analysis; via a side branch merged first; after the label was removed; `finishMerge` of a merge started with plain git; `switchBranch`; `restoreFileFromCommit`. And: ordinary branch merges still work; a project with no analysis is unaffected.
- [ ] **Step 2:** Fail, implement, pass.
- [ ] **Step 3:** Commit `feat: analysis results can never be merged into the raw data`.

### Task 3: Mark, unmark, create

**Files:** Modify `src/datalad/analysis.js`; test `test/analysis-mark-real-git.test.js`.

**Produces:**
- `setAnalysisMark(runner, repo, {branch, on}): Promise<{ok, reason?}>`: commits the label (or its removal) to `branch` **without switching**: temporary index via `runner.run(..., {env: {GIT_INDEX_FILE}})`, then `read-tree`, `hash-object -w`, `update-index --add --cacheinfo` (or `--force-remove`), `write-tree`, `commit-tree`, `update-ref` with the old value. A remote-only branch gets its local branch first.
- `startAnalysis(runner, repo, {name}): Promise<{ok, branch, reason?}>`: new branch at the raw branch tip, then marked. Writes `worldline.rawbranch` if there is no `origin/HEAD`.

- [ ] **Step 1:** Failing tests: working tree, index and current branch are byte-identical before and after; marking the raw branch is refused; marking the checked-out branch is refused (`Switch back to the raw data first.`); unsaved changes are refused and leftover untracked folders are named in `reason`, not deleted; existing branch name refused by `startAnalysis`; non-ASCII name works.
- [ ] **Step 2:** Fail, implement, pass.
- [ ] **Step 3:** Commit `feat: mark and start analyses without switching`.

### Task 4: Raw data folder rules

**Files:** Modify `src/datalad/analysis.js`, `src/datalad/adapter.js` (`findUnnestedBidsCandidates`, `ensureBidsMarker` path); test `test/analysis-raw-rules.test.js`.

Applies only with at least one analysis, in a BIDS or PRISM project (`isBidsProject` / `isPrismProject` from `prism-gate.js`). Code `DERIVATIVES_IN_RAW`; message: `derivatives/ does not belong in the raw data. Make results in an analysis.`

- [ ] **Step 1:** Failing tests: `save` and `run` outputs adding or changing `derivatives/**` are refused (including `Derivatives/` on Windows, compared case-insensitively); deletion passes; an untouched `derivatives/` does not block a save of other files; `findUnnestedBidsCandidates` omits `derivatives`, and `nestSubdataset(s)` on it is refused; with no analysis all of this works as today.
- [ ] **Step 2:** Fail, implement, pass.
- [ ] **Step 3:** Commit `feat: keep derivatives out of the raw data once analyses exist`.

### Task 5: Analysis folder, raw data is read-only

**Files:** Modify `src/datalad/analysis.js`, `src/datalad/adapter.js`; test `test/analysis-readonly-real-annex.test.js`.

**Produces:**
- `rawViolations(runner, repo, rawBranch): Promise<string[]>`: paths that exist at `merge-base HEAD <rawRef>` and are modified, deleted or type-changed in HEAD or the working tree. Includes gitlinks and dirty or untracked content in nested folders from that tree. Exempt: `.gitmodules`, `.gitattributes`, `.datalad/**`, the label. `rawRef` is `origin/<raw>` if present, else `<raw>`. Reuse the adjusted-branch handling of `#isOnlyAdjusted`.

In an analysis folder: `save` refused while violations touch what is being saved (code `RAW_IS_READ_ONLY`, names up to five: `The raw data is read-only here: <names>. Change it in the raw data folder.`); `switchBranch`, `createBranch`, `createBranchAt`, `merge` refused; `unlock` of a raw file refused; `discardChanges` stays allowed. An existing folder whose branch lost its label refuses saves.

- [ ] **Step 1:** Failing tests with a nested subject dataset: new file at top level saves; new nested result dataset saves; editing `participants.tsv`, deleting a raw file, and adding a file **inside** `sub-01/` are refused; an untouched project has no violations, also on an adjusted branch (`git annex adjust --unlock`); missing raw ref refuses; unmarked branch refuses.
- [ ] **Step 2:** Fail, implement, pass.
- [ ] **Step 3:** Commit `feat: the raw data is read-only in an analysis`.

### Task 6: Send from an analysis, and Run & record

**Files:** Modify `src/datalad/adapter.js` (`#buildCommand` case `push`, `runCommand`), `src/gui/main.js` (push preflight); test `test/analysis-send-real-annex.test.js`.

**Consumes:** `rawViolations`, `analysisInfo`.

- Send is refused while `rawViolations` is non-empty. This is the backstop for commits made any other way.
- Send runs `datalad push` **without** `-r` for the analysis, then `datalad push -r` in each nested folder that is not in the raw tree. Raw nested folders are never pushed. `localRemotePaths` and `pushRefusal` checks stay in front.
- `run` cannot be checked before it commits: after it, call `rawViolations`; if non-empty add the warning `This run changed raw data (<names>). It cannot be sent. Undo it in History.`

- [ ] **Step 1:** Failing tests against a bare "server": analysis branch and result folder arrive; the server's raw branch and subject refs are unchanged, even with a local commit made inside `sub-01` by plain git (send refused); a `run` that edits a raw file warns and blocks Send.
- [ ] **Step 2:** Fail, implement, pass.
- [ ] **Step 3:** Commit `feat: send an analysis without touching the raw data`.

### Task 7: Open an analysis folder

**Files:** Create `src/datalad/analysis-folder.js`; test `test/analysis-folder-real-annex.test.js`.

**Produces:**
- `analysisFolderName(projectPath, branch): string`: `<project>-<branch without "analysis/">`, characters outside letters (any script), digits, `.`, `_`, `-` become `-`, trailing dots and spaces dropped.
- `planAnalysisFolder(runner, projectPath, branch): Promise<{path, state: 'new'|'ready'|'occupied'}>`: `ready` only if it is a git repo on that branch whose `worldline.rawfolder` is this project and `worldline.ready` is `true`.
- `createAnalysisFolder(adapter, projectPath, branch, runOptions): Promise<{ok, path, reason?}>`: clone the raw folder, check out the branch, install nested folders (from the raw folder; ones only the analysis has, from the address after repointing), set `origin` to the raw branch's upstream URL (else the raw folder), write `worldline.ready` last.

Add `worldline.rawfolder` and `worldline.ready` to the trust allowlist, with value checks.

- [ ] **Step 1:** Failing tests: raw folder untouched; new folder is on the branch with subjects installed and `origin` at the server; unsent raw saves are present; no-server case; occupied folder and two colliding names refused; `con` and trailing-dot names; cancel half-way gives `occupied` with the reason `An unfinished folder is in the way: <path>.`; non-ASCII and spaced project path.
- [ ] **Step 2:** Fail, implement, pass.
- [ ] **Step 3:** Commit `feat: open each analysis in its own folder`.

### Task 8: Get new raw data

**Files:** Modify `src/datalad/analysis-folder.js`; extend its test.

**Produces:** `getNewRawData(adapter, folder, runOptions): Promise<{ok, warnings, conflicts?}>`: `git fetch origin <raw>`, `git merge --no-edit origin/<raw>`, then `syncSubdatasets` and install new nested folders. Warns `<n> saves in your raw data folder are not sent yet, so they are not included.`

- [ ] **Step 1:** Failing tests: new raw file and new subject arrive; results survive; raw branch and server unchanged; the warning; a conflict leaves the existing merge state. (`finishMerge` here is allowed.)
- [ ] **Step 2:** Fail, implement, pass.
- [ ] **Step 3:** Commit `feat: bring new raw data into an analysis`.

### Task 9: Main process and Branches panel

**Files:** Modify `src/gui/main.js`, `src/gui/preload.js`, `src/gui/renderer/index.html`, `app.js`, `styles.css`; create `src/gui/renderer/analysis-view.js`; test `test/analysis-wiring.test.js`, `test/analysis-view.test.js`.

**Produces:**
- IPC, all with `requireAuthorizedRoot` and name validation: `analysis:info(path)`, `analysis:start(path, name)`, `analysis:mark(path, branch, on)`, `analysis:open(path, branch, runId)`, `analysis:getRaw(path, runId)`. `open` asks natively before creating (`Create <path>?`), and the trust recheck runs before any network step. Preload names: `analysisInfo`, `startAnalysis`, `markAnalysis`, `openAnalysis`, `getNewRawData`.
- `branchRows(info): {name, what, switchState: 'on'|'off'|'disabled', action: 'Open'|'Switch'|null}[]`

Panel: "New analysis" box pre-filled `analysis/` with "Start analysis"; a list of all branches with a switch "Analysis"; turning one off asks first; `git-annex` and `adjusted/*` are not listed; the merge pull-down omits analyses in the raw folder; after a switch, show `Others see this after Send.`

- [ ] **Step 1:** Failing tests for `branchRows` (raw disabled; analysis → Open; other → Switch) and for each handler's validation. Names are rendered with `textContent` or `escapeHtml`.
- [ ] **Step 2:** Fail, implement, pass.
- [ ] **Step 3:** Commit `feat: choose and start analyses under Branches`.

### Task 10: Two buttons and the tinted window

**Files:** Modify `analysis-view.js`, `index.html`, `app.js`, `styles.css`; test `test/analysis-view.test.js`, create `e2e/analysis.e2e.mjs`; extend `e2e/no-wide-pages.e2e.mjs`.

**Produces:** `describeView(info): {show: boolean, mode: 'raw'|'analysis', banner, saveLabel, choices: string[]}`. Banner: `You are working on raw data` / `You are working on analysis: <name>`.

- Card: buttons `Raw data` and `Analysis`; a pull-down under Analysis with the analyses and `New analysis…`. `Raw data` in an analysis folder opens the raw folder. "Get new raw data" shows only in an analysis folder.
- `document.body.dataset.view` sets the tint by overriding the colour variables in `:root` (analysis accent `#2f6f8f`); replace hard-coded browns that stay visible. Text stays readable (contrast at least 4.5:1).
- Banner is visible on every panel, including Tools. Save button area names the view.
- `show: false` (no analysis) changes nothing.

- [ ] **Step 1:** Failing unit tests for `describeView`; failing e2e: start an analysis, open it, tint and banner present, save a new file, go back, raw folder has no such file.
- [ ] **Step 2:** Fail, implement, pass; run `no-wide-pages` with a very long branch name.
- [ ] **Step 3:** Screenshot both views and show the user.
- [ ] **Step 4:** Commit `feat: always show whether you work on raw data or an analysis`.

### Task 11: Messages, documents, final checks

**Files:** Modify `src/gui/renderer/project-card.js` (`notSentText`), `SECURITY.md`, `docs/product/researcher-workflow.md`, `CHANGELOG.md`; test `test/not-sent-text.test.js`, `test/security-doc.test.js`.

- `notSentText(folders, {hasAnalyses})`: `derivatives` with analyses reads `Not sent: derivatives. It does not belong in the raw data. Everything else was sent.`
- SECURITY.md: the label as untrusted input, the new folders and `worldline.*` keys, the rules, and what is **not** covered (commands outside Worldline).

- [ ] **Step 1:** Failing tests, implement, pass.
- [ ] **Step 2:** Run `npm test`, `npm run test:e2e`; push; read the CI logs including the Windows job.
- [ ] **Step 3:** Run `ponytail:ponytail-audit` and `security-review`; handle or consciously decline findings.
- [ ] **Step 4:** Commit and open the PR. The user merges.

## Not in this plan

Repairing an existing dataset (removing `derivatives` from its raw data branch, bringing its analysis branch up to date, checking the results on its server) is a separate rehearsed step needing the user's approval.
