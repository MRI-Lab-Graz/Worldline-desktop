# Researcher Workflow (MVP)

## Primary user story

A researcher opens Worldline Desktop and selects one of their projects. They review changes, write a commit message, and commit work. Sometimes they create a branch. If file content is missing, they click **Get** on a file or folder (or **Get all not-downloaded**). If they need changes from others, they click **Get updates** (called Update). When done, they click **Send my saves** (called Publish).

## UX rules

1. Keep the product center on the project, not the filesystem.
2. Keep one active project at a time.
3. Preserve familiar, standard commit/history/branch workflows (this app is standalone and independent of GitHub Desktop — see `docs/roadmap.md` Phase 6 — "standard" here means conventional Git UX, not GitHub Desktop parity).
4. Show DataLad controls only for DataLad-enabled projects.
5. Keep Git-only projects uncluttered by DataLad-specific UI.
6. Keep language researcher-friendly; avoid annex/sibling internals unless required for recovery.
7. Treat project status as live, not something the user must request: the working-tree view should reflect disk state automatically while a project is open, not only after an explicit refresh click.
8. Do not build a terminal into the app: power users have the terminal. Saves they make there, including recorded `datalad run` commands, show up in the History tab like any other save.

## Project classification in UI

The project card says in plain words what the project check found. DataLad is the normal case and gets no badge; only a plain **Git** folder (no data on demand) or an unknown one does.

Any folder of research data can be a project. A project is one of three kinds and shows only one: an ordinary (flat) project has no extra badge, a BIDS dataset (its `dataset_description.json` names a `BIDSVersion`) gets a **BIDS** badge, and a PRISM project (its `project.json` names `PRISM.Version`) gets only a **PRISM** badge, never both. The badge shows **✓ valid** or the number of problems; Save always works; Send in a BIDS or PRISM project only goes through when everything is saved and the validator reports the whole project valid.

**Create project → Start a new, empty project** asks the same question once, under **Kind of project**: **Ordinary folder** (the default), **BIDS study** or **PRISM study**. BIDS writes a `dataset_description.json`; PRISM writes that and a small `project.json` (the shape PRISM Studio writes, with the PRISM version the app ships), so the new project shows its badge right away. Existing files are never overwritten. The first Save of a new PRISM project is not checked yet; from the second Save on it is, and without the PRISM validator the app says to install it under Setup. The app writes only what it knows, so before the second Save open the project in PRISM Studio to add authors and keywords (PRISM requires them in `dataset_description.json`).

## Download only what you need

Large projects do not have to be downloaded as a whole. In the **Files** tab, open **Choose data** (it appears for BIDS projects). Tick what you need, then press **Download selected**:

- **Choose in steps:** every list starts folded, and its heading says how much is ticked. Tick subjects and sessions if you only want some, then a **modality** (anat, func, survey ...; BIDS and PRISM alike). Every modality can be unfolded where it stands to show what it holds, for example "rs · bold", "rs · sbref" and "rs · physio", ticked or not. Ticking the modality takes all of it; tick single recordings to take only those, untick what you do not want, or use **All** and **None**. Physio recordings kept in a `physio` folder are listed under func when the project has func data. If the project has runs, **Run** lets you take only some; it leaves recordings without a run as they are. The lists only offer what exists for your other ticks.
- **You see all the data.** Some small files are stored with the project itself and are always on your computer. In a modality's list they appear as a plain line, for example "rs · physio · already on your computer", with nothing to tick. They are never downloaded or removed from here.
- **Nothing ticked means nothing is downloaded.** The panel always shows how many files and how much space your choice takes before you press anything.
- **Matching small files come along.** The side files that belong to a download (the .json next to an image, the events table of a task, bvec/bval files) and the project-wide files (participants.tsv, dataset_description.json) are fetched automatically, if they are stored separately. Files whose names have no `key-value` parts (for example data.csv) do not pull in other files of their own folder (participants.tsv and dataset_description.json still come along when downloading).
- **Download vs. Free up space:** Download copies the chosen files onto this computer. **Free up space** removes your local copy of the chosen files again; the files stay listed and you can download them later. It removes only the files you chose and the files with the same name (for example the .json next to an image) and the matching events file (for example the _events.tsv next to a chosen _bold file); it does not remove participants.tsv or dataset_description.json. It only removes a file when another copy is confirmed (your remote or backup).
- **"Delete without a safety check"** only appears after Free up space was refused for safety, because no other copy could be confirmed. It asks you to type `delete`. If you go on, the data can be **lost for good**. Send my saves first if you are not sure.
- **Get all not-downloaded** and **Free up space (all)** in the Files tab header do the same for the whole project and only show when they can do something.
- **When something fails, the panel says why.** The note under the buttons gives the reason in plain words (for example that the data source is not set up on this computer yet, or that you do not have access), so you do not have to look for it further down.
- **Empty panel:** if no downloadable files were found, the panel says so in one sentence and the buttons stay off. This can also mean the project was copied without its sub-datasets (see the limitation below).

