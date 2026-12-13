# Workday blockers Implementation Plan

**Goal:** A scientist's ordinary day (save, back up to a folder or drive, share with a colleague, work together) works
and says the truth, on macOS first, then on Windows.

**Architecture:** Fix each problem where it starts. No new features beyond what a fix needs. Security settings stay as
they are (`safe.bareRepository=explicit`, trust gate, validation).

**Execution:** one task at a time in this session, test first, each re-run in the real app before the next.

## Global Constraints

- Priorities: security, then usability, then Windows first (CLAUDE.md).
- TDD: every change starts with a failing test.
- Plain words in every message. Nothing scrolls sideways.
- Branch `fix/workday-blockers`. The user merges.

## Root causes (found 2026-12-13, macOS)

| # | Symptom | Cause |
|---|---------|-------|
| 1 | Subject data never reaches a folder backup | Only the top folder gets a bare repository and a remote. `prepareSubjectRemotes` handles SSH favorites only. First connect ignores `notSent`; `#withNestedUnsent` skips folders without the remote, so Sync says "Everything is synced". |
| 2 | "Clone failed" from the app's own backup | DataLad's `configure_origins` runs git inside the bare source, which `safe.bareRepository=explicit` refuses. `datalad.install.inherit-local-origin=false` skips exactly that step (verified). |
| 3 | Rejected send / missing drive: generic error | `mapCommandError` knows neither. |
| 4 | Stray files block Send, in jargon | The gate shows the validator's line as it is; files git never sends also block. |
| 5a | New PRISM project can never be sent | The app writes no `Authors` or `Keywords`. |
| 5b | anat-only / beh-only PRISM: "No subjects found" | Upstream bug in prism-validator 1.26.1 and 1.27.0, studies without `ses-*` folders only: `_validate_subject` skips BIDS modality folders in a BIDS run before counting their subject. Fixed in prism-studio PR #404 (not released as of 2026-12-13). |
| 6 | Merge conflict: Sync tab says only "Get updates failed" | No message for the conflict outside the Save tab. |

---

### Task 1: The app can clone from its own folder backup

**Files:** `src/datalad/process-runner.js` (childEnv), `test/clone-from-folder-backup.test.js` (new, real datalad),
`test/process-runner.test.js`, `SECURITY.md`.

- [ ] Test: through `ProcessRunner`, `datalad install -r` from a bare backup holding a nested `sub-01` succeeds, and
      `git config safe.bareRepository` seen by children is still `explicit`.
- [ ] Set `DATALAD_INSTALL_INHERIT__LOCAL__ORIGIN=0` in `childEnv`.
- [ ] SECURITY.md: say why, and that the git setting is unchanged.

### Task 2: A folder backup gets the nested folders too

**Files:** `src/datalad/adapter.js` (`prepareSubjectRemotes`), `src/gui/main.js`, `src/gui/renderer/app.js`
(`connectAddRemote`), tests `test/subject-remotes-folder.test.js` (new, real datalad).

**Interfaces:** `prepareSubjectRemotes(projectPath, { remoteName, favorites, runSsh, trust })`. For a local remote that
is a prepared folder backup (bare + annex): for each installed nested dataset, shallowest first, make
`<folder>/<path>` a bare annex repository and add the remote. Result adds `folders: string[]` (the ones made).

- [ ] Test: after prepare + push, a fresh clone of the backup holds the subject file, byte for byte.
- [ ] Test refusals: a symlink at `<folder>/sub-01`, a non-empty foreign folder, a nested dataset named `hooks` or
      `objects` — nothing is written there, the folder is reported as not sent.
- [ ] `main.js`: `trustGate().require(folder, { kind: 'remote' })` before writing; `createdByApp` for each new one.
- [ ] `connectAddRemote` calls the same preparation before its first push.

### Task 3: Never say "sent" or "synced" when folders were left out

**Files:** `src/datalad/adapter.js` (`#withNestedUnsent`, `getProjectHealth`), `src/gui/renderer/app.js`,
`project-card.js`.

- [ ] Test: health of a project whose nested folder has no such remote reports `notThere: ['sub-01']`.
- [ ] Sync status shows "N folders are only on this computer" instead of "Everything is synced".
- [ ] First connect shows `notSentText` when the push returns `notSent`.

### Task 4: Plain words for a rejected send and a missing drive

**Files:** `src/datalad/errors.js`, `test/errors.test.js`.

- [ ] Rejected (behind): "Not sent: there are newer saves there. Press Get updates, then Send again."
- [ ] Folder remote missing: "The folder was not found. Is the drive plugged in, or the share connected?"
- [ ] Test strings come from a real `datalad push` / `update` run, not from memory.

### Task 5: Say where a merge conflict is solved

**Files:** `src/gui/renderer/app.js`.

- [ ] On `MERGE_CONFLICT` from Get updates: "You and someone else changed the same file. Choose which to keep on the
      Save tab."

### Task 6: Files that do not belong in BIDS

**Files:** `src/datalad/adapter.js` (`OS_NOISE_PATTERNS`), `src/datalad/prism-gate.js`, `src/gui/renderer/project-card.js`,
`app.js`, `main.js`.

- [ ] `~$*` (Office lock files) is never saved.
- [ ] A problem about a file git ignores (never sent) does not block Send.
- [ ] Show the path inside the project, and for NOT_INCLUDED: "is not part of the BIDS layout".
- [ ] A button "Leave out of the check" adds that one path to `.bidsignore`, and says the file is still saved and sent.

### Task 7: A new PRISM project can be sent

**Files:** `index.html`, `app.js`, `adapter.js` (`ensurePrismMarker`), `test/ensure-prism-marker.test.js`.

- [ ] Create form, PRISM only: Authors (filled from the git identity, editable) and Keywords (3 or more). Written to
      `dataset_description.json`; nothing is invented. Remove the `todo` on the real-validator test.

### Task 8: Small ones

- [ ] "1 files in this folder are" → singular.
- [ ] `.gitmodules` lists each nested subject twice (our entry plus DataLad's on save). Harmless to git; fix only if it
      stays a one-liner.

## Decisions for the user (not built without a yes)

1. **5b, the validator bug: no Worldline change.** Once a prism-validator release holds PR #404, bump the pin in
   `build/prism-requirements.txt` and `PRISM_MARKER_VERSION`, after testing on Windows. Until then behaviour-only and
   structural-only studies without sessions cannot be sent.
2. **A colleague pushing to a shared backup** is asked about each subject folder unless they pick "Trust everything
   inside this folder" at the first question. Changing that relaxes the trust gate.

## Not covered

Analysis result folders to a folder backup (still reported as not sent). SSH lab server, GitHub, GIN. Windows: the
user's VM, after this branch is green.
