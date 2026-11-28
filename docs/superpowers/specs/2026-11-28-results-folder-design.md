# Raw data and analyses, kept apart

Status: approved 2026-11-28.

## Intent

A project has raw data on its main branch. Analysis results live on their own
branches and must **never** reach the raw data. Students and scientists have to
get at both, start new analyses, and always know which of the two they are
working on, without knowing Git.

Not only for BIDS or PRISM: any project may use this, and none is forced to.

Priorities: security, then usability, then disk space.

## Goals

- It is impossible to miss whether you work on raw data or on an analysis.
- No path through the app puts a result into the raw data.
- Starting a new analysis takes a name and one click.
- Works on Windows first.

## Non-goals

- Forcing a `derivatives` branch or any branch name.
- Sharing downloaded files between folders to save disk space.
- Protecting against commands run outside Worldline.
- Creating places on a server for new nested folders.
- Repairing existing datasets (a separate, rehearsed, approved step).

## Approaches (folders)

- **A. One folder, switch branches.** Less disk space. Result folders stay on
  disk after switching back and the next save puts them into the raw data
  (reproduced with plain DataLad on macOS, 2026-11-28).
- **B. One folder per branch. Chosen** for security, then usability.

## Approaches (which branch is an analysis)

- **By name** (`analysis/…`): simple, but existing branches do not fit.
- **List on the raw data branch:** puts non-data on it; edits clash.
- **A label inside each analysis branch. Chosen**, with `analysis/…` as the
  suggested name and a switch per branch in the app.

## What the user sees

Project card, once the project has at least one analysis:

```
 [ Raw data ]   [ Analysis: freesurfer  v ]
```

- Two big buttons; the chosen one is filled. Under "Analysis", a pull-down picks
  one analysis (only one is open at a time) and offers "New analysis…", which
  leads to the Branches panel.
- The **whole window** is tinted: the current brown for raw data, blue for any
  analysis. A line at the top names it in words ("You are working on analysis:
  freesurfer"), so colour is never the only sign. The Save area says it too.
- Projects without an analysis look as they do today.

Branches & Ignore panel:

- **New analysis:** a name box pre-filled with `analysis/` (any valid branch name
  is allowed) and "Start analysis". It starts from the current raw data, is
  marked automatically, and opens in its own folder.
- **Branch list:** every branch with a switch "Analysis". Analysis branches get
  **Open** instead of **Switch**. The raw data branch's switch is greyed out.
  Turning a switch off asks first.
- BIDS/PRISM projects: `derivatives` is the proposed name where one is offered.

## Folders

- Raw data stays in `<project>`. Each analysis has `<project>-<name>` next to it
  (`analysis/` dropped, characters Windows cannot use replaced).
- First open: the app says where it will create the folder and asks. An existing
  folder that is not this analysis of this project is never reused or changed.
- The folder is made from the raw data folder on this computer, then pointed at
  the address the raw data branch already uses (without a server, at the raw
  data folder). Nothing is sent without Send. It passes the same trust check as
  any download. Data files are fetched only on request.
- "Get new raw data" brings the raw data branch from that address into the
  analysis, nested folders included. Never the other way. Raw saves not yet sent
  are mentioned.

## The label

- A small readable file committed on the analysis branch. It names that branch
  and the raw data branch, and says in plain words: "Analysis results. Never
  merge this into <raw data branch>."
- It counts only if the branch it names is the branch it is on. A copy that ends
  up elsewhere (a merge outside the app, a branch made from an analysis) marks
  nothing.
- It is untrusted data: only valid branch names are accepted, size is limited,
  nothing in it is executed or shown as markup.
- The app reads it from branches already fetched from the server, without
  switching. Others see a new or changed switch after Send and Get updates.

## Rules the app enforces (projects with at least one analysis)

They hold for every way the app commits, merges or sends: Save, Run & record,
discarding, unlocking, merging and branch creation.

1. **History decides, not only the label.** A branch is never merged into the
   raw data if what it would bring in contains analysis work: any commit that
   added or changed a label. This covers renamed branches, branches made from an
   analysis, detours over other branches, and switches turned off.
2. The raw data folder never switches to an analysis branch, or to a branch with
   analysis history.
3. Raw data folder, BIDS/PRISM: Save refuses new or changed files under
   `derivatives/`; removing them is allowed, and untouched ones do not block
   other saves. Preparing or nesting the project never adds `derivatives/`.
4. Analysis folder: the raw data is **read-only**. No branch switching. Save refuses changing or deleting files
   that belong to the raw data as last fetched, and says to do that in the raw
   data folder. DataLad's own bookkeeping files are allowed.
5. Analysis folder: **nothing is saved inside a nested folder that comes from
   the raw data** (for example a subject folder). It has its own history, so a
   result saved there would be sent into the raw data. New nested folders made
   for results are fine.
6. Send from an analysis folder sends the analysis branch and its own result
   folders only, never a raw data nested folder.
7. If the app cannot tell what kind of folder or branch it is looking at, it
   refuses the save, merge or send and says why.

## Which branch is the raw data

The server's default branch; without a server, the branch the project is on when
the first analysis is made. Labels are only checked against it: one that names
another branch is refused. Other ordinary branches work in the raw data folder
as today, with the raw data tint.

## Switches

- Turning one on for the branch the raw data folder is on: refused until the
  folder is back on the raw data branch with nothing unsaved. Leftover result
  folders are named, never deleted.
- Turning one off removes the blue view. Rule 1 still blocks the merge. An
  existing folder for that branch refuses saves and says why.

## Messages

- A nested result folder the server has no place for is reported by name.
- A `derivatives` folder wrongly on the raw data branch is described as not
  belonging there, not as something to ask the server's keeper for.

## Constraints

- SECURITY.md describes the label, the new download and the rules.
- TDD, with real-DataLad tests for the two-folder round trip and each rule.
- Nothing makes the window scroll sideways.

## Choices made by the writer (open to change)

- The rules in their exact form, "Which branch is the raw data" and "Switches".
- Rule 3 starts only once an analysis exists.
- The buttons appear only once an analysis exists.
- All analyses share one colour.

## Left to the builder

- Label file name and format.
- How a switch writes the label to a branch that is not checked out.
- How a folder is recognised as an analysis folder (from Git, never from its
  name).
- How nested result folders are installed after download.
