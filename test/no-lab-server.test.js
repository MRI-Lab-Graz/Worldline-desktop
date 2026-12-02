import test from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// What a user reads must not suggest one lab's real server.
const LAB = /MRI-Lab_Repository|datalad\/mri|ssh:\/\/datalad|Datalad.server/i

for (const file of ['src/gui/renderer/index.html', 'docs/install.md', 'docs/server-setup.md', 'scripts/docs-screenshots.mjs']) {
  test(`${file} suggests no real lab server`, () => {
    const hits = readFileSync(new URL(`../${file}`, import.meta.url), 'utf8').split('\n').filter((line) => LAB.test(line))
    assert.deepEqual(hits, [])
  })
}
