// Real DataLad and git-annex: two people share a study with a participant folder through one backup folder.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdtemp, readdir, readFile, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from './helpers-annex-part.js'
import { DataLadAdapter } from '../src/datalad/adapter.js'

const has = (command, args = ['--version']) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = has('datalad') && has('git', ['annex', 'version']) ? false : 'needs DataLad and git-annex'
process.env.GIT_AUTHOR_NAME ??= 'x'
process.env.GIT_AUTHOR_EMAIL ??= 'x@x.io'
process.env.GIT_COMMITTER_NAME ??= 'x'
process.env.GIT_COMMITTER_EMAIL ??= 'x@x.io'
const sh = (cwd, command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' })
// Git for Windows checks text files out with CRLF line endings.
const text = async (file) => (await readFile(file, 'utf8')).replaceAll('\r\n', '\n')

// Windows keeps every dataset on an adjusted branch; `git annex adjust` gives the same here.
const adjust = (...folders) => folders.forEach((folder) => sh(folder, 'git', 'annex', 'adjust', '--unlock'))

async function shared({ adjusted = false } = {}) {
  const adapter = new DataLadAdapter()
  const root = await mkdtemp(join(tmpdir(), 'two people '))
  const mine = join(root, 'mine')
  const theirs = join(root, 'theirs')
  const backup = join(root, 'usb')
  const ok = async (command, request) => {
    const result = await adapter.runCommand(command, request)
    assert.equal(result.ok, true, `${command}: ${result.userError?.message} ${result.stderr || result.stdout}`)
    return result
  }
  const save = (projectPath, message) => ok('save', { projectPath, message })
  await ok('createProject', { targetPath: mine, procedure: 'text2git' })
  await ok('createSubdataset', { projectPath: mine, relativePath: 'sub-01', procedure: 'text2git' })
  await writeFile(join(mine, 'sub-01', 'notes.txt'), 'first\n')
  await save(mine, 'first participant')
  if (adjusted) adjust(join(mine, 'sub-01'), mine)
  await adapter.prepareFolderRemote(backup)
  await ok('addRemote', { projectPath: mine, remoteName: 'usb', url: backup })
  await adapter.prepareSubjectRemotes(mine, { remoteName: 'usb' })
  await ok('push', { projectPath: mine, remoteName: 'usb' })
  await ok('cloneInstall', { source: backup, targetPath: theirs })
  if (adjusted) adjust(join(theirs, 'sub-01'), theirs)
  const colleagueSends = async (name, text) => {
    await writeFile(join(theirs, 'sub-01', name), text)
    await save(theirs, `colleague ${name}`)
    await ok('push', { projectPath: theirs, remoteName: 'origin' })
  }
  const status = () => adapter.getWorkingTreeStatus(mine)
  const freshCopy = async () => {
    const third = join(root, 'third')
    await ok('cloneInstall', { source: backup, targetPath: third })
    return join(third, 'sub-01')
  }
  return { adapter, root, mine, theirs, backup, ok, save, colleagueSends, status, freshCopy }
}

for (const adjusted of [false, true]) {
  const kind = adjusted ? ' (as on Windows)' : ''

  test('Get updates brings a colleague’s files into the participant folder, and nothing is left to save' + kind, { skip }, async () => {
    const { mine, ok, colleagueSends, status } = await shared({ adjusted })
    await colleagueSends('theirs.txt', 'from the colleague\n')
    await writeFile(join(mine, 'README.md'), 'mine\n')
    await ok('save', { projectPath: mine, message: 'readme' })
    await ok('update', { projectPath: mine })
    assert.equal(await text(join(mine, 'sub-01', 'theirs.txt')), 'from the colleague\n')
    assert.deepEqual((await status()).files, [])
  })

  test('two people adding to the same participant: both are kept and can be sent' + kind, { skip }, async () => {
    const { mine, ok, save, colleagueSends, status, freshCopy } = await shared({ adjusted })
    await colleagueSends('theirs.txt', 'theirs\n')
    await writeFile(join(mine, 'sub-01', 'mine.txt'), 'mine\n')
    await save(mine, 'mine')
    await ok('update', { projectPath: mine })
    assert.deepEqual((await status()).files, [])
    assert.deepEqual((await status()).conflicts, [])
    await ok('push', { projectPath: mine, remoteName: 'usb' })
    const copy = await freshCopy()
    assert.deepEqual((await readdir(copy)).filter((name) => name.endsWith('.txt')).sort(), ['mine.txt', 'notes.txt', 'theirs.txt'])
  })

  test('two people changing the same file of a participant: both versions are kept and named' + kind, { skip }, async () => {
    const { mine, ok, save, colleagueSends } = await shared({ adjusted })
    await colleagueSends('notes.txt', 'theirs\n')
    await writeFile(join(mine, 'sub-01', 'notes.txt'), 'mine\n')
    await save(mine, 'mine')
    const updated = await ok('update', { projectPath: mine })
    const warning = updated.warnings.find((entry) => entry.code === 'BOTH_VERSIONS_KEPT')
    assert.match(warning?.message ?? '', /sub-01\/notes\.variant-/)
    const texts = await Promise.all((await readdir(join(mine, 'sub-01'))).filter((name) => name.startsWith('notes')).map((name) => text(join(mine, 'sub-01', name))))
    assert.deepEqual(texts.sort(), ['mine\n', 'theirs\n'])
  })

  test('Send sends nothing when a participant folder has newer saves at the other end' + kind, { skip }, async () => {
    const { adapter, mine, backup, save, colleagueSends } = await shared({ adjusted })
    await colleagueSends('theirs.txt', 'theirs\n')
    await writeFile(join(mine, 'sub-01', 'mine.txt'), 'mine\n')
    await save(mine, 'mine')
    // The top folder alone would be accepted: only the participant is behind.
    sh(mine, 'git', 'fetch', '-q', 'usb')
    sh(mine, 'git', 'merge', '-q', '-s', 'ours', '--no-edit', 'usb/' + sh(mine, 'git', 'branch', '--show-current').trim().replace(/^adjusted\/(.*)\(.*$/, '$1'))
    const before = sh(backup, 'git', 'rev-parse', 'HEAD')
    const sent = await adapter.runCommand('push', { projectPath: mine, remoteName: 'usb' })
    assert.equal(sent.ok, false)
    assert.equal(sent.userError.code, 'OTHER_END_AHEAD')
    assert.equal(sh(backup, 'git', 'rev-parse', 'HEAD'), before)
  })
}
