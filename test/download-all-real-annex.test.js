// A fresh copy of a study with a participant folder: the data in it counts as missing, and "everything" includes it.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdtemp, readFile, writeFile } from 'node:fs/promises'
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
const BRAIN = Buffer.from(Array.from({ length: 4096 }, (_, i) => (i * 7) % 256))

test('data missing in participant folders is counted, and downloading everything gets it', { skip }, async () => {
  const adapter = new DataLadAdapter()
  const root = await mkdtemp(join(tmpdir(), 'download all '))
  const source = join(root, 'study')
  const copy = join(root, 'copy')
  const ok = async (command, request) => {
    const result = await adapter.runCommand(command, request)
    assert.equal(result.ok, true, `${command}: ${result.stderr || result.stdout}`)
  }
  await ok('createProject', { targetPath: source, procedure: 'text2git' })
  await ok('createSubdataset', { projectPath: source, relativePath: 'sub-01', procedure: 'text2git' })
  await writeFile(join(source, 'sub-01', 'T1w.bin'), BRAIN)
  await ok('save', { projectPath: source, message: 'first participant' })
  await ok('cloneInstall', { source, targetPath: copy })

  assert.equal((await adapter.getProjectHealth(copy)).missingContentCount, 1)
  await ok('get', { projectPath: copy, paths: [] })
  assert.deepEqual(await readFile(join(copy, 'sub-01', 'T1w.bin')), BRAIN)
  assert.equal((await adapter.getProjectHealth(copy)).missingContentCount, 0)
})
