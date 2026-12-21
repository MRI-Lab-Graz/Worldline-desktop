# Fewer repeated checks, and one blurred window for long waits

## Why

The app sometimes feels slow. One changed file sets off many checks. People also cannot
always tell that a step is still running.

## Measured (Mac, test study: 100 subject folders, tiny files, 21 December)

| Step                                       | Time        |
| ------------------------------------------ | ----------- |
| One "what has changed?" (`git status`)     | 0.45 s      |
| BIDS check (validator alone)               | 0.7 - 1.2 s |
| `datalad save` of one changed file         | 1.2 s       |

Reading the code, one Save of a BIDS study asks "what has changed?" about 10 times
(not counted in the running app). Windows and real data are not measured.

## Goals

- A Save asks "what has changed?" about 7 times instead of about 10.
- Window refreshes never pile up: at most one running and one waiting.
- A step the person has to wait for blurs the window after half a second.

## Not goals

- Remembering which subject changed (approach B, later).
- A faster BIDS/PRISM check or a faster `datalad save`.
- Anything that runs more programs at the same time.

## Must not happen

- Save or Send trusting a remembered or older answer.
- A list on screen that is older than the last change.
- A blur that cannot end, or that covers a question the app is asking.

## Approaches

| Approach                                   | Trade-off                                        |
| ------------------------------------------ | ------------------------------------------------ |
| **A. Ask less often** (chosen)             | Low risk, modest gain                            |
| B. Remember each subject's last answer     | Large gain; the file watcher can miss changes    |
| C. Check several subjects at once          | Rejected: too heavy for computers with few CPUs  |

A comes first. Time it again before deciding on B.

## Changes

### Ask less often

1. **One shared rule for window refreshes** (changed files and file list), replacing
   `createLatestWins`. If a refresh of this project is running, later requests share one
   follow-up that starts after it. So no caller gets an answer older than its request.
   A different project never waits for this one.
2. **After a Save**, the "files left behind" message uses that same refresh instead of
   asking on its own.
3. **After a passed check** (`keepForBadge` in `prism-gate.js`), compute the badge's
   fingerprint from the snapshot already taken, not from a second one. This is in the
   check's own file, so it must stay as strict: every existing comparison stays, and the
   stored fingerprint then describes exactly the state that was compared. Send still does
   its own look for unsaved changes.

The check before Save, the save itself and the check before Send stay as they are.

### Blurred window

Reuses the existing window (`global-busy-overlay`).

| Blurs after 0.5 s                               | Never blurs                        |
| ----------------------------------------------- | ---------------------------------- |
| Opening a project, switching branch or analysis | Downloads, freeing space           |
| Save, Send, Update, Merge                       | Run & record (shows its own output)|
|                                                 | Background checks and refreshes    |

- Steps that blur at once today (nesting, converting a folder, the BIDS/PRISM check
  before Save) keep doing so.
- **Stop** appears only when the step can be stopped, and stops only that step, not a
  download running beside it.
- The blur goes away when the app asks something (for example, name and email).
- Controls behind it cannot be used by keyboard either.
- Opening ends the blur once Save is usable; a slow file list keeps loading in view.

## How we know it works

- Tests first (`npm test`): the shared refresh rule, the half-second delay, one snapshot
  fewer in `keepForBadge`.
- An app test that a quick step never blurs and a slow one does.
- Time the 100-subject Save before and after.
- CI Windows job green. A hand test on a real Windows PC stays open.

## Left to the builder

Names, where the helper lives, and the exact words on the blurred window (plain, no
jargon).

## Result (measured in the app, 21 December, Mac, 100 subject folders)

| One Save                          | main  | this branch |
| --------------------------------- | ----- | ----------- |
| "What has changed?"               | 10    | 9           |
| Until Save is free, data fails    | 7.1 s | 7.1 s       |
| Until Save is free, data passes (check faked, 1 s) | 6.0 s | 6.0 s |

The goal of about 7 was not reached, and Save is not faster. The queue only merges three or
more overlapping requests, and the snapshot change (3 above) never runs here: with nested
subject folders a changed entry is a folder, so no snapshot is taken. For the same reason the
BIDS check runs a second time for the badge after every Save. That is not changed here.

## Changed after review

- Switching branches and merging blur without a Stop: stopped halfway, they leave the folder half changed.
- A blur without a Stop gives the window back after 30 seconds, so a hung drive cannot lock the app.
- After a command, nothing is refreshed for a project that was left meanwhile (also a flaw on main).
- A Save waits for one look after the commit, not two.
- No changelog entry yet: the repository allows none without a version number.
