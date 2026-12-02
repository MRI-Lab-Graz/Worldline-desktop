# Changelog

Summarized from git history. Tags: v0.2.1, v0.3.0, v0.4.0, v0.5.0, v0.5.1, v0.5.2, v0.5.3, v0.5.4, v0.5.5, v0.6.0-beta.1, v0.6.0-beta.2, v0.6.0-beta.3 (pre-release), v0.6.1, v0.6.2, v0.6.3, v0.6.4, v0.6.5, v0.6.6, v0.6.7, v0.6.8, v0.6.9, v0.7.0, v0.8.0, v0.9.0.

## 0.9.0

Easier first steps, and an easier way back to an earlier version.

- **Fixed: a backup to a folder or drive now holds everything.** Participant folders were left out, while the app said your saves were sent. After updating, press **Send my saves** once to add them.
- **Save always works.** In a BIDS or PRISM project, Save no longer refuses when the data has problems. It saves, checks the data, and tells you "Not ready to send yet" if the data does not pass or could not be checked. (Three cases still save nothing: git cannot tell what the project is, the first PRISM save while git ignores one of its marker files, and pressing Stop during the check.)
- **Send needs valid data.** In a BIDS or PRISM project, Send is refused unless everything is saved and a fresh check passes. Deleting the project's marker file does not get around this. If the check cannot run (validator missing, no readable report, stopped, too slow), Send is refused too. Only the branch you are on is sent.
- **Buttons:** **Validate and save** in BIDS and PRISM projects. With a server connected, **Save and send** (checks once) and a second button that saves on this computer only. The Sync tab says which branch is sent and which stay on this computer.
- Merges and updates are not checked when they are made, but are now caught when you Send.
- **Save notes and shortcuts.** An optional **More notes** box under the save message, **Ctrl+S** (Cmd+S) saves, and recent projects are listed on the start screen.
- **How was this file made?** Each file in **Files** leads to the save that last changed it, with its recorded command and inputs if there is one. A marked version offers **Copy citation text**.
- **Before you publish** now also asks for a README and a license file in ordinary projects, and reminds you to look for personal data yourself.
- **History** shows the date and time of each save, and **Mark as version** is here now.
- **Tidier tabs.** File actions are always visible. Ignore rules are under **Setup → This project**. "Branches & Ignore" is now **Analyses**. **Run & record** is under a new last tab, **Advanced**.
- **Check Data Integrity** also covers nested folders and is now under **Setup → This project**; the Health tab is gone.
- The command log says why a send goes through every folder.
- **Fixed:** Save stays blocked while a save is running; the menu of the switch at the top can be clicked again; on Windows, **Mark** could mark a commit of git-annex's own that is never sent.
- **Fixed: a colleague can get a copy from your backup folder.** It used to stop with "Clone failed".
- **Never "synced" while something is only here.** The Sync tab, the status line and "Before you publish" name folders that the other end does not have.
- **Messages say what to do:** get updates first when someone else sent first; check the drive or share when it is not there; choose on the Save tab after a conflict. Where git-annex keeps both versions of a file itself (Windows), Get updates now names them instead of only saying it finished.
- **BIDS problems are easier to read**, and a file or folder that is not part of BIDS can be left out of the check with one button (`.bidsignore`). It is still saved and sent. Thumbs.db and Office lock files no longer stop a send, and lock files are no longer saved.
- **New PRISM study:** the app asks for authors and keywords, which PRISM needs before data can be sent.
- **PRISM validator updated** to 1.27.1. A study without session folders that holds only behavioural or structural data is no longer rejected with "No subjects found".
- **Validator updates no longer wait 3 days.** A new `prism-validator` release is installed at the next start; the packages it depends on still wait. The **Update now** button is gone, as there is nothing left to skip.
- **The project tabs are always visible**, with **Save** first. The "Work on this project" button is gone.
- **The switch at the top starts analyses.** It reads **Raw data | Derivatives** in BIDS and PRISM projects and **Original | Analysis** in other projects, and offers **New analysis…**.
- **Plain words** instead of Git words, and a status line without commit IDs.
- **History: Undo this change and Use this version.** Each file of a save has both buttons: the file as it was just before that save, or right after it. Press Save to keep the result. If the file is already the same, you are told that nothing was restored.
- **Saved files stay editable.** jamovi, Excel and other programs no longer say "permission denied" after a Save. Files saved with an earlier version stay read-only until you unlock them once. An editable file needs room for a second copy on most disks.
- **New project: one Kind of project choice**, ordinary, BIDS or PRISM. For an existing folder, BIDS and PRISM are recognised from what the files say, and the app asks before calling a folder BIDS.
- **OpenNeuro:** enter the dataset number and choose to only download, or to download and send your saves.
- **Before you publish:** a checklist and a guide to where you can publish.
- **A notice on first start** when a tool or the data checker is missing.
- **Fixed:** saving inside a nested folder that sits in another nested folder now records the new version in all of them (adjusted branches, as on Windows).

