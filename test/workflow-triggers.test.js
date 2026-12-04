import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const read = (name) =>
  readFile(new URL(`../.github/workflows/${name}.yml`, import.meta.url), 'utf8')

const perCommit = ['smoke-cross-platform', 'security-checks']

for (const name of perCommit) {
  test(`${name}: pushes only on main, still runs on PRs, and cancels superseded runs`, async () => {
    const workflow = await read(name)
    assert.match(workflow, /push:\s*\n\s*branches:\s*\n\s*- main\b/)
    assert.doesNotMatch(workflow, /- '\*\*'\n\s*(pull_request|paths)/)
    assert.match(workflow, /pull_request:/)
    assert.match(workflow, /concurrency:\s*\n\s*group: \$\{\{ github\.workflow \}\}-\$\{\{ github\.ref \}\}\s*\n\s*cancel-in-progress: true/)
  })
}

// The coverage run repeats the tests the pull request already runs, and takes a quarter of an hour: it follows the merge.
test('coverage runs after the merge, not while a pull request waits', async () => {
  const workflow = await read('test-coverage')
  assert.match(workflow, /push:\s*\n\s*branches:\s*\n\s*- main\b/)
  assert.doesNotMatch(workflow, /pull_request/)
})

test('smoke skips docs-only commits', async () => {
  const workflow = await read('smoke-cross-platform')
  assert.match(workflow, /paths-ignore:[^]*- 'docs\/\*\*'[^]*- '\*\*\.md'/)
})

// A leaked secret can land in a docs-only commit, so the scan must never be path-filtered.
test('security checks are never path-filtered', async () => {
  assert.doesNotMatch(await read('security-checks'), /paths(-ignore)?:/)
})

// Most of src/datalad is tested against real git-annex and DataLad: without them those tests skip, and the coverage
// number says nothing. Installed from a hash-locked list.
test('the coverage job has git-annex and DataLad, hash-locked', async () => {
  const workflow = await read('test-coverage')
  assert.match(workflow, /pip" install --require-hashes -r build\/coverage-requirements\.txt/)
  assert.ok(workflow.indexOf('coverage-requirements') < workflow.indexOf('npm run test:coverage'))
  const lock = await readFile(new URL('../build/coverage-requirements.txt', import.meta.url), 'utf8')
  for (const pin of [/^datalad==1\.8\.0 /m, /^git-annex==10\.20261026 /m, /--hash=sha256:[0-9a-f]{64}/]) {
    assert.match(lock, pin)
  }
})
