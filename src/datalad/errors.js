import { openNeuroRepoAddress } from '../gui/renderer/openneuro-url.js'
const DEFAULT_ERROR = {
  code: 'UNKNOWN',
  title: 'DataLad command failed',
  message:
    'Worldline Desktop could not finish this action. Please try again or review the technical details.',
  technicalDetails: ''
}

// Raised by the adapter before `git merge` runs (no git output to map).
export const MERGE_PREFLIGHT_ERRORS = Object.freeze({
  DETACHED_HEAD: {
    code: 'DETACHED_HEAD',
    title: 'Not on a branch',
    message: 'Switch to a branch before merging.',
    technicalDetails: ''
  },
  MERGE_IN_PROGRESS: {
    code: 'MERGE_IN_PROGRESS',
    title: 'A merge is already open',
    message: 'Finish or cancel the current merge first.',
    technicalDetails: ''
  }
})

// Refusals of analysis.js, raised by the adapter before any command runs.
export const ANALYSIS_REFUSAL_TITLE = 'Raw data and analyses are kept apart'

function hasPattern(text, pattern) {
  return pattern.test((text ?? '').toLowerCase())
}

/**
 * Map low-level command failures into researcher-friendly UI copy.
 */
export function mapCommandError(commandName, runResult) {
  const stderr = runResult.stderr ?? ''
  const stdout = runResult.stdout ?? ''
  const details = stderr.trim()

  if (runResult.cancelled) {
    return {
      code: 'CANCELLED',
      title: 'Stopped',
      message: 'Stopped by you. Nothing was rolled back - check the project status before continuing.',
      technicalDetails: ''
    }
  }

  if (commandName === 'run') {
    const combined = `${stdout}\n${stderr}`
    const missing = /Input did not match existing file: ([^\]\n]+)/i.exec(combined)
    if (missing) {
      return {
        code: 'RUN_INPUT_MISSING',
        title: 'An input file was not found',
        message: `An input file was not found: ${missing[1].trim()}. Check the spelling, or leave the Inputs empty.`,
        technicalDetails: details
      }
    }
    if (hasPattern(combined, /clean dataset required/)) {
      return {
        code: 'RUN_NEEDS_CLEAN',
        title: 'Please save your changes first',
        message: 'Save your changes first, then run again, so the recorded result contains only what the command made.',
        technicalDetails: details
      }
    }
    if (hasPattern(combined, /non-zero exit code|run\(error\)/)) {
      return {
        code: 'RUN_COMMAND_FAILED',
        title: 'Your command stopped with an error',
        message: 'Your command stopped with an error, so nothing was recorded. Files it already changed are left as unsaved changes: save or discard them.',
        technicalDetails: details
      }
    }
  }

  // datalad prints this particular failure as a create(error) result line on
  // stdout, not stderr, so this one check needs to look at both streams.
  // Guarded on --force not being present: BIDS mode intentionally passes
  // --force to adopt an already-non-empty folder, so that case must not be
  // mapped as "choose an empty folder" — see the branch below instead.
  if (
    commandName === 'createProject' &&
    !(runResult.args ?? []).includes('--force') &&
    hasPattern(`${stdout}\n${stderr}`, /not empty|non-empty|already exists|refuse to create/)
  ) {
    return {
      code: 'TARGET_NOT_EMPTY',
      title: 'Folder already has content',
      message:
        'DataLad will not create a new project inside a folder that already has files in it. Choose an empty or brand-new folder.',
      technicalDetails: details || stdout.trim()
    }
  }

  if (
    (commandName === 'createProject' || commandName === 'createSubdataset') &&
    (runResult.args ?? []).includes('--force') &&
    hasPattern(`${stdout}\n${stderr}`, /not empty|non-empty|already exists|refuse to create/)
  ) {
    return {
      code: 'FORCE_CREATE_FAILED',
      title: 'Could not set up this folder',
      message:
        'DataLad could not initialize this folder even with an existing-content override. Review the technical details below.',
      technicalDetails: details || stdout.trim()
    }
  }

  if ((commandName === 'createBranch' || commandName === 'createBranchAt') && hasPattern(stderr, /already exists/)) {
    return {
      code: 'BRANCH_EXISTS',
      title: 'Branch already exists',
      message: 'A branch with this name already exists. Pick a different name or switch to the existing branch.',
      technicalDetails: details
    }
  }

  if (commandName === 'createTag' && hasPattern(stderr, /already exists/)) {
    return {
      code: 'TAG_EXISTS',
      title: 'Version name already used',
      message: 'A version with this name already exists in this project. Pick a different name.',
      technicalDetails: details
    }
  }

  if (
    (commandName === 'createBranchAt' || commandName === 'restoreFileFromCommit') &&
    hasPattern(stderr, /unknown revision|not a valid object name|bad object|could not resolve/)
  ) {
    return {
      code: 'INVALID_START_POINT',
      title: 'Save point not found',
      message: 'The selected save point could not be found in this project\'s history.',
      technicalDetails: details
    }
  }

  if (commandName === 'restoreFileFromCommit' && hasPattern(stderr, /pathspec|did not match any file/)) {
    return {
      code: 'FILE_NOT_IN_SAVE_POINT',
      title: 'File not found in that save point',
      message:
        'The selected file does not exist in that save point. It may have been added later or had a different name back then.',
      technicalDetails: details
    }
  }

  if (commandName === 'discardChanges' && hasPattern(stderr, /pathspec|did not match any file/)) {
    return {
      code: 'FILE_NOT_TRACKED',
      title: 'File has never been saved',
      message:
        'Changes to this file cannot be discarded because it has never been part of a save point. Delete the file manually if you no longer need it.',
      technicalDetails: details
    }
  }

  if (commandName === 'switchBranch' && hasPattern(stderr, /pathspec|did not match any file|unknown revision/)) {
    return {
      code: 'BRANCH_NOT_FOUND',
      title: 'Branch was not found',
      message: 'The selected branch does not exist in this project.',
      technicalDetails: details
    }
  }

  if (commandName === 'merge' && hasPattern(stderr, /untracked working tree files would be overwritten/)) {
    return {
      code: 'MERGE_UNTRACKED_OVERWRITE',
      title: 'A new file is in the way',
      message:
        'A file here that was never saved has the same name as one on the other branch. Move or rename it, then merge again. The files are listed in the technical details.',
      technicalDetails: details
    }
  }

  if (commandName === 'merge' && hasPattern(stderr, /unrelated histories/)) {
    return {
      code: 'MERGE_UNRELATED',
      title: 'These branches cannot be merged',
      message: 'These two branches share no history, so they cannot be merged here.',
      technicalDetails: details
    }
  }

  if (commandName === 'merge' && hasPattern(stderr, /local changes|would be overwritten|please commit your changes/)) {
    return {
      code: 'WORKTREE_DIRTY',
      title: 'Please save your changes first',
      message: 'The merge would overwrite changes you have not saved. Save your work first, then merge.',
      technicalDetails: details
    }
  }

  if (commandName === 'finishMerge' && hasPattern(stderr, /unmerged files|unresolved conflict/)) {
    return {
      code: 'MERGE_UNRESOLVED',
      title: 'Some files still need a decision',
      message: 'Pick a version for every conflicting file, then finish the merge.',
      technicalDetails: details
    }
  }

  if (
    (commandName === 'createBranch' || commandName === 'createBranchAt' || commandName === 'switchBranch') &&
    hasPattern(stderr, /local changes|would be overwritten|please commit your changes/)
  ) {
    return {
      code: 'WORKTREE_DIRTY',
      title: 'Please save or stash changes first',
      message:
        'Branch changes are blocked because local edits would be overwritten. Save your work first, then try again.',
      technicalDetails: details
    }
  }

  if (
    (commandName === 'update' || commandName === 'switchBranch' || commandName === 'createBranch' || commandName === 'createBranchAt') &&
    hasPattern(stderr, /conflict|merge conflict|unmerged files|you need to resolve your current index first/)
  ) {
    return {
      code: 'MERGE_CONFLICT',
      title: 'Resolve conflicts before continuing',
      message: commandName === 'update'
        ? 'You and someone else changed the same file. Choose which version to keep on the Save tab.'
        : 'This action stopped because merge conflicts were detected. Resolve conflicts, then retry your branch or update action.',
      technicalDetails: details
    }
  }

  // Left behind when a previous git/git-annex process for this project was
  // killed (app crash, force-quit, power loss) mid-operation instead of
  // exiting cleanly and removing its own lock.
  if (hasPattern(stderr, /unable to create.*index\.lock|index\.lock.*file exists|another git process/)) {
    return {
      code: 'REPO_LOCKED',
      title: 'A previous operation left a lock behind',
      message:
        'A previous Save/Update/Publish was interrupted (e.g. the app or your computer was closed mid-operation) and left a lock file in place, which blocks new operations. If no other Git or DataLad process is currently running for this project, it is safe to remove the lock and retry.',
      technicalDetails: details
    }
  }

  if (hasPattern(stderr, /you have not concluded your merge|merge_head exists|merge in progress/)) {
    return {
      code: 'MERGE_IN_PROGRESS',
      title: 'Merge already in progress',
      message:
        'This repository already has an unfinished merge. Finish or abort the merge before running this action.',
      technicalDetails: details
    }
  }

  if (
    commandName === 'cloneInstall' &&
    hasPattern(`${stdout}\n${stderr}`, /not found|no such repository|repository.*not found|failed to clone/)
  ) {
    const repoAddress = (runResult.args ?? []).map(openNeuroRepoAddress).find(Boolean)
    return {
      code: 'REPO_NOT_FOUND',
      title: 'Repository not found',
      message: repoAddress
        ? `That is the OpenNeuro web page, not a repository address. Use this address instead: ${repoAddress}`
        : 'DataLad could not find a repository at the provided URL. Check that the URL is correct and the repository is publicly accessible.',
      technicalDetails: details || stdout.trim()
    }
  }

  if (hasPattern(stderr, /command not found|enoent|not recognized/)) {
    return {
      code: 'TOOLING_MISSING',
      title: 'DataLad tooling is not available',
      message:
        'The required DataLad tooling is missing on this system. Install DataLad and git-annex, then try again.',
      technicalDetails: details
    }
  }

  if (commandName === 'addRemote' && hasPattern(`${stdout}\n${stderr}`, /already (exists|present|configured|known)/)) {
    return {
      code: 'REMOTE_EXISTS',
      title: 'That remote name is already used',
      message: 'This project already has a remote with this name. Pick a different name.',
      technicalDetails: details || stdout.trim()
    }
  }

  // Someone else sent first. "[rejected]" is Git's own refusal; "[remote rejected]" (a server rule) is not this.
  if (commandName === 'push' && /\[rejected\] \((?:fetch first|non-fast-forward)\)/.test(`${stdout}\n${stderr}`)) {
    return {
      code: 'OTHER_END_AHEAD',
      title: 'Get updates first',
      message: 'There are newer saves at the other end. Press Get updates, then send again.',
      technicalDetails: details || stdout.trim()
    }
  }

  // A drive that is not plugged in, a share that is not connected, a folder that was moved.
  const gone = (commandName === 'push' || commandName === 'update') &&
    /fatal: '([^'\n]+)' does not appear to be a git repository/.exec(`${stdout}\n${stderr}`)
  if (gone) {
    return {
      code: 'OTHER_END_MISSING',
      title: 'The other end was not found',
      message: `The other end was not found: ${gone[1]}. Is the drive plugged in, or the share connected?`,
      technicalDetails: details || stdout.trim()
    }
  }

  // Git refuses a push to the branch that is open in a normal (non-bare) copy on the server. Push only.
  if (commandName === 'push' && hasPattern(`${stderr}\n${stdout}`, /branch is currently checked out/)) {
    return {
      code: 'REMOTE_BRANCH_CHECKED_OUT',
      title: 'The server copy does not accept saves yet',
      message:
        'Your saves are safe on this computer. The server is not set up to accept them yet. Copy the note for whoever runs the server, send it to them, then press Send my saves again.',
      copyText:
        'Worldline Desktop could not send a project to this server, because the server refuses saves to the branch that is open in its copy. ' +
        'Please run this once on the server, inside the project folder (and inside each sub-... folder that has its own .git):\n' +
        'git config receive.denyCurrentBranch updateInstead',
      technicalDetails: details || stdout.trim()
    }
  }

  // updateInstead will not write over changes made on the server (the hook line is the group-shared form of the same).
  if (commandName === 'push' && hasPattern(`${stderr}\n${stdout}`, /(un)?staged changes\)|could not update working tree to new head|push-to-checkout hook declined/)) {
    return {
      code: 'REMOTE_HAS_UNSAVED_CHANGES',
      title: 'The server copy has unsaved changes',
      message:
        'Your saves are safe on this computer. The server did not accept them, because its copy of the project has changes that are not saved there. Copy the note for whoever runs the server and send it to them. When they are done, press Get updates, then Send my saves.',
      copyText:
        'Worldline Desktop could not send a project to this server, because the server copy has changes that are not saved. ' +
        'Please look in the project folder on the server (and in each sub-... folder that has its own .git) with:\n' +
        'git status\n' +
        'Then save the changes you want to keep, in the project folder, with:\n' +
        'datalad save -r\n' +
        'and move unwanted files out of the project.',
      technicalDetails: details || stdout.trim()
    }
  }

  if (hasPattern(stderr, /no configured push target|no sibling|no remote|could not determine remote/)) {
    return {
      code: 'REMOTE_MISSING',
      title: 'No publish destination is configured',
      message:
        'This project does not have a configured remote destination for publishing.',
      technicalDetails: details
    }
  }

  // What a refused push to GitHub-style hosts prints (datalad may put it on stdout). Push only: elsewhere
  // "403" or "permission to" could mean something else.
  const pushRefused = commandName === 'push' &&
    hasPattern(`${stderr}\n${stdout}`, /authentication failed|permission to .+ denied|returned error: 40[13]|could not read (username|password)|terminal prompts disabled/)

  if (pushRefused || hasPattern(stderr, /authentication|permission denied|forbidden|unauthorized/)) {
    return {
      code: 'AUTH_FAILED',
      title: 'Authentication failed',
      message:
        'Worldline Desktop could not authenticate with the remote destination. Check your credentials and try again.',
      technicalDetails: details
    }
  }

  // datalad get prints all error detail to stdout, not stderr
  if (commandName === 'get' && hasPattern(stdout, /forbidden|access denied|unauthorized/)) {
    return {
      code: 'GET_FORBIDDEN',
      title: 'Download access denied',
      message:
        'The data source rejected the download. The dataset may require authentication, or its data source may not be set up on this computer yet. Check your credentials and server access, or ask whoever shared the dataset to confirm you have access to the data.',
      technicalDetails: stdout.trim()
    }
  }

  if (commandName === 'get' && hasPattern(stdout, /no publicurl|cannot download content|not available|cannot get|not present/)) {
    return {
      code: 'CONTENT_UNAVAILABLE',
      title: 'Content could not be downloaded',
      message:
        'No configured remote could provide the requested file content. The data source may not be set up on this computer yet, or you may not have access to it. Ask whoever shared the dataset to confirm the data is available to you.',
      technicalDetails: stdout.trim()
    }
  }

  if (commandName === 'get' && hasPattern(stderr, /not available|cannot get|not present/)) {
    return {
      code: 'CONTENT_UNAVAILABLE',
      title: 'Requested content is not available',
      message:
        'The requested file content is currently unavailable from known remotes.',
      technicalDetails: details
    }
  }

  // Unlock needs the actual file content on disk first, unlike Save/Get which can
  // operate on placeholders — so this is the most common way Unlock fails.
  if (commandName === 'unlock' && hasPattern(`${stdout}\n${stderr}`, /not available|content not present|no content present|not present/)) {
    return {
      code: 'CONTENT_NOT_LOCAL',
      title: 'File content is not downloaded yet',
      message:
        'Unlock needs the actual file content on your computer first. Run "Get Data" for this file, then try Unlock again.',
      technicalDetails: (details || stdout.trim())
    }
  }

  // datalad reports the refusal as a drop(error) result line on stdout.
  if (commandName === 'drop' && hasPattern(`${stdout}\n${stderr}`, /unsafe|could not verify|necessary cop/)) {
    return {
      code: 'DROP_UNSAFE',
      title: 'Not removed: no other copy is confirmed',
      message:
        'DataLad could not confirm that another copy of this data exists (for example on your remote or backup), so nothing was removed. Publish first, then try again.',
      technicalDetails: details || stdout.trim()
    }
  }

  return {
    ...DEFAULT_ERROR,
    technicalDetails: details
  }
}