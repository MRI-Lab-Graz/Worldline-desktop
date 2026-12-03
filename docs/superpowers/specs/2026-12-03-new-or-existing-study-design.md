# New project: start empty, or use a study folder you already have

**Why:** "New empty project" talked about "if it looks like BIDS" and silently converted an existing BIDS-like folder.
An ordinary study folder could not be converted at all.

**Goals:** three plain choices (new, existing folder, copy from server/website). Converting never saves the user's
files; they press Save. **Non-goals:** converting a folder that already uses Git; moving or copying files.
**Anti-goal:** forcing BIDS or nesting on ordinary studies.

## Approaches
1. Three choices (picked): conversion becomes visible and works for any study.
2. Only reword the hint: quick, but conversion stays hidden.

## Design
- New: location + name, optional "This will be a BIDS study" (writes dataset_description.json, unsaved).
- Existing: pick the study folder itself; the app says what it found (PRISM, BIDS = marker or sub-* folders,
  ordinary). Refused: missing, not a folder, empty, already has .git or .datalad. The trust question stays.
- While nothing of the user's is saved, opening nests nothing (nesting saves). The first Save nests all BIDS
  candidates; later Saves only new subject folders, as before.
