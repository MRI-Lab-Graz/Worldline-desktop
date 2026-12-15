import test from 'node:test'
import assert from 'node:assert/strict'
import { mapCommandError } from '../src/datalad/errors.js'

test('mapCommandError maps non-empty target output for createProject from stderr', () => {
  const result = mapCommandError('createProject', { stderr: 'target directory ... is not empty' })
  assert.equal(result.code, 'TARGET_NOT_EMPTY')
})

test('mapCommandError maps non-empty target output for createProject from stdout', () => {
  // datalad reports this as a create(error) result line on stdout, not stderr.
  const result = mapCommandError('createProject', {
    stdout: 'create(error): /tmp/proj (dataset) [will not create a dataset in a non-empty directory, ' +
      'use `--force` option to ignore]',
    stderr: ''
  })
  assert.equal(result.code, 'TARGET_NOT_EMPTY')
  assert.match(result.technicalDetails, /non-empty directory/)
})

test('mapCommandError maps branch-already-exists output for createBranch', () => {
  const result = mapCommandError('createBranch', { stderr: "fatal: a branch named 'feature' already exists" })
  assert.equal(result.code, 'BRANCH_EXISTS')
})

test('mapCommandError maps branch-already-exists output for createBranchAt', () => {
  const result = mapCommandError('createBranchAt', { stderr: "fatal: a branch named 'restore/2024' already exists" })
  assert.equal(result.code, 'BRANCH_EXISTS')
})

test('mapCommandError maps unknown-revision output for createBranchAt', () => {
  const result = mapCommandError('createBranchAt', { stderr: 'fatal: Not a valid object name: abc1234' })
  assert.equal(result.code, 'INVALID_START_POINT')
})

test('mapCommandError maps unknown revision output for switchBranch', () => {
  const result = mapCommandError('switchBranch', { stderr: "error: pathspec 'missing' did not match any file(s) known to git" })
  assert.equal(result.code, 'BRANCH_NOT_FOUND')
})

test('mapCommandError maps dirty worktree output for branch commands', () => {
  for (const commandName of ['createBranch', 'createBranchAt', 'switchBranch']) {
    const result = mapCommandError(commandName, { stderr: 'error: Your local changes would be overwritten by checkout' })
    assert.equal(result.code, 'WORKTREE_DIRTY')
  }
})

test('mapCommandError maps merge conflict output for update and branch commands', () => {
  for (const commandName of ['update', 'switchBranch', 'createBranch', 'createBranchAt']) {
    const result = mapCommandError(commandName, { stderr: 'error: you need to resolve your current index first' })
    assert.equal(result.code, 'MERGE_CONFLICT')
  }
})

test('mapCommandError maps a leftover git index lock regardless of command', () => {
  const result = mapCommandError('save', {
    stderr: "fatal: Unable to create '/tmp/proj/.git/index.lock': File exists."
  })
  assert.equal(result.code, 'REPO_LOCKED')
})

test('mapCommandError maps in-progress merge output regardless of command', () => {
  const result = mapCommandError('update', { stderr: 'fatal: You have not concluded your merge (MERGE_HEAD exists)' })
  assert.equal(result.code, 'MERGE_IN_PROGRESS')
})

test('mapCommandError maps missing tooling output', () => {
  const result = mapCommandError('save', { stderr: 'spawn datalad ENOENT' })
  assert.equal(result.code, 'TOOLING_MISSING')
})

test('mapCommandError maps missing remote output', () => {
  const result = mapCommandError('push', { stderr: 'fatal: No configured push target.' })
  assert.equal(result.code, 'REMOTE_MISSING')
})

test('mapCommandError maps authentication failures', () => {
  const result = mapCommandError('push', { stderr: 'remote: Permission denied. fatal: Authentication failed' })
  assert.equal(result.code, 'AUTH_FAILED')
})

test('mapCommandError maps unavailable content for get', () => {
  const result = mapCommandError('get', { stderr: 'this content is not available from any configured remote' })
  assert.equal(result.code, 'CONTENT_UNAVAILABLE')
})

