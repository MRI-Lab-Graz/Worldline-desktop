// A saved file must stay editable: people open it in jamovi, Excel and so on, and "permission denied" is not an answer.
import test from './helpers-annex-part.js'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { appendFile, mkdtemp, writeFile } from 'node:fs/promises'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ProcessRunner } from '../src/datalad/process-runner.js'

const config = join(mkdtempSync(join(tmpdir(), 'dlad-edit-config-')), 'gitconfig')
writeFileSync(config, '[user]\n\tname = Ana\n\temail = ana@example.org\n[init]\n\tdefaultBranch = main\n')
process.env.GIT_CONFIG_GLOBAL = config

const has = (command, args) => { try { execFileSync(command, args, { stdio: 'ignore' }); return true } catch { return false } }
const skip = !has('git', ['annex', 'version']) && 'git-annex is needed'

test('a file added to the annex by the app can still be written to', { skip }, async () => {
  const dir = await mkdtemp(join(tmpdir(), 'dlad-edit-'))
  const runner = new ProcessRunner()
  const run = (...args) => runner.run('git', args, { cwd: dir })
  assert.equal((await run('init', '-q')).failed, false)
  assert.equal((await run('annex', 'init', '-q')).failed, false)
  await writeFile(join(dir, 'data.omv'), 'first\n')
  assert.equal((await run('annex', 'add', 'data.omv')).failed, false)
  await appendFile(join(dir, 'data.omv'), 'second\n') // throws EACCES when the file is a read-only link
})
