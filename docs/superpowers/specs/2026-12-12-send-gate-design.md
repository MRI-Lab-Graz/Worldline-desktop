# Save locally always, send only valid data

Status: approved in chat 2026-12-12. Client gate first; a server-side hook is a later, separate step.

## Intent

Worldline is the link between a person's computer and the lab's DataLad server. In a BIDS or PRISM
project the server must only receive valid data. The person may still save invalid data on their own
computer, for example while working towards valid data.

## Goals

- **Save** never refuses because of the data check. It saves, runs the check, and says if the data is not ready to send.
- **Send** (`push`, `pushTags`) in a BIDS or PRISM project refuses unless the saved data passes the check.
- Ordinary projects (no BIDS/PRISM marker) are never checked (the app is for all datasets).

## Non-goals

- Server enforcement (`pre-receive` hook running the validator). Until it exists the gate is a quality aid,
  not a security control, and SECURITY.md says so.
- A "send anyway" button, or a draft branch on the server.
- Checking analysis folders (derivatives are not BIDS raw data; the analysis gate already guards Send there).

## Behaviour

**Which branch.** Send pushes only the branch that is checked out (the app refuses a project whose git
settings would push others, `assertPlainSendSettings`). Other local branches, valid or not, are never sent
and never checked. What is checked is that branch's saved state:

| Situation | Save | Send |
|---|---|---|
| Valid data | saves | sends |
| Invalid data | saves, warning "not ready to send" | refused, problems listed |
| Unsaved changes | saves | refused: "Save your changes first" (only saved data is sent, and checked) |
| Validator not installed / cannot run / report unreadable | saves, warning "not checked" | refused (fail closed) |
| On a side branch that is invalid | saves | refused; switching to a valid branch makes Send work |
| On a side branch that is valid | saves | sends that branch |
| Ordinary project, or analysis folder | saves | unchanged |

Only the newest saved state has to be valid. Earlier invalid saves stay in the history and are sent with it.

**Send always validates afresh.** The badge cache is not read (as with the Save gate today), so a stale
"valid" can never let a send through.

**Still blocked on Save** (unchanged): git cannot say what the project is; the first PRISM save while
`project.json` or `dataset_description.json` is ignored by git.

## Words

- Save warning, invalid: "Saved. Not ready to send yet: N problem(s) in your BIDS data. Fix them, save again, then send."
- Save warning, unchecked: "Saved. Your data could not be checked, so it cannot be sent yet."
- Send refusal, invalid: title "Not sent", "Your data doesn't pass the BIDS check yet (N problems). Fix them, save, and send again." with the problems listed.
- Send refusal, unsaved: "Save your changes first. Only saved changes are sent, and the check looks at what is saved."
- Send refusal, unchecked: "Couldn't check your data, so nothing was sent. Try again."
- Send refusal, validator missing: existing text ("needs a one-time install. Open Setup ...").
- PRISM instead of BIDS in the words when the project is PRISM.

## Risks

- Send is slower in BIDS/PRISM projects (a full validator run each time). Cache reuse can come later if it is too slow.
- A project with unsaved changes must be saved before sending. Accepted: fail closed beats a wrong verdict.
- SECURITY.md: the Save gate paragraph changes; Merge, Finish Merge and Update commits are now caught at Send.
