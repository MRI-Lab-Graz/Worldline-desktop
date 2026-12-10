// Whether this computer lets a test make a symlink (on Windows: Developer Mode on, or an administrator). Use as
// `{ skip: skipUnlessSymlinks }`; the test then runs wherever it can and is skipped, with the reason, where it cannot.
import { mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

function probe() {
  const dir = mkdtempSync(join(tmpdir(), 'dlad-symlink-probe-'))
  try {
    writeFileSync(join(dir, 'target'), '')
    symlinkSync(join(dir, 'target'), join(dir, 'link'))
    return true
  } catch {
    return false
  } finally {
    rmSync(dir, { recursive: true, force: true })
  }
}

export const symlinksWork = probe()
export const skipUnlessSymlinks = symlinksWork ? false : 'symlinks need privileges'