## 0.8.0

Easier to find your way: choosing data, Sync, Setup and Run & record.

- **Choose data starts with the kind of data.** Each modality unfolds where it is listed and shows what it holds. Lists start folded, their headings say how much there is and how much is ticked, and files that are already on your computer are shown too.
- **Sync asks the server what is new when you open it**, and turns green only after a check that worked with nothing waiting, unsent or unsaved. The tab is more compact.
- **Create Project offers a new project, an existing study folder, or a copy.** Using a study folder saves none of its files. Saved server addresses appear as icons.
- **Run & record has its own tile** in the tools on the left, with the form right there instead of a popup behind a button in History.
- **Setup is four groups you can fold**, and a group that needs something opens by itself.
- **A tidier project page:** "Work on this project" sits on top, the Save area is compact, the raw data/analysis colour stays on the navigation, and the command log is at the bottom.
- **Save and Send are faster** on projects with many nested folders, and the data check badge is remembered after a restart.
- **Fixed:** a branch switched outside the app while Save was looking for changes no longer receives that save.
- **Fixed:** the Windows installer installs DataLad 1.8.0, as the macOS one does. Linux shows the app icon on Fedora.
- **Lab server helper:** `worldline-ensure-subjects` no longer has a default folder. When you reinstall it, set your projects folder (see Server setup).
- **Citing the software:** the repository now carries citation details for GitHub and Zenodo.

## 0.7.0

Raw data and analyses, kept apart.

- **Raw data and Analysis** are two buttons at the top of BIDS and PRISM projects. Raw data stays on the main branch; each analysis has its own branch and its own folder, and its results never go into the raw data. **Get new raw data** brings later raw saves into an analysis. Other projects can start one with **New analysis…**.
- **The Files list follows the view.** Raw data hides `derivatives`; an analysis hides the raw subject folders until you switch on **Show raw data too**.
- **Switching back to an unchanged folder no longer checks it again.** Save still runs its own full check.
- **`derivatives` is never turned into a nested dataset.** In an analysis, changed raw data is not saved or sent. If a participant was removed, Save refuses until their folder is moved out.
- **"Update now" for the PRISM Validator works.** It installs the version you confirmed, and waits for a running data check first.
- **Sending is faster and clearer:** only nested folders with something new are sent, with "folder 40 of 122" while it runs and a count of saves not sent yet. A folder you removed from the project is never saved back.
- **Command log** (Setup, off by default) shows the commands the app runs, for advanced users.
- **Lab server helper:** team subjects stay writable for the group and use the project's branch. Reinstall `worldline-ensure-subjects` on the server to get this.

Known limits: removing an "analysis" mark stays on your computer; a removed subject folder renamed by hand is not recognised; Get new raw data needs git 2.38 or newer.

## Unreleased

Closed raw data (PRISM projects).

- **Closed raw data is protected.** When you close the raw data in PRISM Studio, Worldline no longer changes anything inside a subject folder (`sub-...`) of `rawdata/` or `sourcedata/`. This covers Save, new subject folders, and changes that Update, Merge or Finish Merge would bring in.
- **Still editable:** `project.json`, `CITATION.cff`, `dataset_description.json`, the README and `participants.*`.
- **The message you see:** "The raw data is closed. Reopen it in PRISM Studio to change subject data." To get out, reopen the raw data in PRISM Studio and save that change.
- **A Run in a closed project needs its outputs named**, so Worldline can check that results do not land in subject data.
- **Update of a closed project also looks at the folders directly inside it.**
- This is a safety net against accidents, not a lock: other programs are not stopped.

