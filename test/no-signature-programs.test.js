// With log.showSignature set, git runs the repository's gpg.program while merely reading history. Switched off for
// every command the app starts, not call by call.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProcessRunner } from '../src/datalad/process-runner.js'

test('a repository that asks git to check signatures is overruled', async () => {
  const dir = join(await mkdtemp(join(tmpdir(), 'dlad-signature-')), 'repo')
  execFileSync('git', ['init', '-q', dir])
  execFileSync('git', ['-C', dir, 'config', 'log.showSignature', 'true'])
  const result = await new ProcessRunner().run('git', ['-C', dir, 'config', '--get', 'log.showSignature'])
  assert.equal(result.stdout.trim(), 'false')
})
