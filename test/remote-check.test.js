// "Check the server": real git against a folder that plays the server. It must learn what is new without changing
// anything of the person's, and never claim an answer it did not get.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, existsSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'

for (const who of ['AUTHOR', 'COMMITTER']) {
  process.env[`GIT_${who}_NAME`] = 'x'
  process.env[`GIT_${who}_EMAIL`] = 'x@x.io'
}
const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function study() {
  const base = mkdtempSync(join(tmpdir(), 'dlad-check ü-'))
  const server = join(base, 'server.git')
  git(base, 'init', '-q', '--bare', '-b', 'main', server)
  const mine = join(base, 'mine')
  git(base, 'clone', '-q', server, mine)
  git(mine, 'checkout', '-q', '-B', 'main')
  writeFileSync(join(mine, 'a.txt'), 'one\n')
  git(mine, 'add', '.'); git(mine, 'commit', '-qm', 'one'); git(mine, 'push', '-q', '-u', 'origin', 'main')
  const other = join(base, 'other')
  git(base, 'clone', '-q', server, other)
  writeFileSync(join(other, 'b.txt'), 'two\n')
  git(other, 'add', '.'); git(other, 'commit', '-qm', 'two'); git(other, 'push', '-q', 'origin', 'HEAD:main')
  git(other, 'push', '-q', 'origin', 'HEAD:refs/heads/side')
  return { base, server, mine }
}

test('a check learns of new saves and changes no file, branch or tag of the person', async () => {
  const { mine } = study()
  const adapter = new DataLadAdapter()
  assert.equal((await adapter.getProjectHealth(mine)).behind, 0) // what this computer last heard
  const head = git(mine, 'rev-parse', 'HEAD')

  assert.deepEqual(await adapter.checkRemote(mine), { ok: true })

  assert.equal((await adapter.getProjectHealth(mine)).behind, 1)
  assert.equal(git(mine, 'rev-parse', 'HEAD'), head)
  assert.equal(git(mine, 'status', '--porcelain'), '')
  assert.equal(existsSync(join(mine, 'b.txt')), false)
  assert.equal(git(mine, 'tag'), '')
  assert.doesNotMatch(git(mine, 'branch', '-r'), /side/) // only the tracked branch is asked for
})

test('the project\'s own hooks do not run during a check', { skip: process.platform === 'win32' }, async () => {
  const { mine, base } = study()
  const mark = join(base, 'hook-ran')
  const hook = join(mine, '.git', 'hooks', 'reference-transaction')
  writeFileSync(hook, `#!/bin/sh\ntouch '${mark}'\n`)
  chmodSync(hook, 0o755)
  assert.deepEqual(await new DataLadAdapter().checkRemote(mine), { ok: true })
  assert.equal(existsSync(mark), false)
})

test('a server that cannot be reached is not checked, with a plain reason and no raw error', async () => {
  const { mine, base } = study()
  git(mine, 'remote', 'set-url', 'origin', join(base, 'gone', 'secret-token.git'))
  const result = await new DataLadAdapter().checkRemote(mine)
  assert.equal(result.ok, false)
  assert.equal(result.reason, 'The other end was not found. Is the drive plugged in, or the share connected?')
  assert.doesNotMatch(JSON.stringify(result), /secret-token/)
})

test('without a connected server there is nothing to check', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'dlad-check-alone-'))
  git(dir, 'init', '-q', '-b', 'main')
  git(dir, 'commit', '-qm', 'x', '--allow-empty')
  assert.equal(await new DataLadAdapter().upstreamOf(dir), null)
  assert.deepEqual(await new DataLadAdapter().checkRemote(dir), { ok: false, reason: 'No server is connected.' })
})

test('git is told never to ask for a password, to give up after a while and to run no ext:: helper', async () => {
  const calls = []
  const answers = { 'branch --show-current': 'main\n', 'config --get branch.main.remote': 'origin\n', 'config --get branch.main.merge': 'refs/heads/main\n', 'remote get-url origin': 'ssh://lab/study\n' }
  const runner = {
    run: async (command, args, options = {}) => {
      const line = args.slice(2).join(' ')
      calls.push({ args, options })
      if (args.includes('fetch')) return { failed: true, exitCode: 128, stdout: '', stderr: 'git@lab: Permission denied (publickey).' }
      return { failed: false, exitCode: 0, stdout: answers[line] ?? '', stderr: '' }
    }
  }
  const result = await new DataLadAdapter({ runner }).checkRemote('/p')
  assert.deepEqual(result, { ok: false, reason: 'The server asked for a password, and a check never asks for one.' })
  const fetch = calls.find((c) => c.args.includes('fetch'))
  const line = fetch.args.join(' ')
  for (const part of ['core.hooksPath=/dev/null', 'protocol.ext.allow=never', 'gc.auto=0', 'maintenance.auto=false', 'core.askPass=', '--no-tags', '--no-recurse-submodules', '--refmap= ', '-- origin +refs/heads/main:refs/remotes/origin/main']) {
    assert.ok(line.includes(part), `${part} in: ${line}`)
  }
  assert.deepEqual(fetch.options.env, { GIT_TERMINAL_PROMPT: '0', GIT_ASKPASS: '', SSH_ASKPASS_REQUIRE: 'never', GCM_INTERACTIVE: 'never' })
  assert.equal(fetch.options.timeoutMs, 20_000)
})