## 0.6.9

Subject folders: safer nesting. **Update if you use nested subject folders with a lab server:** in earlier versions, opening a project with the Open button could turn already-saved folders into nested datasets, and the next send could then empty them on the server.

- **New subject folders are nested when you save**, in nested and brand-new projects. A project whose subjects are ordinary folders stays that way.
- **Folders that are already saved are never turned into nested datasets**, neither when opening, creating or cloning a project nor with "Convert to subdataset". Converting them could make large files unreadable.
- **A send that would empty a folder on the server is refused**, naming the folder.
- **"Sent, but not everything"** names a nested folder that has no place on the server, instead of reporting the whole send as failed. The "not sent yet" line is refreshed after a send.
- **Save shows what it is doing:** looking for changes, checking your data, saving. The result of an earlier action is cleared.

## 0.6.8

A clearer "What changed" list.

- **BIDS and PRISM projects have no checkboxes any more.** All changes were always saved together there; the list now says so.
- **Files inside a ticked folder show as ticked.** Untick the folder to choose single files.
- **File names are shown in full.**

## 0.6.7

- **The window no longer scrolls sideways.** Long paths, commands, file names and messages wrap, everywhere in the app.

## 0.6.6

Windows: fixes for sending a downloaded project back.

- **Send my saves and Get updates work again after a download.** The app no longer says "No remote is connected yet" for a project that has one.
- **No more false "unsaved changes" for subject folders**, including right after a save. Real changes still show.
- **Long lines in result boxes wrap** instead of stretching the whole page sideways.

## 0.6.5

Speed: setting up subject folders no longer waits for DataLad.

- **Opening a project is faster.** The app no longer starts DataLad just to find out whether a folder is a project (about 240 ms down to 12 ms).
- **Automatic nesting of subject folders is about 3 to 4 times faster.** Subject folders are now set up with plain git and git-annex, which write the same files DataLad writes, and 4 folders are done at the same time. In a test with 16 subjects this went from about 52 s to under 20 s. The progress line shows "Nesting folders… (3 of 16)".
- **"Convert to subdataset" uses the same quick way.** Only a folder that already has its own `.git`, `.datalad` or `.gitattributes` still goes through DataLad.
- **Safer by design.** The quick way refuses links, names that leave the project and any setting other than `text2git`, and it asks the trust question again before it runs, like before. See [SECURITY.md](SECURITY.md).

## 0.6.4

- **Open a project from the command line.** `worldline /path/to/project` opens that project like a click in Latest Projects, so the trust prompt still applies. The app runs as one window: a second start (or a folder dropped on the Dock icon on macOS) hands its path to the running window.
- **Send my saves now sends nested subject datasets too.** Before, renamed or changed subject datasets stayed on your computer while the project's pointers to them were published, and a fresh clone found empty subject folders. The check before a push also covers the remotes of nested subjects.
- **Send my saves sets up the server folders of new subjects** with one fixed command over SSH (`worldline-ensure-subjects`). See [server setup](docs/server-setup.md); remotes you set on purpose are kept and symlinked subject folders are skipped.

## 0.6.3

- **Raw data stays off public hosts.** Send my saves (and sending a version tag) now refuses to send a project that tracks `sourcedata/` to GitHub, GitLab, GIN, Bitbucket, Codeberg, OpenNeuro or any web address, and says why. The internal lab server and local folders are unaffected. If the app cannot check where the project goes, nothing is sent. (This check used to live only in PRISM Studio.)
- **PRISM validator updated** to 1.26.1.

## 0.6.2

- **Windows install script fixed.** The 0.6.1 script could stop while unpacking the app ("Cannot find an overload for ExtractToDirectory") on Windows PowerShell with a newer archive module. It now unpacks with the plain .NET call, which works the same everywhere. The app itself is unchanged from 0.6.1. If the 0.6.1 script failed for you, run the new `windows-install.cmd` again.

## 0.6.1

The first stable 0.6 release. GitHub's "latest release" now points here, so the install links without a version number work again.

