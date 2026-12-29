// On Windows git calls a saved participant folder "modified": Send must see that nothing is unsaved, and only then.
import { execFileSync } from 'node:child_process'
import assert from 'node:assert/strict'
import { mkdtemp, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from './helpers-annex-part.js'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { gateSend } from '../src/datalad/prism-gate.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const has = (command, args = ['--version']) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = has('datalad') && has('git', ['annex', 'version']) ? false : 'needs DataLad and git-annex'
process.env.GIT_AUTHOR_NAME ??= 'x'
process.env.GIT_AUTHOR_EMAIL ??= 'x@x.io'
process.env.GIT_COMMITTER_NAME ??= 'x'
process.env.GIT_COMMITTER_EMAIL ??= 'x@x.io'
const sh = (cwd, command, ...args) => execFileSync(command, args, { cwd, encoding: 'utf8', stdio: 'pipe' })

test('Send accepts saved participant folders on adjusted branches, and still refuses unsaved files in them', { skip }, async () => {
  const adapter = new DataLadAdapter()
  const project = join(await mkdtemp(join(tmpdir(), 'send gate ')), 'study')
  const ok = async (command, request) => {
    const result = await adapter.runCommand(command, request)
    assert.equal(result.ok, true, `${command}: ${result.stderr || result.stdout}`)
  }
  await ok('createProject', { targetPath: project, procedure: 'text2git' })
  await ok('createSubdataset', { projectPath: project, relativePath: 'sub-01', procedure: 'text2git' })
  await writeFile(join(project, 'dataset_description.json'), '{"Name":"s","BIDSVersion":"1.9.0"}\n')
  await ok('save', { projectPath: project, message: 'study' })
  for (const folder of [join(project, 'sub-01'), project]) sh(folder, 'git', 'annex', 'adjust', '--unlock')
  await writeFile(join(project, 'sub-01', 'notes.txt'), 'first\n')
  await ok('save', { projectPath: project, message: 'notes' })
  const gate = () => gateSend({ runner: new ProcessRunner(), projectPath: project, verdict: 'valid' })

  assert.match(sh(project, 'git', 'status', '--porcelain'), /sub-01/) // what made Send refuse
  assert.deepEqual(await gate(), { allow: true })

  await writeFile(join(project, 'sub-01', 'notes.txt'), 'changed\n')
  assert.equal((await gate()).result.userError.code, 'SEND_UNSAVED')
})