test('mapCommandError falls back to a generic unknown error', () => {
  const result = mapCommandError('save', { stderr: 'something unexpected happened' })
  assert.equal(result.code, 'UNKNOWN')
  assert.equal(result.technicalDetails, 'something unexpected happened')
})

test('mapCommandError treats a missing stderr as empty text', () => {
  const result = mapCommandError('save', {})
  assert.equal(result.code, 'UNKNOWN')
  assert.equal(result.technicalDetails, '')
})

test('mapCommandError does not misclassify unrelated commands against branch-specific patterns', () => {
  const result = mapCommandError('save', { stderr: "fatal: a branch named 'feature' already exists" })
  assert.equal(result.code, 'UNKNOWN')
})

test('mapCommandError maps a cancelled run to a calm CANCELLED result for any command', () => {
  for (const commandName of ['save', 'cloneInstall', 'get', 'push']) {
    const result = mapCommandError(commandName, { cancelled: true, failed: true, stderr: 'fatal: Unable to create index.lock' })
    assert.equal(result.code, 'CANCELLED')
    assert.match(result.message, /Stopped by you/)
  }
})

test('get errors do not tell users to type datalad CLI commands', () => {
  const forbidden = mapCommandError('get', { stdout: 'get(error): file (forbidden)', stderr: '' })
  const unavailable = mapCommandError('get', { stdout: 'get(error): file (not available)', stderr: '' })
  assert.equal(forbidden.code, 'GET_FORBIDDEN')
  assert.equal(unavailable.code, 'CONTENT_UNAVAILABLE')
  assert.doesNotMatch(forbidden.message, /datalad siblings/)
  assert.doesNotMatch(unavailable.message, /datalad siblings/)
})

test('mapCommandError explains a drop refused because no other copy is verified', () => {
  const result = mapCommandError('drop', {
    stdout: 'drop(error): big.bin (file) [unsafe; Could not verify the existence of the 1 necessary copy.; ' +
      '(Use --reckless availability to override this check, or adjust numcopies.)]\n',
    stderr: ''
  })
  assert.equal(result.code, 'DROP_UNSAFE')
  assert.match(result.message, /nothing was removed/i)
  assert.match(result.technicalDetails, /necessary copy/)
})

test('mapCommandError maps an existing tag name', () => {
  const result = mapCommandError('createTag', { stderr: "fatal: tag 'v1.0' already exists" })
  assert.equal(result.code, 'TAG_EXISTS')
})

test('mapCommandError maps a remote name that is already taken', () => {
  const result = mapCommandError('addRemote', { stderr: "fatal: remote origin already exists." })
  assert.equal(result.code, 'REMOTE_EXISTS')
})

test('mapCommandError maps the real DataLad text for a sibling name that is already known', () => {
  const result = mapCommandError('addRemote', {
    stdout: 'add-sibling(error): . (sibling) [sibling is already known: origin, use `configure` instead?]\n',
    stderr: ''
  })
  assert.equal(result.code, 'REMOTE_EXISTS')
})

test('mapCommandError maps merge refusals to plain language', () => {
  const untracked = mapCommandError('merge', {
    stderr: 'error: The following untracked working tree files would be overwritten by merge:\n\tnew.txt\nPlease move or remove them before you merge.'
  })
  assert.equal(untracked.code, 'MERGE_UNTRACKED_OVERWRITE')
  assert.match(untracked.technicalDetails, /new\.txt/)
  assert.equal(mapCommandError('merge', { stderr: 'fatal: refusing to merge unrelated histories' }).code, 'MERGE_UNRELATED')
  assert.equal(mapCommandError('merge', { stderr: 'error: Your local changes to the following files would be overwritten by merge:\n\ta.txt' }).code, 'WORKTREE_DIRTY')
  assert.equal(mapCommandError('finishMerge', { stderr: 'fatal: Exiting because of an unresolved conflict.' }).code, 'MERGE_UNRESOLVED')
  assert.equal(mapCommandError('finishMerge', { stderr: 'error: Committing is not possible because you have unmerged files.' }).code, 'MERGE_UNRESOLVED')
})