**New**
- **Browse a server's folders:** in Create project, Network Folder, type `ssh://server/folder` and press Browse to click through the folders on the server (it uses your own SSH login, key only, no password prompt). Folder names with umlauts and other scripts work, and on Windows the app never looks for `ssh` in the current folder.
- **Connection Favorites:** give a server address a name once in Setup and pick it by name in Create project.
- **OpenNeuro web page addresses:** if you paste the web address of a dataset, the app says so and suggests the repository address to use instead.
- **Delete this project** (Setup, Danger zone): type the project's name to confirm. The dialog counts what only exists on this computer, including inside nested datasets. It is only offered for folders on this computer's own disk, never for a network share or mounted server folder.

**Better**
- **Save panel:** the message box comes first and is larger; what changed (left) and the check result (right) sit side by side. Save is grayed out, with the reason, when there is nothing to save, and a **Refresh** button re-reads the changes.
- **Work on this project** is a full-width bar that stays visible as **Hide tools** while the tools are open.
- **Send my saves:** if the server's copy of a project has the branch open, the app now explains that your saves are safe and what to ask the server's owner, instead of a general failure message.
- **Files tab:** symbols instead of words with buttons on hover; **Unlock** is only offered for files that are still locked.
- **Linux:** the install script adds the app icon and no longer needs a manual FUSE 2 install on Fedora.

**Upgrade notes / known limits**
- Builds are not code-signed. Use the install scripts, not a double-click on a downloaded app.
- Windows has been tested less than macOS. The server folder browser needs a working SSH key login (on Windows the "OpenSSH Authentication Agent" service must be running if your key has a passphrase).
- If the app you installed has a name that starts with "DataLad", it is the old 0.5.5: install again with the script.

## 0.6.0-beta.3 (pre-release)

- **macOS install without Homebrew:** the script builds a private environment with its own Python 3.12, DataLad and git-annex (hash-locked packages, installed with the `uv` inside the app), so nothing can be missing and a broken Homebrew does not matter. The app looks there first. Needs macOS 15 or newer.
- Programs the app starts on macOS can now find git-annex even when the app was opened from Finder.

## 0.6.0-beta.2 (pre-release)

Fixes for the first beta, found by a tester on a Mac.

- **macOS script:** it counts DataLad and git-annex as installed only where the app looks for them (Homebrew, MacPorts), so the app always finds what the script installed. Before, a copy that only your Terminal could see (conda, pip) made the script say "already installed" while the app showed them missing.
- **Red number on Setup** when Python, DataLad or git-annex is missing, so you notice it without opening Setup.
- Install guide and README: the beta install command and a note that GitHub's "latest release" is still the old 0.5.5.

## 0.6.0-beta.1 (pre-release)

A beta for testers. It is a GitHub **pre-release**, so it never shows up as the latest version; the install links are tied to this tag. How to try it: [beta testing guide](docs/beta-testing.md).

**New**
- **Choose data** (BIDS projects): download or free up data by subject, session, modality, task and more, with the paired side files (such as `.json`) taken along. If something fails, the panel says why in plain words, and only choices that exist for what you already picked are offered.
- **Sync tab:** two clear actions, **Get updates** and **Send my saves**, each explained in one sentence. The same words are used everywhere in the app.
- **Does the source accept your changes?** The app asks when you add a remote, and you can change the answer later in **Setup**. If the source does not accept changes you get a calm message instead of a Publish that cannot work.
- **Remote settings live in Setup:** Add a Remote, Disconnect, and what is connected right now.
- **Validator:** BIDS errors are listed first so they cannot be cut off. The validity badge is green when the project is valid, and the last result is headed **Last action**.
- Tutorials and screenshots were refreshed, with the new logo.

**Safer**
- Getting or removing data refuses paths outside the project.
- **Delete without a safety check** is a separate action behind a typed word and a system confirmation, offered only after the normal safety check refused.

