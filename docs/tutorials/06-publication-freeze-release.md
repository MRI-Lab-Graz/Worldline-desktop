# Tutorial 6: Publication freeze, release, and hotfix

## Scenario

The project is ready for manuscript submission. You need a frozen release,
clear provenance, and a controlled path for urgent corrections.

**Level:** Advanced · **Time:** 60 to 80 minutes

## Skills trained

- Prepare a release freeze branch from stable integration
- Verify reproducibility evidence before release
- Handle post-freeze corrections through hotfix branch
- Keep main and release consistent after fixes

## Setup

1. Start from a clean, validated `main`.
2. Create branches:
   - `release/paper-v1`
   - `hotfix/paper-v1-erratum`
3. Prepare release artifacts:
   - `manuscript/results-summary.md`
   - `manuscript/methods.md`
   - `reproducibility/runbook.md`

## Walkthrough tasks

1. Create `release/paper-v1` from `main`.
2. Run final review of project status and changed files.
3. Save final release metadata update with message:
   - `release: freeze paper-v1 with reproducibility runbook`
4. Send `release/paper-v1` with **Send my saves** (Sync tab).
5. Simulate discovery of a small numeric typo.
6. Create `hotfix/paper-v1-erratum` from release branch.
7. Apply typo fix and Save with message:
   - `hotfix: correct table value in results summary`
8. Save all changes first; Merge refuses to start with unsaved changes.
   - Switch to the release branch and merge the hotfix with **Merge Into Current Branch** and **Merge**.
   - Then switch to `main` and merge the release branch the same way.
   - If the same file changed on both branches in either merge, the merge banner (it reads "Merging … into …") appears above **What changed**. For each file choose **Keep the version on `<this branch>`**, **Keep the version from `<other branch>`**, or edit the file yourself and choose **I fixed it myself**; then click **Finish Merge** (or **Cancel Merge** to go back). The choices for each conflicting file, including **Keep it deleted**, **Cancel Merge** and what **I fixed it myself** needs, are explained in [Tutorial 3](03-team-feature-branches.md).
9. If the paper's numbers come from a script, record the final analysis with **Run & record** in the **Advanced** tab (Save your changes first): the result is saved together with the exact command, so the version you mark can be repeated.

   ![Run & record: the command, its inputs and outputs, and a message](../_static/screenshots/10-run-and-record.png)

   On the release branch, open the **History** tab, type a name such as `paper-v1` under **Mark as version** and click **Mark**. This names your latest save. To name an older one, pick it in the list below first. Click a marked save to see its citation line, and **Copy citation text** to paste it into your paper. To find the command that made a result, click **How was this file made?** next to the file in the **Files** tab.

   ![History: the save history, newest first](../_static/screenshots/06-time-machine.png)

10. Send the updated branches with **Send my saves**. On the **Sync** tab, **Publish your data…** shows a **Before you publish** list that shows what is still open: everything saved, everything sent, the data check (BIDS and PRISM projects), a marked version, a README file, and a license (a license file, or the license and authors in `dataset_description.json` when that file exists). A note under the list reminds you to look for personal data yourself: names, birth dates and faces in scans. **Where to publish** says in one line each when to choose OpenNeuro, Zenodo or OSF.

    ![Sync: Get updates and Send my saves, with where your saves are shared above](../_static/screenshots/11-sync.png)

## Failure injection

- Intentionally apply the hotfix on `main` first.
- Recover by re-applying through `hotfix/paper-v1-erratum` and documenting why
  release-first fixes are required for auditability.

## Completion criteria

- Release branch represents a defensible paper snapshot.
- Hotfix path is traceable and merged back without divergence.
- Team can explain exactly which save underlies submitted results.

## Debrief

- What constitutes a release freeze in your discipline?
- Which release artifacts should be mandatory before submission?
