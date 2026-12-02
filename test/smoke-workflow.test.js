import test from 'node:test'
import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'

const workflow = await readFile(
  new URL('../.github/workflows/smoke-cross-platform.yml', import.meta.url),
  'utf8'
)

// datalad-installer's macOS git-annex is an Intel-only dmg, so on Apple
// silicon runners it installs Rosetta first, and that step preceded silent
// job deaths in CI. Homebrew ships a native arm64 bottle instead.
test('macOS smoke job installs git-annex natively via Homebrew, bottle only', () => {
  assert.match(workflow, /brew install --force-bottle git-annex/)
})

test('datalad-installer (Intel-only git-annex on macOS) is Windows-only', () => {
  const step = workflow.split('- name:').find((s) => s.includes('datalad-installer --sudo'))
  assert.ok(step, 'expected a step running datalad-installer for git-annex')
  assert.match(step, /if: runner\.os == 'Windows'/)
})

test('no leftover PATH step sourcing the datalad-installer env file', () => {
  assert.doesNotMatch(workflow, /dl-env\.sh"\s*$\s*echo/m)
  assert.ok(!workflow.includes('source "${{ runner.temp }}/dl-env.sh"'))
})

test('smoke job launches the packaged app after building it, on both OSes', () => {
  const buildAt = workflow.indexOf('npm run package:dir')
  const runAt = workflow.indexOf('e2e/packaged.e2e.mjs')
  assert.ok(buildAt !== -1 && runAt > buildAt, 'packaged spec must run after package:dir')
  assert.match(workflow, /DLAD_APP_EXECUTABLE: dist\/win-unpacked\/Worldline Desktop\.exe/)
  assert.match(
    workflow,
    /DLAD_APP_EXECUTABLE: dist\/mac-arm64\/Worldline Desktop\.app\/Contents\/MacOS\/Worldline Desktop/
  )
})

// "latest" broke CI on 2026-11-18: DataLad's mirror announced git-annex 10.20261113 but never published its Windows
// installer (404 on the mirror and on GitHub). The smoke job installs the version the Windows install script pins.
test('the Windows smoke job installs the git-annex version pinned in windows-install.cmd, not "latest"', async () => {
  const cmd = await readFile(new URL('../scripts/windows/windows-install.cmd', import.meta.url), 'utf8')
  const pinned = /\$GitAnnexVersion = '([\d.]+)'/.exec(cmd)?.[1]
  assert.ok(pinned, 'windows-install.cmd pins a git-annex version')
  const step = workflow.split('- name:').find((s) => s.includes('datalad-installer --sudo'))
  assert.ok(step.includes(`git-annex=${pinned} -m datalad/packages`), `expected git-annex=${pinned}`)
})

// One runner took over an hour on Windows (git and git-annex start slowly there). The unit tests are dealt out to
// parallel jobs; the slow real-git-annex tests run on a pull request only when something they test changed, and every
// night; e2e and packaging get a job of their own.
const changesJob = workflow.slice(workflow.indexOf('  changes:'), workflow.indexOf('  smoke:'))
const partList = (name) => [...changesJob.matchAll(new RegExp(`${name}-\\d+`, 'g'))].map((m) => m[0])
const step = (title) => workflow.split('- name:').find((s) => s.includes(title))

test('a "changes" job chooses the parts: the real-annex ones only when src/datalad or those tests changed, always off pull requests', () => {
  assert.ok(changesJob.length > 0, 'expected a changes job before the smoke job')
  assert.match(workflow, /needs: changes/)
  assert.match(workflow, /part: \$\{\{ fromJSON\(needs\.changes\.outputs\.parts\) \}\}/)
  for (const path of ['src/datalad/', 'real-annex', '\\.github/workflows/smoke', 'package']) {
    assert.ok(changesJob.includes(path), `a change to ${path} must run the real-annex tests`)
  }
  assert.match(changesJob, /"\$EVENT" != pull_request/) // pushes to main and the nightly run everything
  assert.match(changesJob, /fetch-depth: 0/)
  assert.doesNotMatch(changesJob.slice(changesJob.indexOf('run:')), /\$\{\{/) // event data goes through env, not into the script
})

test('the unit tests and the real-annex tests are sharded, and every shard count matches its part list', () => {
  const unit = partList('unit')
  const annex = partList('annex')
  assert.ok(unit.length >= 1 && annex.length >= 2)
  assert.match(step('Run unit smoke tests'), new RegExp(`--test-shard="\\$\\{PART#unit-\\}/${unit.length}"`))
  assert.match(step('Run unit smoke tests'), /grep -v real-annex/)
  assert.match(step('Run real git-annex tests'), new RegExp(`--test-shard="\\$\\{PART#annex-\\}/${annex.length}"`))
  assert.match(step('Run real git-annex tests'), /grep real-annex/)
  assert.match(step('Run unit smoke tests'), /if: startsWith\(matrix\.part, 'unit-'\)/)
  assert.match(step('Run real git-annex tests'), /if: startsWith\(matrix\.part, 'annex-'\)/)
  assert.match(step('Run UI e2e tests'), /if: matrix\.part == 'e2e'/)
})

test('the full set runs every night', () => {
  assert.match(workflow, /schedule:\s*\n\s*- cron: '[^']+'/)
})

test('the packaging check runs in the e2e job only, so it is built once', () => {
  for (const title of ['Run packaging smoke build', 'Run packaged app smoke test (Windows)', 'Run packaged app smoke test (macOS)']) {
    assert.match(step(title), /matrix\.part == 'e2e'/, title)
  }
})