**Upgrade notes / known limits for this beta**
- Builds are not code-signed. Use the install scripts (links in the beta guide), not a double-click on a downloaded app.
- macOS: Apple silicon only. Windows and Linux have been tested less than macOS.
- Subject folders that are not set up on this computer do not appear in **Choose data**.
- **Choose data** downloads have only been tested with made-up data.
- The app can delete local copies (**Free up space**). Keep a copy of real data while this is a beta.
- The Linux AppImage is now named `Worldline-Desktop-<version>.AppImage` (it was `DataLad.Desktop-...`), and `linux-install.sh` expects that name.

## 0.5.5

Fixes for things that surfaced while walking through the tutorials with the real app. No upgrade notes.

- Fix: after switching branches on Windows, a real change could be left unticked in **Files To Save**, which left **Save** disabled. Until you tick or untick something yourself, every change is now ticked, new ones included; after that your choice is kept.
- Fix: **Merge** could run on the wrong branch, because the branch list refreshing after a save reset your choice in the picker. It now keeps what you picked.
- The **Merge** picker no longer offers git-annex's internal `adjusted/<branch>(unlocked)` branches (Windows).
- Tests: the update-notice walkthrough no longer depends on which DataLad is first on PATH, and the Windows test cleanup copes with read-only folders.


## 0.5.4

The app keeps its validator up to date, tells you when DataLad or git-annex have a newer version, and a few things that broke on Windows now work. **Releases change:** there is no `.dmg`, installer or portable `.exe` any more; install with the scripts.

**Upgrade notes**
- **Install with the scripts.** macOS: `install.sh`. Windows: `install.cmd` + `install.ps1` in one folder. Linux: the `.AppImage`. Builds are still not code-signed; the scripts check the app against a SHA-256 written into the script, and fetching with them avoids the Gatekeeper and SmartScreen warnings. There is no all-users (administrator) installer any more. To move from the old Windows installer, uninstall it in Windows Settings, then run `install.cmd`.
- The PRISM validator, when installed, updates itself a few seconds after start, only to releases at least 3 days old and only if the new one passes a self-check. DataLad and git-annex are only announced, with a **Skip this version** button; the app never installs them. Administrators can turn all of this off with `DATALAD_DESKTOP_DISABLE_UPDATE_CHECK=1` (see `SECURITY.md`).

- New projects start on `main` (before, a machine whose git default was `master`, such as many Windows setups, got `master`).
- Fix: **Get Data** with nothing selected did nothing useful with DataLad 1.6 ("Neither dataset nor target path(s) provided"); it now downloads everything in the project.
- Fix: **Publish** right after **Add a Remote** found no target on Windows. Add a Remote now sets the target on the base branch too.
- Fix: when a merge stops because the same file changed on both branches, the app now takes you back to the project page, where the "Merge in progress" box is. Before, you stayed in Tools and could not see it.
- Fix: History always shows the latest saves.
- Accessibility: results of actions are announced to screen readers, dialogs keep keyboard focus inside and give it back, the project title box has a name, and the brand colour reaches the 4.5:1 contrast for small text.
- Documentation: tutorial 03 (branches) is walked through by an automated test of the real app, like tutorials 00 and 01 (`npm run walkthrough`).

## 0.5.3

Easier everyday use: one Save for the whole project, "Show changes", and "Run & record". It also fixes a folder-trust question that appeared for every shared DataLad dataset, and the Windows installer fix from 0.5.2 (that tag was never published as a release, so it is included here).

**Upgrade notes**
- Save now always saves the whole project, nested datasets included. The nested-dataset picker and the "manual file paths" box are gone, and so is the Power User Console.
- **Run & record** runs a command you type, on your computer. The app shows the exact command and asks for your confirmation every time. An administrator can turn the feature off completely by setting the environment variable `DATALAD_DESKTOP_DISABLE_RUN=1` (see `SECURITY.md`).
- Electron is updated to 42.11.18, which fixes a security advisory in the browser engine the app is built on.

