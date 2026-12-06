# Any research folder: detect BIDS and PRISM by content — implementation plan

**Goal:** BIDS/PRISM are recognised from what the marker files say; every other folder is an ordinary project.

**Architecture:** `src/datalad/prism-gate.js` is the one place that judges a project (working folder and `HEAD`).
The gate, badge, project opening, analyses and the Create Project probe ask it.

**Tech stack:** Node built-ins, `node --test`, Electron e2e.

**Spec:** `docs/superpowers/specs/2026-12-05-any-data-detection-design.md`

## Global constraints

- Fail closed: a marker that exists but cannot be judged counts as qualifying; a git error saves nothing.
- BIDS: `dataset_description.json` object with non-empty string `BIDSVersion`.
- PRISM: BIDS, and `project.json` with non-empty string `PRISM.Version`, or object `TaskDefinitions`, or non-empty
  string `Metadata.SchemaVersion`.
- Windows first. No new dependencies. Nothing may scroll sideways.
- Docs positioning (README, Read the Docs, PRISM Studio link) is a separate PR.

## Review focus

- A marker deleted or emptied in the working folder after it was saved: still gated (Task 1).
- The first-PRISM save with either marker git-ignored, or a marker that cannot be read: no exemption (Task 1).
- `dataset_description.json` with a byte-order mark, as Windows editors write it: read normally (Task 1).
- Ticking "This is a BIDS study" when a `dataset_description.json` without `BIDSVersion` exists: the field is added,
  the rest kept (Task 3).
- Typing a different folder after ticking: the tick does not carry over (Task 4).

## Task 1: one judgement, used by gate, badge and check

**Files:** `src/datalad/prism-gate.js`, `test/study-detection.test.js` (new, real git), `test/prism-gate.test.js`,
`test/check-cache.test.js`, `test/save-keeps-verdict.test.js`

**Produces:**
- `folderStudy(folder) -> Promise<{ description, project, kind: null|'bids'|'prism' }>` (working files only;
  `undefined` = no file, `null` = cannot judge)
- `studyOf({ runner, projectPath }) -> Promise<{ kind, introducesPrism, version?, note? }>`, throws when git cannot
  answer
- `isStudyDescription(value) -> boolean` (object with non-empty `BIDSVersion`)
- Removes `isPrismProject`, `isBidsProject`, `isConversionSave`.

- [ ] Failing tests: every detection row; broken JSON, symlink, folder, oversize; byte-order mark; `HEAD` keeps the
  kind after delete/empty/rename; note for a description without `BIDSVersion`; `version` trimmed and cut at 20;
  git failure blocks; ordinary project saves with `saveAll: false` and never asks for the validator; introducing save
  exempt only for readable PRISM, refused when either marker is ignored.
- [ ] Run `node --test test/study-detection.test.js`: fails because `studyOf` is missing.
- [ ] Implement; adapt the old tests to real marker contents.
- [ ] Run the four test files: all pass. Commit.

## Task 2: analyses use the same judgement

**Files:** `src/datalad/analysis.js`, `test/analysis-raw-rules.test.js`, `test/analysis-send-real-annex.test.js`

- [ ] Failing tests: a lone `project.json` or `{}` description leaves `derivatives/` alone; real markers keep it out.
- [ ] `isDatasetProject(runner, repo)` = `studyOf(...).kind !== null`; a git error in the save/merge check refuses.
- [ ] Run both files. Commit.

## Task 3: adapter (opening, Create Project probe, marker)

**Files:** `src/datalad/adapter.js`, `test/adapter.test.js`, `test/convert-study-real.test.js`

- [ ] Failing tests: `detectProject().isBids` is false for `{}` and true for a saved-then-deleted description;
  `inspectBidsCandidate` says `plain` for subject folders alone or a lone `project.json`; `ensureBidsMarker` adds
  `BIDSVersion` to an object lacking it, leaves a qualifying or unreadable file byte-for-byte.
- [ ] `detectProject` uses `studyOf`, falling back to `folderStudy` if git cannot answer (display only).
- [ ] Run both files. Commit.

## Task 4: the page

**Files:** `src/gui/renderer/{index.html,app.js,project-path.js}`, `test/project-path.test.js`,
`e2e/use-study-folder.e2e.mjs`, `e2e/prism-gate.e2e.mjs`

- [ ] Failing tests: tick box `#create-project-found-bids` ("This is a BIDS study") shown only in existing mode for a
  `plain` folder with subject folders, unticked; only a tick writes the marker; found line names the subject folders;
  `#current-project-check-note` shows the note; PRISM badge reads `PRISM <version>`.
- [ ] Implement. Run unit tests and the two e2e files. Commit.

## Task 5: an ordinary project from start to end

**Files:** `test/any-data-real-annex.test.js` (new, uses `helpers-annex-part.js`)

- [ ] Real DataLad and git-annex: umlauts and spaces, binary file, lone `project.json`, `sub-…` folders; create,
  gate allows without validator, save ticked files only, branch, send to a folder copy, clone, download, free space;
  nothing nested, no marker written.
- [ ] Run it. A characterisation test: it may pass at once after Tasks 1-4; check it fails against `main`'s gate.

## Task 6: documents, full checks, PR

- [ ] `SECURITY.md`, `docs/product/researcher-workflow.md`, `docs/install.md` where they define PRISM/BIDS projects.
- [ ] `npm test`, `npm run test:e2e`; ponytail audit; security review; push; PR; read CI (Windows).
