# Tutorial 1: First save in a small project

## Scenario

You are a single researcher continuing from Tutorial 00. You now inspect local
changes in the newly created project and make a clean first save.

**Level:** Beginner · **Time:** 20 to 30 minutes

## Skills trained

- Open an existing project
- Read working-tree status
- Choose which changed files a save includes
- Write clear Save messages
- Verify a successful save

## Setup

1. Start from the project created in Tutorial 00.
2. Add project files:
   - `README.md`
   - `data/raw/participants.tsv`
   - `analysis/notebook.ipynb`
3. Make two edits before opening the project view:
   - Add one line to `README.md` describing the pilot aim.
   - Modify one value in `participants.tsv`.
4. Leave one scratch file untracked: `notes/todo.txt`.

## Walkthrough tasks

1. Open the project in Worldline Desktop.
2. Look at the project card: it names the project and says what the project check found. A project made in Tutorial 00 reads "DataLad project". A plain Git folder shows a **Git** badge.
3. The **Save** area has the message box on top. Below it, **What changed** lists the changed and untracked files.
   Click **Show changes** next to a file to see exactly what changed in it before you save. If a file you just edited is not listed yet, press **Refresh**.

   ![The Files view (open the Files tab), with changed items badged](../_static/screenshots/05-files.png)

4. Every changed file starts ticked. Keep the ticks on the research files
   (`README.md`, `data/raw/participants.tsv`).
5. Untick the scratch note `notes/todo.txt`.
6. In the box at the top, **What did you do, and why?**, write a message in this format. A very vague message ("update", "fix", "wip") gets a nudge, never a block. **Use suggestion** beside the box fills in a starting text. If one line is not enough, add **More notes (optional)** below it. **Ctrl+S** (Cmd+S on a Mac) saves too:
   - `pilot: update participant table and project summary`

   ![The Save area: what changed, what did you do and why, Save this step](../_static/screenshots/04-save-checkpoint.png)

7. Click **Save this step**. (The button's words follow your project: **Validate and save** in a BIDS or PRISM project, **Save and send** once a server is connected, **Validate, save and send** for both; a second button then saves on this computer only.) In a BIDS or PRISM project the **Is it valid?** box next to **What changed** shows the check result; your save always goes through; if the result is "not valid" you see "Not ready to send yet", and Send waits until you fix it and save again. When nothing is left to save, the button turns gray and says why.
8. Re-check the list of changed files. The saved files are gone from it, and
   only `notes/todo.txt` is left. Open the **History** tab to see your new
   save at the top.

## Failure injection

- Tick `notes/todo.txt` and Save it once, as if by mistake.
- The app saves the file like any other: it is now part of the project's
  history. Open the **History** tab and select that save to see which files
  it contains. The app has no button that takes one file out of an earlier
  save. To keep scratch files out in future, add a rule under **Setup** → **This project** → **Files to ignore** before they are saved, or leave them unticked as above.

## Go back to an earlier version of a file

1. Open the **History** tab and click the save that changed the file.
2. Next to the file, click **Undo this change** to get the file back as it was just before that save. (**Use this version** brings back the file as it was right after that save, which is what you want when you pick an older save.)
3. Check the file, then click **Save this step** to keep it. (The button may read **Validate and save**, **Save and send** or **Validate, save and send**, depending on your project and server.) Your other files stay untouched, and nothing is lost: the earlier versions stay in History.

If the file is already the same, the app tells you nothing was restored and the button turns gray.

## Completion criteria

- User can explain why each saved file belongs in history.
- Save completes without conflict warnings.
- Project status reflects expected remaining untracked files.

## Debrief

- What made the Save message useful for future collaborators?
- Which files should stay out of scientific history and why?
