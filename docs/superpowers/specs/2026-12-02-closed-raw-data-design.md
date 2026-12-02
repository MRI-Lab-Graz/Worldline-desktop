# Closed raw data (PRISM) — design

Status: proposed, 2026-12-02. Size: small change. Builds on `analysisRefusal` (branch `feat/analysis-branches`, PR #130).

## Why

A PRISM project has two phases. While the raw data is **open**, subject data is added and changed. When all data is in, the
user **closes** it in PRISM Studio, which writes `RawData.Status: "closed"` into `project.json`. From then on only
derivatives are worked on, with the raw data. PRISM does not lock files and its Studio routes are not all guarded, so this
app is the backstop: once closed, subject data must not change by accident. (Handoff from PRISM, 2026-12-02.)

## Goals

- When the project is closed, no app command changes a file inside `rawdata/sub-*` or `sourcedata/sub-*`: not saved changes,
  not unsaved ones, not a new subject folder, not incoming changes from an Update or Merge.
- Everything else stays editable and saves as usual: `project.json`, `CITATION.cff`, `dataset_description.json`, README,
  `participants.*`, other project-level files.
- The refusal says why in plain words and how to get out: "The raw data is closed. Reopen it in PRISM Studio to change subject data."
- A banner shows that the raw data is closed.

## Non-goals (later)

- The `rawdata-v<Version>` tag, showing `Exclusions`/`Version`, derivatives recording the version, a Send guard.
- Locking files on disk (unreliable on Windows), git hooks (conflict with the trust gate), stopping other programs.
- Treating this as a security wall: `project.json` stays editable, so a hand edit can reopen. It is a safety net against accidents.

## Approaches considered

- **A. A new refusal in the gate every command already passes (chosen).** One more check in `analysisRefusal`; reuses the
  existing "what would this command change" machinery; same on Windows and Mac.
- B. A git hook: also stops other tools, but is not cloned, is code git runs by itself (trust gate), and `--no-verify` skips it. Rejected.
- C. File locks on disk: fragile on Windows (adjusted branches keep files unlocked). Rejected.

## Decisions (the user's, 2026-12-02)

- Locked: everything inside `sub-*` folders of `rawdata/` **and** `sourcedata/`. Editable: `participants.*` and all metadata.
- Refuse in the app (A); later items wait.

## My calls (to correct)

- "Closed" is read from the **last saved** `project.json` (HEAD), so an unsaved edit cannot quietly unlock the data. Reopening means saving that change, which is allowed (it only touches metadata).
- Only the exact value `"closed"` closes; a missing, unreadable or unparsable `project.json` means open (PRISM's rule, so both tools agree).
- Sidecar `.json` files inside `sub-*` are locked with the subject data; project-level sidecars (`task-*.json` at the top of `rawdata/`) are not.
- The banner reuses the existing top banner; the exact wording and colour are left to the builder, within the usual layout rule (no sideways scrolling).

## Left to the builder

- Where the check sits in the chain, and which commands it covers (every command that can write into the working tree or bring in commits).
- Reading `project.json` from HEAD safely (size limit, JSON only, no execution), and what a project with no commit yet does (open).
- Tests first (repo rule): unit tests with the fake runner, real-annex tests that include an adjusted branch (Windows), and one e2e for the banner.
