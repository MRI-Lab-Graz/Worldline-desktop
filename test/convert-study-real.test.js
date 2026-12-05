// Real git, DataLad and git-annex. A study folder the person already has becomes a project without any of their files
// being saved; opening it nests nothing (nesting saves), and the first Save sets up all its BIDS folders.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdir, mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'

const has = (command, args = ['--version']) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = has('datalad') && has('git', ['annex', 'version']) ? false : 'needs DataLad and git-annex'
process.env.GIT_AUTHOR_NAME ??= 'x'
process.env.GIT_AUTHOR_EMAIL ??= 'x@x.io'
process.env.GIT_COMMITTER_NAME ??= 'x'
process.env.GIT_COMMITTER_EMAIL ??= 'x@x.io'
const file = async (root, path, text = 'a\n') => {
  await mkdir(join(root, path, '..'), { recursive: true })
  await writeFile(join(root, path), text)
}
const saved = (root) => execFileSync('git', ['-C', root, 'ls-tree', '--name-only', 'HEAD'], { encoding: 'utf8' }).split(/\r?\n/).filter(Boolean).sort()

test('converting a study saves none of its files; the first Save nests its BIDS folders, later ones only new subjects', { skip }, async () => {
  const root = join(await mkdtemp(join(tmpdir(), 'convert ')), 'müller study')
  for (const path of ['dataset_description.json', 'notes.txt', 'sub-01/a.tsv', 'rawdata/b.tsv', 'derivatives/c.tsv']) await file(root, path)
  const adapter = new DataLadAdapter()
  const find = async (at) => (await adapter.findUnnestedBidsCandidates(root, { onlyNew: true, at })).sort()

  assert.equal((await adapter.runCommand('createProject', { targetPath: root, procedure: 'text2git', force: true })).ok, true)
  assert.deepEqual(saved(root).filter((name) => !['.datalad', '.gitattributes'].includes(name)), [])
  assert.deepEqual(await find('open'), [])
  assert.deepEqual(await find('save'), ['rawdata', 'sub-01'])

  assert.equal((await adapter.runCommand('nestSubdatasets', { projectPath: root, relativePaths: await find('save'), procedure: 'text2git' })).ok, true)
  assert.equal((await adapter.runCommand('save', { projectPath: root, message: 'first' })).ok, true)
  assert.ok(existsSync(join(root, 'sub-01', '.git')))
  assert.ok(saved(root).includes('notes.txt'))

  await file(root, 'sub-02/a.tsv')
  await file(root, 'sourcedata/d.tsv')
  assert.deepEqual(await find('save'), ['sub-02'])
  assert.deepEqual(await find('open'), ['sourcedata', 'sub-02'])
})

test('inspectBidsCandidate says what kind of study a folder is, and whether it already uses Git or DataLad', async () => {
  const base = await mkdtemp(join(tmpdir(), 'kind '))
  const adapter = new DataLadAdapter()
  const kind = async (name, ...files) => {
    for (const path of files) await file(join(base, name), path)
    const { study, subjects, isRepository, isDirectory } = await adapter.inspectBidsCandidate(join(base, name))
    return { study, subjects, isRepository, isDirectory }
  }
  const plain = { study: 'plain', subjects: 0, isRepository: false, isDirectory: true }
  assert.deepEqual(await kind('ordinary', 'code/x.py', 'participants.tsv'), plain) // not BIDS for a code folder alone
  assert.deepEqual(await kind('marker', 'dataset_description.json'), { ...plain, study: 'bids' })
  assert.deepEqual(await kind('subjects', 'sub-01/a', 'sub-02/a'), { ...plain, subjects: 2 }) // subject folders alone: ask
  assert.deepEqual(await kind('lone', 'project.json', 'sub-01/a'), { ...plain, subjects: 1 })
  assert.deepEqual(await kind('prism', 'dataset_description.json', 'project.json'), { ...plain, study: 'prism' })
  assert.equal((await kind('git', '.git/HEAD')).isRepository, true)
  assert.equal((await kind('lad', '.datalad/config')).isRepository, true)
  await file(base, 'a-file')
  assert.equal((await adapter.inspectBidsCandidate(join(base, 'a-file'))).isDirectory, false)
})
