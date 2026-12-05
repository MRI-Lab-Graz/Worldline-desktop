# Run & record Tile Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:executing-plans to implement this plan task-by-task.

**Goal:** Run & record is its own tile in the tools column, with the form in the panel instead of a popup.

**Architecture:** Renderer only. The form moves from `#run-overlay` into a new tab panel; `wireTileGroup` handles it
like any tile. Main process, schema and adapter are untouched.

**Spec:** `docs/superpowers/specs/2026-12-05-run-record-tile-design.md`

## Global Constraints

- TDD; `npm test`. No new dependencies. Nothing may widen the window.
- Tile order: Files, Sync, History, Run & record, Health, Branches & Ignore.
- No change in `src/gui/main.js`, `src/datalad/`, `preload.js`.

## Review Focus

- A status refresh during a run must not re-enable the Run button.
- A command typed for project A is never shown or run for project B.
- Admin switch: the tile is hidden until capabilities say run is allowed (fail closed).
- Failed, declined or blocked (no git identity) run keeps the typed text.
- Smallest window (980 px): the panel does not widen the page (`e2e/no-wide-pages.e2e.mjs`).

---

### Task 1: Gating knows about a running run

**Files:** `src/gui/renderer/run-dialog.js`, `test/run-dialog.test.js`

**Produces:** `computeRunGating({ command, message, clean, busy })`; `busy: true` → `{ disabled: true, hint: '' }`.

- [ ] Failing test: `computeRunGating({ command: 'x', message: 'y', clean: false, busy: true })` equals `{ disabled: true, hint: '' }`
- [ ] Run `node --test test/run-dialog.test.js`: FAIL
- [ ] Implement, run: PASS

### Task 2: Tile and panel replace button and popup

**Files:** `src/gui/renderer/{index.html,app.js,styles.css}`, `test/{run-wiring,home-tools-layout,command-log-ui}.test.js`,
`e2e/{run,cancel}.e2e.mjs`, `e2e-walkthrough/a11y.walkthrough.mjs`

**Produces:** tile `#project-nav-tile-run` (`data-nav-target="run-record-section"`, `hidden` in the HTML), panel
`#run-record-section` containing `#run-form`; field, hint and submit ids unchanged. `#open-run`, `#run-cancel`,
`#run-overlay`, `runFocus`, `openRunDialog`, `closeRunDialog` are gone.

In `app.js`: `syncRunForm()` resets the form when `#command-project-path` differs from the project it was last used
for; called from `updateSaveButtonState`, from the form's `input` handler (before remembering) and first in `submit`
(changed project → nothing runs). `updateRunGating` passes `busy: state.pendingCommands.has('run') || state.switching ||
Boolean(state.pendingView)`. Submit: start the run, scroll `elements.runningCommands` into view, await; on `ok` reset
the form and refresh History.

- [ ] Rewrite `test/run-wiring.test.js` for the panel (tile order and `hidden`; form inside panel; no overlay;
      capabilities toggle `elements.projectNavTileRun.hidden`; `busy:`; `syncRunForm` in the three places; reset only
      after `result?.ok`). Add `run-record-section` to `home-tools-layout`; point `command-log-ui` at `identity-overlay`.
- [ ] `npm test`: FAIL for the missing tile
- [ ] Implement; `npm test`: PASS
- [ ] Update e2e: open the tile, no `#open-run`; text kept across tools and after a refused run; emptied after success
      and on project switch; button stays disabled during a run; admin switch hides the tile. Remove the dialog-focus
      walkthrough step.
- [ ] `node --test --test-concurrency=1 e2e/run.e2e.mjs e2e/cancel.e2e.mjs e2e/no-wide-pages.e2e.mjs`: PASS
- [ ] Commit (with spec and plan)

### Task 3: Docs

**Files:** `README.md`, `docs/tutorials/06-publication-freeze-release.md`, `scripts/docs-screenshots.mjs`,
`docs/_static/screenshots/10-run-and-record.png`

- [ ] Path becomes "Work on this project → Run & record"; regenerate screenshot 10 only; no changelog entry before a release (a test enforces it)
- [ ] Full `npm test`; commit
