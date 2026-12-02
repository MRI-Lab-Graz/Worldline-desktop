// Windows (and the simulation of it): git-annex keeps every dataset on an adjusted branch.
import { execFileSync } from 'node:child_process'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const git = (cwd, ...args) => execFileSync('git', ['-C', cwd, ...args], { encoding: 'utf8', stdio: 'pipe' }).trim()

// Can this computer have a dataset on a plain branch at all?
export function onlyAdjusted() {
  try {
    const dir = mkdtempSync(join(tmpdir(), 'dlad-crippled-'))
    git(dir, 'init', '-q')
    git(dir, 'annex', 'init', '-q')
    return git(dir, 'config', '--type=bool', 'annex.crippledfilesystem') === 'true'
  } catch {
    return false
  }
}

// What was committed by hand on an adjusted branch reaches the branch underneath, the one that is sent, only this way.
export function settle(dir) {
  if (git(dir, 'branch', '--show-current').startsWith('adjusted/')) {
    git(dir, 'annex', 'sync', '--no-commit', '--no-pull', '--no-push', '--no-content')
  }
}
