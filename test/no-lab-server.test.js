import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { readFileSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// The repository is public, and every release carries all of it: one lab's real server, how it is set up, or a
// developer's own computer must not be in any file. Use neutral examples (ssh://lab-server/data/lab-repository).
const REAL = /MRI-Lab_Repository|datalad\/mri|ssh:\/\/(datalad|mri)\b|Datalad-server|\b143\.50\.\d|\bkarl@|\/Users\/karl|\/Volumes\/Evo|domain users|When we looked \(/i

const root = fileURLToPath(new URL('..', import.meta.url))
const self = 'test/no-lab-server.test.js'

test('no tracked file names a real lab server or a developer\'s own computer', () => {
  const files = execFileSync('git', ['ls-files', '-z'], { cwd: root, encoding: 'utf8' }).split('\0')
    .filter((file) => file && file !== self && !/\.(png|gif|ico|icns)$/.test(file))
  assert.ok(files.length > 100, `only ${files.length} files`)
  const hits = files.flatMap((file) => readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split('\n')
    .flatMap((line, index) => REAL.test(line) ? [`${file}:${index + 1}`] : []))
  assert.deepEqual(hits, [])
})
