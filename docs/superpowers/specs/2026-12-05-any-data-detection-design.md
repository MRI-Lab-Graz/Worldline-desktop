# Any research folder: detect BIDS and PRISM by content

Date: 2026-12-05.

## Why

The app is for anyone who wants to track data. People without BIDS can use whatever they want: the whole folder is
tracked, with no automatic nesting and no checks. Today a file merely named `project.json` makes a project PRISM
(Save is gated), and any `sub-…` folder makes an adopted folder BIDS (a marker is written into it).

## Goals, non-goals, anti-goals

- Goals: BIDS/PRISM are recognised from what the files say; ordinary projects keep Save with tick boxes, branches,
  analyses, sync and run & record; non-BIDS behaviour is tested with real DataLad, on Windows too; the docs say
  "any research data", and that the app shines with BIDS and PRISM, with a link to PRISM Studio (separate PR).
- Non-goals: changing the validator, PRISM Studio, or what a BIDS/PRISM project gets today.
- Anti-goals: a real BIDS or PRISM project losing its check without anyone seeing it.

## Detection

Both files are in the project root.

| Kind | Needs |
|---|---|
| BIDS | `dataset_description.json` is a JSON object with a non-empty string `BIDSVersion` |
| PRISM | `project.json` has a non-empty string `PRISM.Version` (alone is enough), or, for older projects, BIDS as above and `project.json` has an object `TaskDefinitions` |
| ordinary | everything else |

Safety rules:

- A marker file that exists but cannot be judged (broken JSON, unreadable, annexed and not downloaded, not a plain
  file, implausibly large) counts as qualifying. Fail closed.
- A project whose files in `HEAD` qualify stays that kind, whatever the working folder says now. If git cannot answer,
  nothing is saved (as today).
- A readable `dataset_description.json` without `BIDSVersion`, never saved as BIDS: ordinary, and the project page says
  in one line why it is not checked.
- The PRISM badge shows `PRISM.Version` when present (as text, length-limited).
- The save that first makes a project PRISM stays exempt from the check, saves everything, and is refused while git
  ignores `project.json` or `dataset_description.json`.
- Changed on 2026-12-06 at the user's request: `PRISM.Version` alone makes a PRISM project, and the
  `Metadata.SchemaVersion` fallback is dropped.

One place decides (`src/datalad/prism-gate.js`); the Save gate, badge, nesting, analyses, Choose data and project
opening all use its answer.

## Create project from an existing folder

Subject folders alone no longer make a study BIDS. When `sub-…` folders are found without a qualifying
`dataset_description.json`, a tick box "This is a BIDS study" appears, unticked. Only a tick writes the marker.

## Ordinary projects

No automatic nesting, no data check, no BIDS-only panels. Tick boxes, branches, analyses, sync, run & record stay.
The protection that a project tracking `sourcedata/` is never sent to a public host stays for every project (privacy).

## Consequences accepted

- A project saved as BIDS/PRISM cannot be turned back into an ordinary one inside the app.
- Analyses of BIDS/PRISM projects are unchanged.

## Approaches

- **Tolerant content check with `PRISM.Version` first (picked).** Recognises new and existing PRISM projects.
- **Strictly PRISM's schema.** Rejected: projects PRISM Studio creates today lack `Sessions` and
  `Metadata.SchemaVersion`, so they would silently lose their check.
- **File names only (today).** Rejected: gates ordinary folders.

## Depends on

PRISM Studio will write `"PRISM": { "Version": "…" }` (and allow it in `project.schema.json`, which forbids unknown
properties). Before release: the pinned `prism-validator` (1.26.1) must accept a project with that block; if it does
not, the new validator release is pinned first.

## Tests

- Detection: every row of the tables, including the fail-closed cases, with real git.
- One journey of an ordinary project with real DataLad and git-annex, on Windows CI too: mixed files, umlauts and
  spaces, a lone `project.json`, `sub-…` folders; create, save, branch, send to a folder copy, clone, download, free
  space; nothing nested, nothing checked.
- Existing tests that use an empty `{}` as a BIDS marker get a real `BIDSVersion`.

## Follow along

`docs/product/researcher-workflow.md`, `SECURITY.md` (the gate's definition), `docs/install.md` where it explains PRISM
projects.
