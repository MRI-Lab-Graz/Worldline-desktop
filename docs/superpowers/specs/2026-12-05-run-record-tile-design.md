# Run & record gets its own tile

Date: 2026-12-05. Changes the entry point decided in `2026-10-13-run-popup-design.md`; everything about how a run
works stays as written there.

## Why

Run & record makes a new save; History is for looking back. The button is misplaced there.

## Goals, non-goals, anti-goals

- Goal: Run & record is a tile in the left column of the tools, with its form directly in the panel.
- Non-goals: re-running, saved commands, a script picker, a list of past runs in the panel.
- Anti-goals: any weaker check before a run; a command typed for one project left in the form for another.

## Approaches

- **A. Form in the panel (picked).** One click fewer, typed text survives a look at Files; the popup is removed.
- **B. Panel with a button opening the same popup.** Smaller change, but a nearly empty panel and an extra click.

## Behaviour

- Order: Files, Sync, History, **Run & record**, Health, Branches & Ignore.
- The panel has the heading, the current explanation text, Command, Inputs, Outputs, Message, the hint and the
  **Run & record** button. No Cancel button, popup, focus trap or Escape handling. History loses its button.
- Typed values stay while switching tools. The form is emptied after a successful run and when the active project
  changes. After a failed or declined run it keeps what was typed.
- Pressing Run shows the running strip (progress, Cancel) in view, as today. The panel stays open; History is
  refreshed.
- The button stays disabled for an empty form or unsaved changes, with the same hints, and follows the live status.
  It cannot start a second run while one is running.
- Administrator switch (`runDisabled`): the tile is hidden. The main process still refuses.

## Unchanged (security)

Request validation, the native confirmation showing project and exact command, folder trust, the identity guard,
the check that the view still holds, and the raw-data warning after a run.

## Follow along

Tests (`test/run-wiring.test.js`, `e2e/run.e2e.mjs`, `e2e/cancel.e2e.mjs`, the dialog-focus accessibility step,
which no longer applies), `README.md`, tutorial 06 and its screenshot, `scripts/docs-screenshots.mjs`.
The tile column and the panel must not make the window scroll sideways.
