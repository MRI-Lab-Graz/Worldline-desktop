# Server setup for a shared lab server

For the lab's server administrator. Do this once. Without it, Worldline Desktop still works: **Send my saves** sends the data, it just cannot create folders for renamed or new subjects on the server.

## 1. What the script is and why

`server/worldline-ensure-subjects` (in this repository) is a small bash script that runs on the lab server. It is the app's only way to create folders there. When a scientist presses **Send my saves**, the app logs in with the person's SSH key and runs:

```
worldline-ensure-subjects <project-path> <subject>...
```

The script only **adds**:

- A project must be a direct child of the server root (set in the script, see section 2) and already contain `.git`.
- Subject names must look like `sub-...` (letters, digits, `+ . _ -`, at most 63 characters after `sub-`).
- It creates the missing subject folder (`mkdir` without `-p`), runs `git init` and `git annex init`, and sets `receive.denyCurrentBranch=updateInstead` so a push can arrive. The subject uses the same branch as its project.
- In a group-shared project (see section 4) the new subject is group-shared too, and gets a `push-to-checkout` hook.
- A subject that already exists is reported as `exists`. Anything else that is already there is `refused`.
- It never deletes anything, except the single folder it created itself in the same run when one of its own setup steps fails. It never changes the permissions or group of anything that already exists.

## 2. Install

```
sudo install -m 0755 -o root -g root server/worldline-ensure-subjects /usr/local/bin/worldline-ensure-subjects
```

Set the root, the folder that holds your projects. The script has no default and refuses every request (`server root not set`) until it is set. This guide writes it as `/data/lab-repository`; use your own. sshd does not read login profiles and the app cannot pass a variable, so the simple way is to edit the installed script: in `/usr/local/bin/worldline-ensure-subjects` put your folder between `:-` and `}` in the line `root_in=${WORLDLINE_ROOT:-}` (re-apply after reinstalling). Alternatively set `WORLDLINE_ROOT` per account with `PermitUserEnvironment yes` in `sshd_config` and `~/.ssh/environment`.

Check it from a computer, the way the app logs in (no terminal, no profile):

```
ssh <server> 'command -v worldline-ensure-subjects'
```

This must print `/usr/local/bin/worldline-ensure-subjects`. If it prints nothing, the script is not found by non-interactive logins. `git`, `git-annex` and `datalad` must be on that path too.

### Let existing projects accept saves

A project made on the server (for example with `datalad create`) refuses pushes to the branch that is open in it, so **Send my saves** fails with "The server is not set up to accept them yet". The script above only sets this for the subject folders it creates itself. To set it for every project under your root, including ones you add later, and nowhere else on the server (keep the `/` at the end of the root; needs git 2.13 or newer):

```
sudo git config --system 'includeIf.gitdir:/data/lab-repository/.path' /etc/gitconfig-studies
sudo git config -f /etc/gitconfig-studies receive.denyCurrentBranch updateInstead
sudo chmod 644 /etc/gitconfig-studies
```

Verify, as the owner of a project: `git -C /data/lab-repository/<project> config --get receive.denyCurrentBranch` prints `updateInstead`. A project with its own different value keeps it. See section 3 about which `git` the `sudo git config --system` line writes to.

A push then changes the files in the server's project folder. It is still refused while files there are changed and not saved on the server; the app says so and gives the person a note to send you.

## 3. Protect against deletion and history rewriting

Unless the server is set up against it, a push can delete a branch or rewrite history, and people who can write to the folder of all projects can remove each other's projects. These settings prevent that:

```
sudo chmod +t /data/lab-repository
sudo git config --system receive.denyDeletes true
sudo git config --system receive.denyNonFastForwards true
```

- **`chmod +t` (sticky bit):** in that folder only the owner of a project folder, the owner of the repository folder itself or root can delete or rename a project folder. Verify: `ls -ld /data/lab-repository` shows a `t` at the end of the permissions (for example `drwxrwsr-t`). This protects the project folders themselves, NOT their contents: subject folders and files inside a project stay governed by the project folder's own permissions permissions, so whoever may write there can still delete files directly on the server.
- **`receive.denyDeletes`:** a push cannot delete a branch or tag.
- **`receive.denyNonFastForwards`:** a push cannot overwrite history that is already on the server. It affects every repository on the server, so a colleague's legitimate non-fast-forward push will now be refused.

These two settings only stop deleting branches and rewriting history through git pushes, not file deletes done directly on the server.

`git config --system` writes the `/etc/gitconfig` of the git that `sudo` finds. Use the same git that `ssh <server> 'command -v git'` prints (for example `sudo /usr/bin/git config --system ...`). Verify: `git config --system --get-regexp '^receive\.deny'` lists both as `true`.

## 4. Who sees what

Check which group and permissions project folders get on your server: everyone in a project folder's group who may write there can change its files. Who may see or change which project is for the lab to decide (for example with separate groups per project). The script does not touch existing permissions: a folder it creates gets the ordinary defaults of the person who runs it, unless the project is group-shared.

### A project that a team shares

To let a team send to the same project, its folder needs the team's group, the setgid bit and git's shared mode (replace `lab-team`):

```
chgrp -R lab-team <project>
find <project> -type d -exec chmod g+rwxs {} +
find <project> -type f -exec chmod g=u {} +
git -C <project> config core.sharedRepository group
```

Repeat the last line in every subject that already exists. Only when **both** the setgid bit and `core.sharedRepository` are there does the script create group-shared subjects (without setgid, new files would get each person's own group).

`core.sharedRepository` covers git's own files only. The files a send writes into the folder follow the server's umask and are read-only for the group, so the next person cannot change them. The `push-to-checkout` hook prevents that. New subjects get it from the script; for the project itself and existing subjects, copy the `push-to-checkout` file from a subject the script created into each `.git/hooks/` and make it executable.

Anyone in the team can change a shared repository's hooks and settings, and those run under the account of whoever sends next. Share a project only with people you trust with that. `ssh` access by a second account may also need git's `safe.directory` setting.

## 5. Later, not yet recommended: only allow what the app needs

You can restrict the SSH logins of non-administrators so only `git`, `git-annex` and this script can run, using a `Match Group ... ForceCommand` block in `sshd_config` that checks the requested command. **This can lock people out**, including the folder browser and `git-annex` transfers. Do not roll it out until you have tested it with a spare account and a second administrator session that stays logged in. We do not recommend it yet.

## 6. How you know it works

In Worldline Desktop, rename a subject (or add a new one) in a project whose remote is on the lab server and lies under a saved Connection Favorite. Press **Send my saves**. After the push the app lists the subjects it set up on the server. If the script is not installed, the app shows "The lab server is not set up for this yet. Ask its administrator to install worldline-ensure-subjects. Sending your saves carried on without it." and the push still runs.

Back to the [researcher workflow](product/researcher-workflow.md).