- **Run & record** (Tools → History): type a command with its inputs and outputs and a message, and DataLad saves the result together with the exact command, so anyone can repeat it. Needs a project with nothing unsaved. History shows what ran.
- **Show changes:** on Home, each changed file can show what changed (tables highlight changed cells; big files and binaries are summarized). **Compare with now** in Tools → History does the same for any saved version.
- **One Save for everything:** Save records changes in the project and in nested datasets, also when you start from a subfolder or select only a file inside a nested dataset, and stays fast with many nested datasets.
- Wording: the app says "save" and "saved version" everywhere; the header is slimmer once a project is open; the message box suggests a message from the selected files; the start screen offers "Continue with <last project>".
- Fix: git-annex's own `pre-push` hook (added by current git-annex) no longer triggers the "this folder wants to run code" question for every shared DataLad dataset. A changed or extra hook is still reported.
- Fix: the Windows installer no longer skips git-annex when its author publishes a new release; it downloads git-annex 10.20260901 from the DataLad mirror, the same pinned file the Windows install script uses.
- Documentation: screenshots in the Install guide and tutorials 00, 01 and 06; tutorial 06 describes Run & record.

## 0.5.2

A fix for the Windows installer, plus screenshots in the documentation.

- Fix: the Windows installer no longer skips git-annex when its author publishes a new release. It checked a hash pinned for a download address that always serves the newest version; it now downloads git-annex 10.20260901 from the DataLad mirror, the same pinned file the Windows install script uses.
- Documentation: the start screen, Setup, Files, Save Checkpoint and Time Machine are now shown with screenshots in the Install guide and tutorials 00, 01 and 06. `node scripts/docs-screenshots.mjs` regenerates them.

## 0.5.1

A macOS install script, and a fix so the app finds Homebrew-installed tools when started from Finder or the Dock.

- BIDS projects are now checked before every save, like PRISM projects: a folder with a `dataset_description.json` and no `project.json` is validated with the BIDS validator, which comes with the PRISM validator install (prism-validator 1.20.0). A BIDS check that cannot run blocks the save instead of passing it.
- Fix: the Save check for PRISM projects could not read the validator's report and stopped every save with "could not run"; it now reads the real report.
- macOS install script for Apple silicon: one Terminal command downloads the release zip, checks its SHA-256, installs the app to `~/Applications` (no Gatekeeper warning) and installs git-annex and DataLad with Homebrew when missing. See the Install guide.
- The app now also looks for git-annex and DataLad in `/opt/homebrew/bin`, `/usr/local/bin` and `/opt/local/bin`, so a launch from Finder or the Dock finds Homebrew-installed tools.

## 0.5.0

Science workflow features, PRISM validation, a Windows install without admin rights, and the results of an independent security review. Releases are still unsigned (see `SECURITY.md`); check downloads against `SHA256SUMS.txt`.

**Upgrade notes**
- A folder the app did not create now asks once before anything inside it can run (folder trust). Existing trust records are kept.
- Your own git hooks no longer run in projects opened in the app; only git-annex's stock hooks do.
- Publish now names its remote explicitly, which fixes Publish on Windows, where marked versions were never sent.

### Documentation

- **Read the Docs:** the install and first-launch material now lives in an Install guide at <https://datalad-desktop.readthedocs.io/> (Windows script install, macOS and Windows first-run warnings, your name and email, the folder trust question, PRISM projects, running from source, network shares); the README links to it. Tutorials 03–06 describe the real Merge buttons.

### PRISM projects

- A project with `project.json` in its root is a PRISM project and gets a PRISM badge. Save is allowed only when `prism-validator` reports the whole project valid; the save that adds `project.json` is exempt. If the validator crashes, times out, gives unreadable output or is missing, Save is blocked. The check runs in the main process, and the validated files are exactly what gets committed.
- Setup → PRISM Validator installs the validator into a private environment made by the bundled uv (pinned, SHA-256 verified). A failed or cancelled install leaves nothing half-built, and errors are shown in plain language.

### Windows install script

A second way to install on Windows that needs no administrator rights and no code-signing certificate. The NSIS installer is unchanged.