test('mapCommandError maps the texts a refused push to GitHub really prints to AUTH_FAILED', () => {
  for (const text of [
    'remote: Permission to OpenNeuroDatasets/ds003612.git denied to someone.\nfatal: unable to access',
    "fatal: unable to access 'https://github.com/x/y.git/': The requested URL returned error: 403",
    'fatal: Authentication failed for https://github.com/x/y.git/',
    "fatal: could not read Username for 'https://github.com': terminal prompts disabled"
  ]) {
    assert.equal(mapCommandError('push', { stderr: text }).code, 'AUTH_FAILED', text)
    assert.equal(mapCommandError('push', { stdout: text, stderr: '' }).code, 'AUTH_FAILED', `stdout: ${text}`)
  }
})

test('mapCommandError does not call a timeout or a network failure an authentication failure', () => {
  for (const text of ['fatal: unable to access: Operation timed out', 'ssh: Could not resolve hostname github.com', 'Connection timed out after 30000 milliseconds']) {
    assert.notEqual(mapCommandError('push', { stderr: text }).code, 'AUTH_FAILED', text)
  }
  assert.notEqual(mapCommandError('push', { stderr: '', timedOut: true }).code, 'AUTH_FAILED')
})

test('mapCommandError explains a push to a server copy that has the branch open (real datalad output)', () => {
  const text = 'publish(error): . (dataset) [refs/heads/master->origin:refs/heads/master [remote rejected] (branch is currently checked out)]\naction summary:\n  publish (error: 1, notneeded: 1)'
  for (const result of [{ stdout: text, stderr: '' }, { stdout: '', stderr: text }]) {
    const mapped = mapCommandError('push', result)
    assert.equal(mapped.code, 'REMOTE_BRANCH_CHECKED_OUT')
    assert.match(mapped.message, /server/i)
    assert.match(mapped.message, /safe on this computer/)
    // Plain words on screen; the git command is in the copyable note for whoever runs the server.
    assert.doesNotMatch(mapped.message, /receive\.|git config|working folder/)
    assert.match(mapped.copyText, /git config receive\.denyCurrentBranch updateInstead/)
    assert.match(mapped.copyText, /Worldline Desktop/)
  }
  assert.notEqual(mapCommandError('get', { stdout: text, stderr: '' }).code, 'REMOTE_BRANCH_CHECKED_OUT')
})

test('a send refused because the other end has newer saves says to get updates first (real datalad output)', () => {
  for (const why of ['fetch first', 'non-fast-forward']) {
    const stdout = `publish(error): . (dataset) [refs/heads/main->usb:refs/heads/main [rejected] (${why})]\naction summary:\n  publish (error: 1)`
    const mapped = mapCommandError('push', { stdout, stderr: '' })
    assert.equal(mapped.code, 'OTHER_END_AHEAD', why)
    assert.equal(mapped.message, 'There are newer saves at the other end. Press Get updates, then send again.')
  }
})

test('a drive that is not there is named, for Send and for Get updates (real datalad output)', () => {
  const said = "fatal: '/Volumes/USB/study' does not appear to be a git repository\nfatal: Could not read from remote repository."
  for (const [command, result] of [['push', { stdout: '', stderr: said }], ['update', { stdout: `update(error): . (dataset) [Fetch failed: ${said}]`, stderr: '' }]]) {
    const mapped = mapCommandError(command, result)
    assert.equal(mapped.code, 'OTHER_END_MISSING', command)
    assert.equal(mapped.message, 'The other end was not found: /Volumes/USB/study. Is the drive plugged in, or the share connected?')
  }
})

test('a conflict from Get updates says where to decide', () => {
  const stdout = 'update(ok): . (dataset)\nAuto-merging results.csv\nCONFLICT (content): Merge conflict in results.csv'
  const mapped = mapCommandError('update', { stdout, stderr: stdout })
  assert.equal(mapped.code, 'MERGE_CONFLICT')
  assert.equal(mapped.message, 'You and someone else changed the same file. Choose which version to keep on the Save tab.')
})
