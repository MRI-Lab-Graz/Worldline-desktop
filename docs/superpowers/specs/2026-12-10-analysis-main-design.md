# A main line for analyses

Status: approach B, single person, chosen 2026-12-10 to start. Builds on `2026-11-28-results-folder-design.md`.

## Intent

Follow the usual Git idea of one main line you merge into, without ever letting
results reach the raw data. `main` holds raw data. `analysis/main` holds finished
results. `analysis/X` is a side branch that can be brought into `analysis/main`.

## Goals

- One obvious place for finished results.
- Bringing an analysis in takes one choice and one click.
- No path puts a result into the raw data (unchanged).
- Works on Windows first (adjusted branches).

## Non-goals

- Merging anything into the raw data.
- Merging between two side analyses.
- Review or approval steps for teams (later, if wanted).

## Approaches

- **A. "Add to the main analysis" in the side analysis.** One click where the
  work is, but the app must change another folder, and conflicts show up in a
  folder the person is not looking at.
- **B. "Bring in an analysis…" in the main analysis (proposed).** Same pattern as
  "Get new raw data": the folder you are in changes, conflicts use the Merge
  banner. One step more: you go to the main analysis first.
- **C. Open the ordinary Merge list in analysis folders.** Least new screen,
  easy to merge in the wrong direction.

## What the user sees (approach B)

- The second top button (Analysis / Derivatives) opens the main analysis. Its
  menu lists the side analyses and "New analysis…".
- In the main analysis: "Bring in an analysis…" with a list. Names only
  analyses whose saves have been sent to the original folder; others are listed
  greyed out with "save and send it first".
- Both changed the same file: the Merge banner, "keep this version / that one".
- New side analyses start from `analysis/main` once it exists, so they build on
  finished results.

## How

- `analysis/main` is an ordinary analysis (own folder, own label). It is created
  the first time it is needed, from the raw branch.
- The branch is always `analysis/main`; BIDS and PRISM projects show it as
  "Main derivatives". This avoids the clash between a branch `derivatives` and a
  branch `derivatives/main`.
- The only merge allowed in an analysis folder: into `analysis/main`, from a
  branch with a valid analysis label. Everything else stays refused
  (`analysisRefusal` in `src/datalad/analysis.js`).
- **Label file:** every analysis carries `.worldline-analysis.json` with its own
  name, so a plain merge would conflict on it every time. The app keeps
  `analysis/main`'s label.
- An analysis that changed a raw file is refused. One that holds newer raw data
  brings it along.
- Large files: their content is fetched from the original folder after the merge.

## Constraints

- Security first: fail closed, existing raw-data guards unchanged.
- Existing analyses (made from `main`) can be brought in too.

## Progress

Done: `bringInAnalysis` in `src/datalad/analysis.js`, finishing a conflicted
bring-in, `test/analysis-main-real-git.test.js`.

To do:
1. Adjusted branches (Windows): refused for now. Real-annex test, then allow.
2. Large files: fetch content from the original folder after the merge.
3. Create `analysis/main` the first time it is needed; new analyses start from it.
4. Adapter command, trust gate and IPC.
5. Screen: top button opens the main analysis, "Bring in an analysis…", docs.
6. Security review before merge.

## Open questions

1. Several people on a server: review step wanted?
2. Is an existing branch called `analysis` common enough to need a rule?