- **`install.cmd` + `install.ps1`** on the release page: downloads the unpacked app and checks its SHA-256 (written into that release's `install.ps1`), builds a private DataLad environment from the hash-locked requirements, adds it to the user PATH, installs Git and git-annex only when missing (pinned, checksum-verified), creates shortcuts. Upgrades roll back on failure; `uninstall.cmd` removes only what the script added. Design: `docs/superpowers/specs/2026-10-05-windows-install-script-design.md`.
- git-annex is pinned to a versioned file on DataLad's mirror, not the author's moving `current/` URL; a CI check reports when a pin no longer matches its file or a newer version exists.
- CI: `install-script-smoke.yml` (manual and release tags) runs `install.cmd` on a clean Windows runner, drives the installed app and uninstalls.

### Merge branches

- **Merge Into Current Branch** in Project Setup: pick a local branch and click **Merge**. Save your changes first. It does a fast-forward or a merge commit.
- When the same file changed on both branches, the merge stops in a **Merge in progress** banner: per file choose **Keep this branch's version**, **Keep X's version** or **I fixed it myself**, then **Finish Merge** (or **Cancel Merge**). Conflicts left by Update use the same banner.
- Installed subdatasets are moved to the merged version when that is a safe fast-forward of a checkout with no unsaved work; otherwise a notice says they were not moved.
- Merge, Finish Merge and Update commit without running the PRISM validator, so a merge in a PRISM project is not validated until the next Save.
- Refusals are in plain language: detached HEAD, a merge already open, unrelated histories, a new file in the way.

### Science workflow

Six additions for the normal cycle of collect, analyse, save, share and publish. The app stays a small, curated tool: anything else is still one terminal command away.

- **Free Up Space:** removes the local copy of downloaded data, only when another copy is confirmed (it never forces; DataLad's own check cannot be lowered by a dataset's settings). Get Data brings it back.
- **Versions:** *Mark As Version* in Time Machine gives a save point a permanent name to cite in a paper; version chips show in the history. Publish also sends the versions you marked (not tags that came from collaborators).
- **Check Data Integrity:** re-checks every downloaded file against its recorded checksum and lists damaged ones.
- **Recorded runs:** commits made by `datalad run` show a "recorded run" chip and, in Time Machine, the command, its inputs and outputs. Display only: nothing is re-run.
- **Progress:** the running strip shows "N of M files" for Get Data and Publish.
- **Add a Remote:** one flow for a second copy on a USB drive or network share (a new folder of its own), or an empty repository on GIN, GitHub or GitLab. It connects, publishes everything and makes the remote the branch's upstream.
- **Security** (see `SECURITY.md`): Add a Remote with a local path is trust-checked; remotes and versions are named, never paths or URLs; the `ext::` transport is off; URL passwords and tokens are hidden and refused in Add a Remote; a backup folder cannot be a whole drive or the home folder. A test now derives which commands write to a remote and fails if one escapes the trust re-check.
- Fixed: a version or remote name ending in a dot, a relative or unreadable backup folder, a half-made backup folder that blocked a retry, and the Stop button not covering the version push.

### Security hardening

Result of an independent security review (see `SECURITY.md` for what is protected and what is not).

- **Windows:** `git`/`datalad` are resolved to absolute paths from absolute `PATH` entries, so a program of the same name inside a dataset is never run.
- Every child process gets literal pathspecs (a file named `*` can no longer widen Discard/Restore) and `core.fsmonitor` forced off.
- **Folder trust:** opening a folder whose git config or hooks can run programs now asks first.
- **Trust before run:** a folder or local-path remote the app did not create runs nothing repository-controlled until you confirm it (native prompt: this folder, or everything inside it) or an administrator lists it in `trustedRoots`; a clone and Create Project over an existing folder always ask; the scanner is advice and change detection, not the gate. Existing trust records are kept; every other folder asks once.
- **Review round 4:** a push to a local-path remote runs that remote's own git hooks and config (git clears the app's environment overrides for the process it starts there), so a local remote is now judged like a repository you open: config allowlist plus every hook, except git-annex's exact stock hooks; `file://` URLs are read the way git reads them.
- **Review round 3:** git-annex's own hooks are checked by name in every place it can run them (work tree git dir, shared git dir, and the git dir of every local-path remote, again right before a push), and anything unreadable is a finding; git only uses repositories found as `.git`; create/clone targets and every text field must be text; a symlinked last path component no longer skips the location confirmation; included config files are judged; the trust dialog strips control characters.
- **Execution layer:** every git command uses only the stock git-annex hooks (a repository's own hooks never run; the app no longer runs your own hooks), and datalad ignores a dataset's reckless-clone setting.
- **Folder trust (reworked):** every nested repository is scanned (including ones missing from `.gitmodules` and deeper than three levels), annex/remote/datalad settings are matched against an exact allowlist, hitting a limit is reported as "not fully scanned", trust is remembered per finding and every open re-scans. The console and creating/cloning outside opened folders need a native confirmation. Minor: symlinked `info/exclude` is refused, `taskkill` is started by absolute path, the Program Files check matches a whole folder name.
- **Dataset procedures:** datalad never runs procedures a dataset ships in `.datalad/procedures` (adopting an existing BIDS dataset via Create Project used to run its `cfg_text2git`); folder trust reports them too.
- **Windows installer:** the DataLad environment is built by the bundled uv on its own Python; an existing system Python is never run with admin rights.
- Clone sources starting with `-` or using `ext::` are refused; branch checkout ends with `--`; `.gitignore` handlers confine their paths and refuse symlinks.
- Packaged builds no longer authorize the launch directory (it was `/` for apps started from Finder); only the app's own page can call IPC handlers; DevTools are off; the CSP forbids frames.
- Electron fuses locked (no run-as-node, `NODE_OPTIONS`, `--inspect`; ASAR integrity on); minimal macOS entitlements; only runtime sources are packaged.
- Windows installer: DataLad installs into a private, hash-locked environment; git-annex download is hash-verified; PowerShell by absolute path; no user-controlled `PATH`. Uninstall removes that environment instead of running `pip uninstall`.
- PRISM validator installs from a hash-locked, wheels-only requirements file (now pinned to 1.19.1) with uv config discovery off.
- Administrators can remove the command console (`DATALAD_DESKTOP_DISABLE_CONSOLE=1` or a system-level `policy.json`); the console's working directory is confined.
- Commands printing more than 256 MiB are stopped.
- CI/release: actions pinned by SHA, read-only default token, scoped signing secrets, releases labelled unsigned until a certificate exists, with `SHA256SUMS.txt` and a provenance attestation, verified gitleaks download, green `npm audit` gate.
- **Removed:** the duplicate GitLab release pipeline, the optional Rust adapter and the adapter-contract plumbing (Technical Details tab), the stale `latest.yml`/`builder-debug.yml`, a duplicate `escapeHtml`, and ~200 lines of unrelated `.gitignore`.

## 0.4.0

- **Git identity:** the app asks for your name and email on first launch (stored in the global git config), blocks Save, Create Project and Update until they are set, and lets you change them under Setup → Your Name and Email.
- Cancel long-running commands, with live activity shown while they run.
- Files tab lists one folder at a time and loads folders on expand; browsing no longer initializes git-annex in plain git repos (fixes a racy Get Data state).
- Windows installer: verifies the Git download, adds DataLad's Scripts folder to PATH, clearer diagnostics for silent failures.
- **Breaking:** removed the SSH / studies-server integration (server settings, studies listing, SSH password dialog, `createSibling`, studies-server publish). Network shares are used as plain folders instead.
- Security: bumped transitive dev dependencies to clear high-severity `npm audit` findings.
- Refactor: removed dead code (`src/index.js` barrel, unused stubs, duplicate spawn wrapper).
- Project header is set only after project type detection, avoiding spurious "unauthorized" errors.
- Security: `runCommand`, `listDatasets` and `ignoreOsNoiseFiles` are confined to authorized project folders (symlinks resolved).
- Added SECURITY.md.

## 0.2.x – 0.3.0

- Studies-server integration (since removed): remote studies listing, `createSibling`, SSH password management.
- Disconnect remote, unlock, BIDS auto-nesting, global busy overlay, repository lock recovery.
- Time Machine: per-file restore and discard of unsaved changes.
- OS noise files (e.g. `.DS_Store`) excluded from datasets.
- Linux builds; macOS hardened runtime plus opt-in signing/notarization.
- Console gating and filesystem path confinement enforced in the main process.

## 0.1.x

- Adapter hardening: `.gitmodules` path-traversal filter, flag-injection guards, recursive subdataset handling.
- MIT license added.
- Initial Electron GUI, Time Machine (commit browsing, branch-from-here), save/update/publish workflow, optional Rust adapter.
