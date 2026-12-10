// Real git and the real runner: connecting a remote only to download never takes over a place for saves that exists.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtemp } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'

async function makeRepo() {
  const root = await mkdtemp(join(tmpdir(), 'dlad-track-'))
  const dir = join(root, 'study')
  const git = (...args) => execFileSync('git', args, { cwd: dir, encoding: 'utf8', stdio: 'pipe' }).trim()
  const gitOr = (fallback, ...args) => { try { return git(...args) } catch { return fallback } }
  execFileSync('git', ['init', '-q', '-b', 'main', dir])
  git('config', 'user.email', 'ana@example.org')
  git('config', 'user.name', 'Ana')
  git('config', 'commit.gpgsign', 'false')
  git('commit', '-q', '--allow-empty', '-m', 'start')
  for (const name of ['backup', 'openneuro']) {
    execFileSync('git', ['clone', '-q', '--bare', dir, join(root, `${name}.git`)])
    git('remote', 'add', name, join(root, `${name}.git`))
    git('fetch', '-q', name)
  }
  return { dir, git, gitOr }
}

const adapter = new DataLadAdapter({ runner: new ProcessRunner() })

test('with a place for saves already, a read-only connect is refused and changes nothing', async () => {
  const { dir, git, gitOr } = await makeRepo()
  git('branch', '--set-upstream-to=backup/main')
  await assert.rejects(adapter.trackRemote(dir, 'openneuro', { accepts: 'no' }),
    /^Error: This project already has a place for its saves, and that stays as it is\.$/)
  assert.equal(git('rev-parse', '--abbrev-ref', '@{upstream}'), 'backup/main')
  assert.equal(gitOr('unset', 'config', '--local', 'worldline.sourceAccepts'), 'unset')
})

test('without one, a read-only connect follows the remote and remembers "no"', async () => {
  const { dir, git } = await makeRepo()
  assert.deepEqual(await adapter.trackRemote(dir, 'openneuro', { accepts: 'no' }), { ok: true, upstream: 'openneuro/main' })
  assert.equal(git('rev-parse', '--abbrev-ref', '@{upstream}'), 'openneuro/main')
  assert.equal(git('config', '--local', 'worldline.sourceAccepts'), 'no')
})
