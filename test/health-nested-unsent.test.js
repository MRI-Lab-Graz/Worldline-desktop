import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DataLadAdapter } from '../src/datalad/adapter.js'

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, '-c', 'user.name=t', '-c', 'user.email=t@example.org', '-c', 'protocol.file.allow=always', ...args], { stdio: 'pipe' })

function repo(path) {
  execFileSync('git', ['init', '-q', '-b', 'main', path])
  writeFileSync(join(path, 'a.txt'), 'a\n')
  git(path, 'add', '.')
  git(path, 'commit', '-qm', 'first')
  return path
}

test('a save that was not sent from a nested folder counts as not sent', async () => {
  const root = mkdtempSync(join(tmpdir(), 'dlad-nested-'))
  const server = repo(join(root, 'server'))
  git(server, 'submodule', 'add', '-q', repo(join(root, 'subsource')), 'sub-01')
  git(server, 'commit', '-qm', 'add subject')
  const project = join(root, 'project')
  git(root, 'clone', '-q', '--recurse-submodules', server, project)
  const adapter = new DataLadAdapter()
  assert.equal((await adapter.getProjectHealth(project)).ahead, 0)

  const sub = join(project, 'sub-01')
  writeFileSync(join(sub, 'b.txt'), 'b\n')
  git(sub, 'add', '.')
  git(sub, 'commit', '-qm', 'only in the subject')
  assert.equal((await adapter.getProjectHealth(project)).ahead, 1)
})

test('"all is well" is shown in green', () => {
  const css = readFileSync(new URL('../src/gui/renderer/styles.css', import.meta.url), 'utf8')
  for (const name of ['status-chip-good', 'state-success']) {
    const rule = new RegExp(`\\.${name} \\{[^}]*\\}`).exec(css)[0]
    assert.match(rule, /color: #1f6b34;/, name)
    assert.match(rule, /background: #e3f3e6;/, name)
  }
})
