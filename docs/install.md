# Install & first launch

Trying a pre-release (beta)? See the [beta testing guide](beta-testing.md).

## Recommended: install with a script

> **If the app you installed has a name that starts with "DataLad", it is the old version 0.5.5, from before the rename.** Install again with the script for your system. On macOS (Apple silicon):
>
> ```bash
> curl -fsSL https://github.com/MRI-Lab-Graz/Worldline-desktop/releases/latest/download/macos-install.sh | bash
> ```

The releases are not code-signed, so there is no installer to double-click. Instead a small script downloads the app,
checks it against a checksum written into the script itself, and sets everything up. You get no security warning.

1. Get the one file for your system (each link always points to the newest release):
   - **Windows:** [`windows-install.cmd`](https://github.com/MRI-Lab-Graz/Worldline-desktop/releases/latest/download/windows-install.cmd) (no admin rights; see
     [Windows: install with a script](#windows-install-with-a-script))
   - **macOS (Apple silicon):** [`macos-install.sh`](https://github.com/MRI-Lab-Graz/Worldline-desktop/releases/latest/download/macos-install.sh) (see
     [macOS: install with a script](#macos-install-with-a-script))
   - **Linux:** [`linux-install.sh`](https://github.com/MRI-Lab-Graz/Worldline-desktop/releases/latest/download/linux-install.sh) (see
     [Linux: install with a script](#linux-install-with-a-script))
2. Run it: double-click `windows-install.cmd`, or paste the one-liner from the section for your system.
3. Launch **Worldline Desktop** like any other app.

> **Windows script:** also checks for Git, DataLad and git-annex and installs any that are missing (this needs an
> internet connection during setup; every download's checksum is verified before it runs). If a download is blocked by
> your network, install the missing piece manually; the app's diagnostics screen tells you exactly what's still missing.
>
> **macOS script:** installs Python, DataLad and git-annex into a private folder, so nothing else has to be installed first and Homebrew is not used (macOS 15 or newer; see below).
>
> **Linux script:** installs the app only. To use DataLad-specific actions (Get on a file, Download all missing files, Get updates, Send my saves) on a project,
> Git, DataLad, and git-annex need to be installed on your system first; the script prints the command for your
> distribution (it never runs `sudo` itself). See [datalad.org](https://www.datalad.org/) for more. The app's
> diagnostics screen tells you what's missing.

**Any research folder works.** A project that is neither BIDS nor PRISM is saved as it is: you pick the files, nothing is checked and no folder is turned into a sub-dataset. The app tells the kinds apart by what two files in the project folder say.

**PRISM projects** (a BIDS project whose `project.json` names `PRISM.Version`; older PRISM projects are recognised by `TaskDefinitions` or `Metadata.SchemaVersion`) get a PRISM badge. The project card shows **✓ valid** or the number of problems, and in the Save area the **Is it valid?** box shows the result with a **Check again** button. Save always works: it saves, then checks with the
PRISM validator (which includes the BIDS check) and says "Not ready to send yet" if the project is not valid. Send is refused until everything is saved and a fresh check passes; the first save that adds
`project.json` is not checked. **BIDS projects** (a `dataset_description.json` that names a `BIDSVersion`) are checked
the same way after every save, with the BIDS validator. A marker file the app cannot read (damaged, or not downloaded yet) counts, and a project once saved as BIDS or PRISM stays one. Both come with the one validator install, so there is no extra install. Files that are annexed but not downloaded do not count as errors. The
validator installs privately from **Setup → Tools on this computer → PRISM Validator** (needs internet once). To remove it on macOS/Linux, delete `~/Library/Application Support/Worldline Desktop/env` (macOS) or `~/.config/Worldline Desktop/env` (Linux); Windows uninstall removes it automatically. Once installed, the validator updates itself in the background a few seconds after the app starts (a new validator release is installed at the next start, its dependencies only once they are at least 3 days old, and only if the new one passes a self-check; otherwise the old one stays). The app also shows a notice when DataLad or git-annex have a newer version, with a **Skip this version** button; it never installs those. Administrators can turn all update checks off (`WORLDLINE_DESKTOP_DISABLE_UPDATE_CHECK=1`, see SECURITY.md).

## First launch: your name and email

The first time you start the app it asks for your **name and email**. They are
stored with every save, so teammates can see who made which change.
You enter them once; you can change them any time under **Setup → You**.
Until they are set, Save is blocked (choose **Later** to look around first).

**Setup** also has a switch, **Show tips in the Save area** (on by default). It shows the step numbers, short explanations and a nudge when a save message is too vague. Turn it off once you know the routine: the validity check and the message box stay.

![The Setup panel showing the preferences, your name and email, the local environment check and the PRISM validator](_static/screenshots/01-setup.png)

## Opening a folder: the trust question

A folder the app did not create itself (one you open, clone or pick as a USB/share remote) can carry settings
and scripts that git or DataLad would run. So the first time you open one, the app shows what it found and
asks whether to trust it: **Trust this folder**, **Trust everything inside this folder** (handy for a lab share)
or **Cancel**. Nothing from the folder runs before you answer. It asks again only if something in the folder
changes. IT departments can pre-trust locations; see [SECURITY.md](https://github.com/MRI-Lab-Graz/Worldline-desktop/blob/main/SECURITY.md).

## macOS: install with a script

For Apple-silicon Macs, no administrator rights for the app, and no Gatekeeper warning (a file fetched with `curl`
is not quarantined). Open **Terminal** and paste:

```bash
curl -fsSL https://github.com/MRI-Lab-Graz/Worldline-desktop/releases/latest/download/macos-install.sh | bash
```

Prefer to read it first? Download `macos-install.sh` from the release page, then run `bash macos-install.sh`.

The script checks the app's SHA-256 against the value baked into it and installs the app to `~/Applications`. It then
builds a private environment in `~/Library/Application Support/Worldline Desktop` with its own Python 3.12, DataLad and
git-annex (hash-locked packages, installed with the `uv` inside the app; this needs internet and macOS 15 or newer).
Nothing from Homebrew, conda or Apple's Python is used, and the app looks there first, so a broken copy elsewhere on
your Mac cannot get in the way. Run the script again any time to update or repair. The log is
`~/Library/Logs/Worldline Desktop/install.log`. Intel Macs have no prebuilt app; run it
[from source](#advanced-install-from-source).

To uninstall: `rm -rf "$HOME/Applications/Worldline Desktop.app" "$HOME/Library/Application Support/Worldline Desktop/datalad-env" "$HOME/Library/Application Support/Worldline Desktop/python"` (your projects and settings stay).

## Linux: install with a script

For 64-bit Intel/AMD computers, no administrator rights. Open a terminal and paste:

```bash
curl -fsSL https://github.com/MRI-Lab-Graz/Worldline-desktop/releases/latest/download/linux-install.sh | bash
```

The script checks the AppImage's SHA-256 against the value baked into it, saves it as `~/Applications/Worldline-Desktop.AppImage`
and adds an entry to your application menu. It does not install Git, git-annex or DataLad: it lists what is missing and
the command for your package manager. AppImages need FUSE (`libfuse2` on Debian/Ubuntu, `fuse-libs` on Fedora); without it the app still starts, just slower, and the script tells you
how to fix it. It also installs the app icon. Run it again any time to update. To uninstall, delete `~/Applications/Worldline-Desktop.AppImage` and
`~/.local/share/applications/worldline-desktop.desktop`.

## Windows: install with a script

For one user, without administrator rights. From the release page download `windows-install.cmd` (one file) and double-click it. It:

1. downloads the app and refuses to continue unless its SHA-256 matches the one written into the file itself;
2. puts DataLad in its own private environment next to the app (hash-locked packages and its own Python; a
   Python you installed is never run) and adds that environment to **your** user PATH;
3. installs Git and git-annex only when they are missing, from pinned, checksum-verified downloads. If Git is
   installed for all users (in Program Files), git-annex needs an administrator once; the script says so;
4. adds Start-menu and desktop shortcuts.

Everything lands in `%LOCALAPPDATA%\Worldline Desktop`; the log is `Worldline Desktop install.log` next to that
folder. Start the app from the shortcut, not from a terminal that was already open, so it sees the new PATH.

From a clone of the repository, run `scripts\windows\windows-install.cmd` instead: that copy has no release pinned, so it
installs the latest release and takes the zip's SHA-256 from that release's `SHA256SUMS.txt`. The copy from the
release page is stricter, because its hash is written into the script itself.

To upgrade, run `windows-install.cmd` from a newer release: the old version is put back if the new one fails. Each release ships a tested pair of DataLad and git-annex, so this also brings DataLad and an older git-annex up to the tested versions; a newer git-annex of yours is left alone. To remove it,
run `%LOCALAPPDATA%\Worldline Desktop\uninstall.cmd`: it removes the app, its environment, the shortcuts and the PATH
entry, and leaves Python, Git and git-annex alone. Your projects and the app's settings are not touched.

## Advanced: install from source

This path is for contributors and advanced users who want to run the app
from the source code instead of a script install.

**Prerequisites:**

- Git
- Node.js 20+ (with npm)
- Python 3.9+
- DataLad
- git-annex

**Clone and run:**

```bash
git clone https://github.com/MRI-Lab-Graz/Worldline-desktop.git
cd Worldline-desktop
npm install
node scripts/fetch-uv.mjs x86_64-pc-windows-msvc
npm start
```

The `fetch-uv` line downloads the helper that installs and updates the PRISM Validator (it is not stored in
git). Run it once per copy of the repository, and again after `scripts/fetch-uv.mjs` changes. On a Mac with
Apple silicon end the line with `aarch64-apple-darwin`, on Linux with `x86_64-unknown-linux-gnu`.

These commands work the same in PowerShell, cmd, or a Unix shell — there's nothing macOS/Linux-specific
about running from source.

**Windows notes:**

- Install Python from [python.org](https://www.python.org/) and make sure the **py launcher** option is
  checked. The app looks for `py -3`, then `python`, then `python3`, so the standard Windows Python install
  is detected automatically.
- Install DataLad and git-annex using the Windows installers linked from
  [datalad.org](https://www.datalad.org/) — after installing, open a new terminal so the updated `PATH`
  is picked up before running `npm start`.
- Every push to this repo runs `npm ci`, `npm test`, and a packaging smoke build on `windows-latest` in CI
  (see `.github/workflows/smoke-cross-platform.yml`), so the source install path is continuously checked on
  Windows, not just macOS.

**Run the test suite:**

```bash
npm test
```

On Windows the tests that use a real git-annex are slow (git-annex always works on adjusted branches there, and
every commit takes about a second), so `npm test` can take hours. For everyday work run the rest in minutes with
`npm run test:fast`, and the slow ones in slices with `npm run test:annex` (for example
`npm run test:annex 1/8`; CI runs the eight slices in parallel).

**Build the app yourself** (the unpacked app goes to `dist/`):

```bash
npm run package:mac     # macOS
npm run package:win     # Windows
```

## Working with a network share

Department network shares can be used like any other folder: choose
**Create Project → Copy a project from a server or website → Network Folder** and enter a
UNC path (`\\server\share\dataset`), an `smb://` URL, or a mounted share.
No SSH or server setup is involved.

## A study folder you already have

**Create Project → Use a study folder I already have**, pick the folder, and press **Set Up This Folder**. The app
says what it found (a BIDS study, a PRISM study or an ordinary folder) and asks whether you trust the folder. For an
ordinary folder with `sub-…` folders you can tick **This is a BIDS study**; only then is it treated as one. Your
files stay where they are, and nothing of yours is saved until you press **Save**. A folder that already uses Git or
DataLad is not converted: open it under **Open Project**. Keep a backup of a study that exists only once.

## Working with a server over SSH

If your lab keeps its projects on a server you log in to with SSH, type the address in
**Create Project → Copy a project from a server or website → Network Folder** (the hint is under
**Server with an SSH login (advanced)**), for example
`ssh://lab-server/data/projects/`, and press **Browse** to click through the
folders on the server. The app uses your own SSH login; it never asks for a password, so key login
must already work (try `ssh your-server` in a terminal first). On Windows, if your key has a
passphrase, the "OpenSSH Authentication Agent" service must be running.

To avoid typing the address every time, name it once in **Setup → You → Connection favorites** (see **Server with an SSH login (advanced)** there). In
Create Project it then appears as an icon above the address field (servers and folders under
**Network Folder**, web addresses under **Remote URL**). Click it to fill in the address.

![Setup, Connection Favorites: a named server address](_static/screenshots/14-connection-favorites.png)
