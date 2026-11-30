# Command log (for advanced users)

**Why.** While a command runs the app shows one line, and the full output appears only at the end. People who know git and DataLad want to see what is happening, for example why a Save is slow.

**What.** Setup → Preferences → "Show command log (for advanced users)", off by default. A read-only panel under the running commands lists every program an action starts, its output as it arrives, and how long it took.

**Not.** Not a terminal: nothing can be typed or run. Nothing is written to disk. Background status checks are not listed. No copy or search buttons.

## Security
- Text only (never HTML); control and direction characters are removed.
- Passwords and tokens in addresses are masked, on whole lines only, so none slips through split across two chunks.
- Output of `git config` is never shown: it can hold access tokens.
- At most 500 lines per command and 2000 in the panel; long lines are cut and wrap.

## Approaches
- **Collect in the command runner, switched on per action with `AsyncLocalStorage` (chosen).** One place, covers the check before Save and the app's preparatory commands, no new dependency.
- Pass a log callback through every function: many edits, easy to miss one.
- A real terminal component: a new dependency, and typing would bypass the trust gate and the checks.

## Tasks
1. `src/datalad/command-log.js`, used by `process-runner.js`.
2. `main.js` sends batched lines on `command:log`; `preload.js` exposes `onCommandLog`.
3. Preference, panel and `renderer/command-log.js`.
4. SECURITY.md, browser test.