Known limitation: subject folders that are not set up on this computer yet (a project copied without its sub-datasets) do not appear in the panel, and the panel then cannot tell you they exist. To set them up, either create the project again with **Based on a remote dataset** (this installs the sub-datasets too), or run `datalad get -n -r .` in a terminal inside the project folder (it installs the sub-datasets without downloading any file content). Then press Refresh Files.

## Raw data and analyses

Keep what was measured apart from what you computed from it. This is optional. BIDS and PRISM projects always show the **Raw data** and **Derivatives** buttons at the top, next to the version. Any other (flat) project shows **Original** and **Analysis** instead, once it has an analysis: its main branch is the original, so Worldline does not need to know which folder holds raw data. Any other project shows one line on the project card with **New analysis…**, and otherwise looks as before until it has an analysis.

- **Start an analysis** in the **Branches & Ignore** tab: type a name and press **Start analysis**. For BIDS and PRISM projects the name `derivatives` is proposed. The analysis opens in its own folder next to the project.
- **Always know where you are.** A line at the top says "You are working on raw data" or "You are working on derivatives: …" (flat projects: "the original" and "analysis: …"), the window has a different colour for each, and the Save button area says where the save goes.
- **Switch** with those two buttons. The colour changes as you click; Save and Send wait until the folder is open. With one analysis a click opens it; with several you choose from a list. Inside an analysis, the second button (**Derivatives** or **Analysis**) also offers **New analysis…**.
- **`derivatives` is never made into a nested dataset**, in any project.
- **In an analysis the raw data is for reading.** Worldline does not save or send changes to it. Results never go into the raw data.
- **New raw data** arrives in an analysis with **Get new raw data** (Branches & Ignore tab). If a file changed on both sides, only the raw data's version can be kept.
- **Send my saves** sends the branch that is open, so send each analysis from its own folder.
- If a participant was removed from the raw data, move that folder out of the analysis folder; until then Save refuses.

### When the raw data is closed (PRISM)

When you close the raw data in PRISM Studio, Worldline protects it: no command changes a file inside a subject folder (`sub-...`) of `rawdata/` or `sourcedata/`. That covers saving, adding a new subject, Update, Merge and Finish Merge when they would bring in changes to subject data. Names above the subjects (for example `rawdata` itself) and patterns such as `*` that could reach them are refused too, because they could reach subject data.

- You see: "The raw data is closed. Reopen it in PRISM Studio to change subject data." To change subject data again, reopen the raw data in PRISM Studio and save that change.
- Still editable: `project.json`, `CITATION.cff`, `dataset_description.json`, the README and `participants.*`.
- **Run** in a closed project needs its outputs named, so Worldline can see where results go.
- **Update** also looks at the folders directly inside the project.
- This is a safety net against accidents. Other programs are not stopped.

## Sending renamed or new subjects

When you renamed a subject folder or added a new one, the lab server does not have a place for it yet. **Send my saves** takes care of this for you, when the project's remote lies on a server you saved as a **Connection Favorite**:

1. The app checks the project is trusted, as for every send.
2. It asks the server to create the missing subject folders (one login, with your SSH key, no password typed into the app).
3. It points the subject's remote at its new server folder, so later saves go there.
4. It sends your saves and the data. Afterwards it tells you in plain words which subjects it set up.

**Nothing is ever deleted on the server.** Only missing folders are added; a folder or subject that already exists is left as it is. A subject that already points to a place somewhere else keeps pointing there.

The lab server needs a **one-time setup by its administrator** ([server setup](../server-setup.md)). If it is not done yet, the app shows "The lab server is not set up for this yet. Ask its administrator to install worldline-ensure-subjects. Sending your saves carried on without it." and **Send my saves** still sends everything it can. Ask your administrator to follow that page, then press **Send my saves** again.

This is also the step that follows "Add PRISM data to a downloaded BIDS project" below, when your PRISM subjects are new folders.

## Add PRISM data to a downloaded BIDS project

You have the imaging data on a server and your survey or physio data (PRISM) on your own computer. To bring them together in one project:

1. **Download the project.** Use **Create project → Copy a project from a server or website**. This also sets up the subject folders that are their own sub-datasets (several at a time, with a progress count such as "Nesting folders… (3 of 16)").
2. **Use the same subject IDs.** The PRISM folders must carry the same subject IDs as the imaging folders (for example `sub-001` becomes `sub-134001`). Otherwise they are treated as different people. The app cannot guess the match, so rename the folders yourself and keep a note of which ID became which.
3. **Copy all the PRISM data into the project folder.** Files go into the matching subject folders on their own. When your computer asks about `dataset_description.json`, `participants.tsv` or `participants.json`, choose **keep both** or **skip**, so the project's own files are not replaced. Add the PRISM rows and fields to them by hand afterwards, and copy `project.json` in.
4. **Save.** One Save records the new files inside each subject folder and in the project; nothing is left over.

Subject folders with no match in the downloaded project are new folders. They stay part of the main project until you turn each one into its own sub-dataset with **Convert to subdataset** in Files (quick for ordinary folders; a folder that already has its own `.git` or `.datalad` takes a little longer). Your saves stay on this computer until you send them with **Send my saves** (see [Sending renamed or new subjects](#sending-renamed-or-new-subjects)).

## DataLad action surface in MVP

For DataLad-enabled projects, the compact action group should include:

- **Get**, **Free up space** and **Unlock**, on the file and folder rows of the Files tab (Get fetches content; Free up space is its counterpart and only removes data another copy holds, so it only appears when the project has a remote; Get all shows with a remote or when files are missing; Unlock makes an editable copy)
- **Get updates** (called Update in older notes): brings in saves that others, or another computer, added to the shared place. Nothing of yours is changed.
- **Send my saves** (called Publish in older notes): copies the saves you made on this computer to the shared place so others can get them. It also sends the versions you marked.

The Sync tab shows both side by side, with the name and location of the shared place at the top (a folder, or an online repository). When you open it, the app asks that place what is new; **Check now** asks again. The check only looks: it changes no file and merges nothing, and it never asks for a password. A coloured line says where you stand: green "✓ Everything is synced" only when the check worked and nothing is waiting, unsent or unsaved; amber lists what is waiting; grey says that the server could not be checked, and when it last was.
- **Remote settings** live in **Setup**, under **This project → Remote**, so the Sync tab only holds actions. There you see the place your saves are shared with now (or "No remote is connected yet."), can **Add a Remote** (a USB drive, network share or empty repository; adding one makes it the place Get updates and Send my saves use from now on; when you choose to send, all your saves are sent the first time) and, when a remote exists, **Disconnect from this remote**. The result of each step is written right there under the form. Add a Remote is always available while a project is open. Under **Quick choices**, the **OpenNeuro** button fills in the address for you: type the dataset number (such as ds000001) and choose **Only download (read)**, the default, or **Download and send my saves (read and write)**. Only download never sends anything. If the project has no remote yet, it becomes the place Get updates uses, and the app remembers that it is read-only for you; if the project already has one, that one stays in charge and nothing about it changes. In the Sync tab, **Remote settings…** (also shown when no remote is connected) and the Home view's **Add a Remote** button open Setup at that place.

**A place that only lets you read.** A project downloaded from a public place such as OpenNeuro cannot send your saves back. When saves exist only on your computer and the app does not know yet whether the place accepts changes, the Home view asks once: "Can you send changes back to the place this project came from?" with **Yes**, **No, it is read-only** and **Not sure**. Your answer is kept in the project's own settings and only changes the wording and the buttons. **Not sure** keeps the normal Publish button for now and asks again next time. After **No**, the Home view calmly says the saves are only on your computer and offers **Add a Remote** (your own USB drive, network share or repository) instead of Publish; **My answer was wrong** brings the question back. If a Publish is refused for lack of permission, the app answers "No" for you, explains it in plain words and your saves stay safe on your computer. A network problem never changes the answer. You can also change this answer any time in **Setup**, under **This project**.

Alongside these, the Branches & Ignore tab offers **Merge Into Current Branch**; conflicts are resolved per file in the Merge banner. The Sync tab offers **Mark as version**; the History tab offers, for each file of a save point, **Undo this change** (the file as it was just before that save) and **Use this version** (as it was right after it), and shows recorded `datalad run` commands, and **Setup → This project** offers **Check Data Integrity**. Deliberately not offered: generic command forms, `datalad rerun`, metadata and credential management, container runs. Someone who needs them has the terminal.

Clone/Install should live in onboarding and project-opening flow, not as a permanent toolbar action.

## Guided version-control additions (MVP-safe)

To keep daily scientific version control smooth without adding advanced Git complexity:

1. Show a compact working-tree summary (changed, staged, unstaged, untracked, conflicts).
2. Let users select changed files directly for Save; keep manual path entry as fallback.
3. Keep Save guarded: require a message, warn/block on conflicts, and show a clear post-save summary.
4. Before branch switch/create, check for dirty state and guide users to save first while still allowing an informed continue path when safe.
5. Show a lightweight recent-commit list for quick confidence checks after Save and branch actions.
6. Auto-refresh the working-tree summary and file list when files change on disk (scoped to the active project, debounced), instead of relying on a manual refresh button as the primary mechanism. The watcher should ignore DataLad/git internals (`.git/`, `.datalad/`, `.git/annex/`) and OS noise files, and should pause while a Save/Get/Update/Publish command is in flight so it never races with that command's own status update. Manual refresh remains available as a fallback.


## Delete a project you no longer need

**Setup → This project → Delete this project…** removes the project's folder from this
computer. The dialog first shows how big it is and what would be lost (unsaved changes, saves not sent,
data that exists only here); you must type the project's name to confirm. Copies on a remote are never touched.
For safety, delete is only offered for folders on this computer's own disk, not for a network share or a
mounted server folder.

![The Delete this project dialog: size, what would be lost, and the name to type](../_static/screenshots/15-delete-project.png)
