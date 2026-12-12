import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdir, mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { checkProject, gateSave, gateSend, inspectProject, interpretReport } from '../src/datalad/prism-gate.js'

// Real reports of prism-validator 1.20.0 (`--format json`), captured with test/fixtures/prism-validator/.
const fixture = (name) => readFile(new URL(`./fixtures/prism-validator/${name}.json`, import.meta.url), 'utf8')
const validReport = { valid: true, issues: [], summary: { total: 0, errors: 0, warnings: 0, info: 0 } }

test('interpretReport: valid report (warnings do not block)', async () => {
  assert.deepEqual(interpretReport(JSON.stringify(validReport)), { verdict: 'valid' })
  assert.deepEqual(interpretReport(await fixture('bids-valid')), { verdict: 'valid' })
})

test('interpretReport: a real invalid report lists its errors as one-line problems, warnings left out', async () => {
  const out = interpretReport(await fixture('prism-invalid'))
  assert.equal(out.verdict, 'invalid')
  assert.equal(out.errorCount, 4)
  assert.equal(out.errors.length, 4)
  assert.ok(out.errors.every((line) => !line.includes('README_FILE_SMALL')), 'a warning was listed as an error')
  assert.match(out.errors[0], /project\.json/, 'BIDS error comes first')
  assert.ok(out.errors.some((line) => /dataset_description\.json/.test(line)))
  const bids = interpretReport(await fixture('bids-invalid'))
  assert.equal(bids.verdict, 'invalid')
  assert.equal(bids.errorCount, 1)
})

test('interpretReport: at most 10 problems are listed, the count stays complete', () => {
  const issues = Array.from({ length: 12 }, (_, i) => ({ code: 'X', severity: 'ERROR', message: `bad ${i}`, file_path: `/sub-${i}` }))
  const out = interpretReport(JSON.stringify({ valid: false, issues, summary: { errors: 12 } }))
  assert.equal(out.errorCount, 12)
  assert.equal(out.errors.length, 10)
  assert.equal(out.errors[0], '/sub-0: bad 0')
})

const mk = (code, i, severity = 'ERROR') => ({ code, severity, message: `m${i}`, file_path: `/f${i}` })
const run = (issues, errors = issues.filter((x) => x.severity === 'ERROR').length) => interpretReport(JSON.stringify({ valid: false, issues, summary: { errors } }))

test('interpretReport: a BIDS error behind 12 PRISM errors is listed first, still 10 entries', () => {
  const issues = [...Array.from({ length: 12 }, (_, i) => mk('PRISM201', i)), { code: 'BIDS_PARTICIPANT_ID_MISMATCH', severity: 'ERROR', message: 'participants.tsv mismatch', file_path: '/participants.tsv' }]
  const out = run(issues)
  assert.equal(out.errors.length, 10)
  assert.equal(out.errors[0], '/participants.tsv: participants.tsv mismatch')
  assert.equal(out.errors[1], '/f0: m0')
  assert.equal(out.errorCount, 13)
})

test('interpretReport: order inside the BIDS group and the PRISM group is kept', () => {
  const out = run([mk('PRISM1', 1), mk('BIDS_A', 2), mk('PRISM3', 3), mk('BIDS_B', 4)])
  assert.deepEqual(out.errors, ['/f2: m2', '/f4: m4', '/f1: m1', '/f3: m3'])
})

test('interpretReport: only PRISM errors, or only BIDS errors, keep the validator order', () => {
  assert.deepEqual(run([mk('PRISM2', 2), mk('PRISM1', 1)]).errors, ['/f2: m2', '/f1: m1'])
  assert.deepEqual(run([mk('BIDS_Z', 2), mk('BIDS_A', 1)]).errors, ['/f2: m2', '/f1: m1'])
})

test('interpretReport: warnings are never listed, even BIDS ones', () => {
  const out = run([mk('BIDS_W', 1, 'WARNING'), mk('PRISM1', 2)], 1)
  assert.deepEqual(out.errors, ['/f2: m2'])
})

test('Save panel says plainly when more problems exist than are listed', async () => {
  const src = (await readFile(new URL('../src/gui/renderer/app.js', import.meta.url), 'utf8')).replace(/\r\n/g, '\n')
  assert.match(src, /moreProblemsLine\(check\.errorCount, problems\.length\)/)
})

test('interpretReport: valid:true with errors counted is still invalid', () => {
  const out = interpretReport(JSON.stringify({ valid: true, issues: [], summary: { errors: 2 } }))
  assert.equal(out.verdict, 'invalid')
  assert.equal(out.errorCount, 2)
})

// 1.20.0 reports a BIDS check that could not run as an ERROR, but the data was never judged: that is "unchecked".
test('interpretReport: BIDS validator unavailable (PRISM902) is unknown, never invalid or valid', async () => {
  const out = interpretReport(await fixture('bids-unavailable'))
  assert.equal(out.verdict, 'unknown')
  assert.match(out.reason, /BIDS/)
})

test('interpretReport: bad JSON, preamble before JSON, or no verdict are unknown', () => {
  assert.equal(interpretReport('not json').verdict, 'unknown')
  assert.equal(interpretReport(`Scanning...\n${JSON.stringify(validReport)}`).verdict, 'unknown')
  assert.equal(interpretReport('{}').verdict, 'unknown')
  assert.equal(interpretReport('').verdict, 'unknown')
  assert.equal(interpretReport(JSON.stringify({ results: { valid: true } })).verdict, 'unknown')
})

// Fake runner. gitExit: 0 = both marker files are saved, 128 = nothing is saved yet, anything else = git is broken.
const BIDS = '{"BIDSVersion":"1.9.0"}'
const PRISM = '{"TaskDefinitions":{}}'
function fakeRunner({ gitExit = 0, ignored = false, toplevel, validator, noMarkers = false } = {}) {
  const calls = []
  const done = (exitCode, stdout = '', stderr = '') => ({ failed: exitCode !== 0, exitCode, stdout, stderr })
  return {
    calls,
    async run(command, args, options) {
      calls.push([command, ...args])
      if (command !== 'git') return validator(args, options)
      if (gitExit !== 0 && gitExit !== 128) return done(gitExit, '', 'no git')
      if (args.includes('--show-toplevel')) return done(0, `${toplevel ?? args[1]}\n`)
      if (args.includes('--verify')) return done(gitExit === 128 ? 1 : 0)
      if (args.includes('ls-tree')) return done(0, noMarkers ? '' : '100644 blob aaa 9\tdataset_description.json\x00100644 blob bbb 9\tproject.json\x00')
      if (args.includes('cat-file')) return done(0, args.at(-1) === 'aaa' ? BIDS : PRISM)
      if (args.includes('ls-files')) return done(0, ignored ? 'project.json\x00' : '')
      return done(0)
    }
  }
}
const ok = (report) => ({ failed: false, exitCode: 0, stdout: JSON.stringify(report), stderr: '' })
const prismDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'prism gate '))
  await writeFile(join(dir, 'dataset_description.json'), BIDS)
  await writeFile(join(dir, 'project.json'), PRISM)
  return dir
}
const gate = (runner, projectPath, extra = {}) =>
  gateSave({ runner, projectPath, validatorBin: '/env/bin/prism-validator', checkValidator: async () => true, ...extra })

test('non-PRISM projects pass straight through, ungated, without running the validator', async () => {
  const runner = fakeRunner({ gitExit: 128 })
  const dir = await mkdtemp(join(tmpdir(), 'plain '))
  assert.deepEqual(await gate(runner, dir), { allow: true, saveAll: false })
  assert.ok(runner.calls.every(([command]) => command === 'git'))
})

test('the conversion save is allowed without validating, but always saves everything so project.json is committed', async () => {
  const runner = fakeRunner({ gitExit: 128, validator: () => assert.fail('must not validate') })
  assert.deepEqual(await gate(runner, await prismDir()), { allow: true, saveAll: true })
})

test('a conversion save is blocked while project.json is git-ignored (it could never enter HEAD)', async () => {
  const runner = fakeRunner({ gitExit: 128, ignored: true, validator: () => assert.fail('must not validate') })
  const out = await gate(runner, await prismDir())
  assert.equal(out.allow, false)
  assert.equal(out.result.userError.code, 'PRISM_UNCHECKED')
  assert.match(out.result.userError.technicalDetails, /ignored/)
})

test('a git failure while checking the exemption blocks (fail closed)', async () => {
  const out = await gate(fakeRunner({ gitExit: 127 }), await prismDir())
  assert.equal(out.allow, false)
  assert.equal(out.result.userError.code, 'PRISM_UNCHECKED')
})

test('missing validator still saves, with a "could not be checked" warning, and never runs it', async () => {
  const runner = fakeRunner({ validator: () => assert.fail('must not run') })
  const out = await gate(runner, await prismDir(), { checkValidator: async () => false })
  assert.equal(out.allow, true)
  assert.equal(out.saveAll, true)
  assert.match(out.warning.message, /could not be checked/)
})

test('valid report allows the save and marks it gated; path with spaces is one argv element', async () => {
  const dir = await prismDir()
  const runner = fakeRunner({ validator: () => ok(validReport) })
  assert.deepEqual(await gate(runner, dir), { allow: true, saveAll: true })
  assert.deepEqual(runner.calls.at(-1), ['/env/bin/prism-validator', dir, '--bids', '--format', 'json'])
})

test('invalid report still saves, with a "not ready to send" warning', async () => {
  const report = { valid: false, summary: { errors: 2 }, issues: [{ severity: 'ERROR', file_path: 'a', message: 'x' }, { severity: 'ERROR', file_path: 'b', message: 'y' }] }
  const runner = fakeRunner({ validator: () => ({ ...ok(report), failed: true, exitCode: 1 }) })
  const out = await gate(runner, await prismDir())
  assert.equal(out.allow, true)
  assert.equal(out.saveAll, true)
  assert.match(out.warning.message, /Not ready to send yet: 2 problems/)
  assert.equal(out.result, undefined)
})

test('crash, timeout and garbage output all save with a "could not be checked" warning', async () => {
  for (const validator of [
    () => ({ failed: true, exitCode: 2, stdout: '', stderr: 'Traceback boom' }),
    () => ({ failed: true, exitCode: 124, stdout: '', stderr: 'timed out after 300000ms' }),
    () => ({ failed: false, exitCode: 0, stdout: 'hello', stderr: '' })
  ]) {
    const out = await gate(fakeRunner({ validator }), await prismDir())
    assert.equal(out.allow, true)
    assert.equal(out.saveAll, true)
    assert.match(out.warning.message, /could not be checked/)
  }
})

test('Stop during the check saves nothing', async () => {
  const runner = fakeRunner({ validator: () => ({ failed: true, cancelled: true, exitCode: 130, stdout: '', stderr: '' }) })
  const out = await gate(runner, await prismDir())
  assert.equal(out.allow, false)
  assert.equal(out.result.commandName, 'save')
  assert.equal(out.result.userError.title, 'Stopped')
  assert.match(out.result.userError.message, /nothing was saved/)
})

test('gateSave passes signal, onOutput and the timeout to the validator run', async () => {
  let seen
  const runner = fakeRunner({ validator: (_a, options) => { seen = options; return ok(validReport) } })
  const signal = new AbortController().signal
  const onOutput = () => {}
  await gate(runner, await prismDir(), { signal, onOutput })
  assert.deepEqual(seen, { signal, onOutput, timeoutMs: 300000 })
})

test('a save from a subfolder is gated on the repo root: its project.json decides and the validator checks the root', async () => {
  const root = await prismDir()
  const sub = join(root, 'sourcedata')
  await mkdir(sub)
  const runner = fakeRunner({ toplevel: root, validator: () => ok(validReport) })
  assert.deepEqual(await gate(runner, sub), { allow: true, saveAll: true })
  assert.deepEqual(runner.calls.at(-1), ['/env/bin/prism-validator', root, '--bids', '--format', 'json'])
})

test('a git that cannot find the repo root blocks the save (fail closed)', async () => {
  const out = await gate(fakeRunner({ gitExit: 127 }), await prismDir())
  assert.equal(out.allow, false)
  assert.equal(out.result.userError.code, 'PRISM_UNCHECKED')
})

// ---- BIDS projects (dataset_description.json, no project.json) are gated too ----
const bidsDir = async () => {
  const dir = await mkdtemp(join(tmpdir(), 'bids gate '))
  await writeFile(join(dir, 'dataset_description.json'), BIDS)
  return dir
}

test('a BIDS-only project is validated with --no-prism --bids, and a valid report allows saving everything', async () => {
  const dir = await bidsDir()
  const runner = fakeRunner({ gitExit: 128, validator: () => ok(validReport) })
  assert.deepEqual(await gate(runner, dir), { allow: true, saveAll: true })
  assert.deepEqual(runner.calls.at(-1), ['/env/bin/prism-validator', dir, '--no-prism', '--bids', '--format', 'json'])
})

test('a BIDS-only project has no conversion exemption: it is validated even when HEAD has no marker file', async () => {
  const runner = fakeRunner({ gitExit: 128, validator: () => ok(validReport) })
  const out = await gate(runner, await bidsDir())
  assert.deepEqual(out, { allow: true, saveAll: true })
  assert.ok(runner.calls.some((call) => call[0] === '/env/bin/prism-validator'))
})

test('a project with both markers is a PRISM project: PRISM and BIDS are both checked', async () => {
  const dir = await prismDir()
  const runner = fakeRunner({ validator: () => ok(validReport) })
  await gate(runner, dir)
  assert.deepEqual(runner.calls.at(-1), ['/env/bin/prism-validator', dir, '--bids', '--format', 'json'])
})

test('an invalid BIDS project saves, with a BIDS-specific warning', async () => {
  const runner = fakeRunner({ gitExit: 128, validator: async () => ({ ...ok(JSON.parse(await fixture('bids-invalid'))), failed: true, exitCode: 1 }) })
  const out = await gate(runner, await bidsDir())
  assert.equal(out.allow, true)
  assert.match(out.warning.message, /Not ready to send yet: 1 problem in your BIDS data\. Fix them, save again, then send\./)
})

test('a PRISM project failure still says PRISM', async () => {
  const runner = fakeRunner({ validator: async () => ({ ...ok(JSON.parse(await fixture('prism-invalid'))), failed: true, exitCode: 1 }) })
  const out = await gate(runner, await prismDir())
  assert.match(out.warning.message, /Not ready to send yet: 4 problems in your PRISM data/)
})

test('a BIDS check that could not run (PRISM902) saves as unchecked, not as invalid', async () => {
  const runner = fakeRunner({ gitExit: 128, validator: async () => ({ ...ok(JSON.parse(await fixture('bids-unavailable'))), failed: true, exitCode: 1 }) })
  const out = await gate(runner, await bidsDir())
  assert.equal(out.allow, true)
  assert.match(out.warning.message, /could not be checked/)
})

test('a missing validator still saves a BIDS project, with a warning', async () => {
  const runner = fakeRunner({ validator: () => assert.fail('must not run') })
  const out = await gate(runner, await bidsDir(), { checkValidator: async () => false })
  assert.equal(out.allow, true)
  assert.match(out.warning.message, /could not be checked/)
})

// ---- what the UI is told about a project (display only; the gate itself decides in the main process) ----
test('inspectProject: PRISM, BIDS-only and plain projects', async () => {
  const runner = fakeRunner({ gitExit: 128 })
  const checkValidator = async () => true
  assert.deepEqual(
    await inspectProject({ runner, projectPath: await prismDir(), checkValidator }),
    { kind: 'prism', validatorReady: true, introducesPrism: true }
  )
  assert.deepEqual(
    await inspectProject({ runner, projectPath: await bidsDir(), checkValidator }),
    { kind: 'bids', validatorReady: true, introducesPrism: false }
  )
  const plain = await mkdtemp(join(tmpdir(), 'plain '))
  assert.deepEqual(
    await inspectProject({ runner, projectPath: plain, checkValidator }),
    { kind: null, validatorReady: false, introducesPrism: false }
  )
})

test('inspectProject reports a missing validator', async () => {
  const out = await inspectProject({ runner: fakeRunner(), projectPath: await bidsDir(), checkValidator: async () => false })
  assert.equal(out.validatorReady, false)
})

test('interpretReport: an error entry without a message or path still blocks and does not throw', () => {
  const out = interpretReport(JSON.stringify({ valid: false, issues: [{ severity: 'ERROR', code: 'X1' }], summary: { errors: 1 } }))
  assert.equal(out.verdict, 'invalid')
  assert.equal(out.errors.length, 1)
})

// --- checkProject: the same validator run as the Save check, for the "valid / not valid" badge (display only) ---
const checker = (stdout, extra = {}) => ({
  calls: [],
  async run(command, args, opts) {
    this.calls.push([command, ...args])
    this.opts = opts
    return { failed: false, exitCode: 1, stdout, stderr: '', ...extra }
  }
})
const validations = (runner) => runner.calls.filter(([command]) => command !== 'git')
const check = (runner, projectPath, extra = {}) =>
  checkProject({ runner, projectPath, validatorBin: '/env/bin/prism-validator', checkValidator: async () => true, ...extra })

test('checkProject: a folder that is neither PRISM nor BIDS is not run at all', async () => {
  const runner = checker('')
  const plain = await mkdtemp(join(tmpdir(), 'plain '))
  assert.deepEqual(await check(runner, plain), { kind: null, verdict: 'none' })
  assert.deepEqual(validations(runner), [])
})

test('checkProject: PRISM runs both checks, BIDS only the BIDS check, and says what the report said', async () => {
  const valid = checker(JSON.stringify(validReport))
  const prism = await prismDir()
  assert.deepEqual(await check(valid, prism), { kind: 'prism', verdict: 'valid' })
  assert.deepEqual(validations(valid), [['/env/bin/prism-validator', prism, '--bids', '--format', 'json']])
  const bad = checker(await fixture('bids-invalid'))
  const bids = await bidsDir()
  const out = await check(bad, bids)
  assert.equal(out.kind, 'bids')
  assert.equal(out.verdict, 'invalid')
  assert.equal(out.errorCount, 1)
  assert.deepEqual(validations(bad), [['/env/bin/prism-validator', bids, '--no-prism', '--bids', '--format', 'json']])
})

test('checkProject: never claims valid when it could not check (missing validator, unreadable report, cancelled, crash)', async () => {
  const dir = await prismDir()
  assert.deepEqual(await check(checker('{}'), dir, { checkValidator: async () => false }), { kind: 'prism', verdict: 'unchecked', reason: 'validator-missing' })
  assert.equal((await check(checker('not json'), dir)).verdict, 'unchecked')
  assert.equal((await check(checker(JSON.stringify(validReport), { cancelled: true }), dir)).verdict, 'unchecked')
  const boom = { run: async () => { throw new Error('spawn failed') } }
  assert.equal((await check(boom, dir)).verdict, 'unchecked')
  assert.equal((await check(checker(JSON.stringify({ valid: false, issues: [{ code: 'PRISM902', severity: 'ERROR', message: 'x' }] })), dir)).verdict, 'unchecked')
})

test('checkProject passes the cancel signal and a timeout to the validator', async () => {
  const runner = checker(JSON.stringify(validReport))
  const signal = new AbortController().signal
  await check(runner, await prismDir(), { signal })
  assert.equal(runner.opts.signal, signal)
  assert.ok(runner.opts.timeoutMs > 0)
})

test('interpretReport: a hostile non-string code cannot throw', () => {
  const bad = (code) => ({ code, severity: 'ERROR', message: 'x', file_path: '/p' })
  const out = run([bad({ toString: 1, startsWith: 1 }), bad(5), bad(null), bad({ toString: () => { throw new Error('boom') } })])
  assert.equal(out.verdict, 'invalid')
  assert.equal(out.errors.length, 4)
})

test('gateSave says when the validator is about to run, and only then', async () => {
  const root = await mkdtemp(join(tmpdir(), 'prism steps '))
  await writeFile(join(root, 'dataset_description.json'), BIDS)
  const order = []
  const runner = {
    async run(command, args) {
      if (args.includes('rev-parse')) return { exitCode: 0, stdout: `${root}\n`, stderr: '' }
      if (command === 'git') return { exitCode: 0, stdout: '', stderr: '' }
      order.push('validator')
      return { exitCode: 0, stdout: JSON.stringify(validReport), stderr: '' }
    }
  }
  const options = { runner, projectPath: root, validatorBin: 'v', checkValidator: async () => true, onValidate: () => order.push('step') }
  assert.equal((await gateSave(options)).allow, true)
  assert.deepEqual(order, ['step', 'validator'])

  order.length = 0
  await gateSave({ ...options, checkValidator: async () => false })
  assert.deepEqual(order, [])
})

// --- the badge check is not repeated for a folder that is exactly as it was ---
const cachingRunner = (state) => ({
  validatorRuns: 0,
  async run(command, args) {
    if (command === 'git') {
      const out = args.includes('rev-parse') ? state.head : args.includes('status') ? state.status : ''
      return { failed: false, exitCode: 0, stdout: out, stderr: '' }
    }
    this.validatorRuns += 1
    return { failed: false, exitCode: 0, stdout: JSON.stringify(validReport), stderr: '' }
  }
})

test('checkProject with a cache: an unchanged folder is not validated again, a changed one is', async () => {
  const dir = await prismDir()
  const state = { head: 'aaa\n', status: '' }
  const runner = cachingRunner(state)
  const cache = new Map()
  const again = () => check(runner, dir, { cache })
  assert.equal((await again()).verdict, 'valid')
  assert.equal((await again()).verdict, 'valid')
  assert.equal(runner.validatorRuns, 1)
  state.head = 'bbb\n' // a new save
  await again()
  assert.equal(runner.validatorRuns, 2)
  state.status = ' M sub-01/x.json\0' // an unsaved change
  await again()
  assert.equal(runner.validatorRuns, 3)
})

test('checkProject with a cache: a file edited again while it was already changed is noticed', async () => {
  const dir = await prismDir()
  await writeFile(join(dir, 'edited.json'), '{}')
  const state = { head: 'aaa\n', status: ' M edited.json\0' }
  const runner = cachingRunner(state)
  const cache = new Map()
  await check(runner, dir, { cache })
  await writeFile(join(dir, 'edited.json'), '{"more": true}')
  await check(runner, dir, { cache })
  assert.equal(runner.validatorRuns, 2)
})

test('checkProject with a cache: only valid and invalid answers are kept, and a git failure never skips the check', async () => {
  const dir = await prismDir()
  const state = { head: 'aaa\n', status: '' }
  const runner = cachingRunner(state)
  const cache = new Map()
  await check({ ...runner, run: async (c, a) => (c === 'git' ? { failed: true, exitCode: 1, stdout: '', stderr: '' } : runner.run(c, a)) }, dir, { cache })
  await check({ ...runner, run: async (c, a) => (c === 'git' ? { failed: true, exitCode: 1, stdout: '', stderr: '' } : runner.run(c, a)) }, dir, { cache })
  assert.equal(runner.validatorRuns, 2)
  const unchecked = new Map()
  await check(checker('not json'), dir, { cache: unchecked })
  assert.equal(unchecked.size, 0)
})

// --- gateSend: Send refuses BIDS/PRISM data that is unsaved or not valid ---
const send = (runner, projectPath, extra = {}) =>
  gateSend({ runner, projectPath, validatorBin: '/env/bin/prism-validator', checkValidator: async () => true, ...extra })
const sendRunner = ({ status = '', report = validReport, ...rest } = {}) => {
  const runner = fakeRunner({ ...rest, validator: () => ok(report) })
  const base = runner.run.bind(runner)
  runner.run = async (command, args, options) =>
    command === 'git' && args.includes('status') ? (runner.calls.push([command, ...args]), { failed: false, exitCode: 0, stdout: status, stderr: '' }) : base(command, args, options)
  return runner
}

test('gateSend allows an ordinary project without running the validator', async () => {
  const runner = sendRunner({ gitExit: 128 })
  assert.deepEqual(await send(runner, await mkdtemp(join(tmpdir(), 'plain '))), { allow: true })
  assert.ok(runner.calls.every(([command]) => command === 'git'))
})

test('gateSend allows valid data', async () => {
  assert.deepEqual(await send(sendRunner(), await bidsDir()), { allow: true })
})

test('gateSend refuses invalid data and lists the problems', async () => {
  const report = { valid: false, issues: [mk('BIDS_X', 1)], summary: { errors: 1 } }
  const out = await send(sendRunner({ report }), await bidsDir())
  assert.equal(out.allow, false)
  assert.equal(out.result.commandName, 'push')
  assert.equal(out.result.userError.code, 'PRISM_INVALID')
  assert.equal(out.result.userError.title, 'Not sent')
  assert.match(out.result.userError.message, /doesn't pass the PRISM check yet \(1 problem\)\. Fix them, save, and send again\./)
  assert.deepEqual(out.result.userError.items, ['/f1: m1'])
})

test('gateSend refuses when the folder has unsaved changes and does not run the validator', async () => {
  const runner = sendRunner({ status: ' M a.txt\0' })
  const out = await send(runner, await bidsDir())
  assert.equal(out.allow, false)
  assert.equal(out.result.userError.code, 'SEND_UNSAVED')
  assert.equal(out.result.userError.title, 'Not sent')
  assert.match(out.result.userError.message, /^Save your changes first\./)
  assert.equal(validations(runner).length, 0)
})

test('gateSend refuses when the validator is missing', async () => {
  const out = await send(sendRunner(), await bidsDir(), { checkValidator: async () => false })
  assert.equal(out.allow, false)
  assert.equal(out.result.userError.code, 'PRISM_VALIDATOR_MISSING')
  assert.match(out.result.userError.message, /one-time install/)
})

test('gateSend refuses when the report is unreadable or the run was cancelled', async () => {
  for (const extra of [{ stdout: 'garbage' }, { cancelled: true }]) {
    const runner = sendRunner()
    const base = runner.run
    runner.run = async (command, args, options) =>
      command === 'git' ? base(command, args, options) : { failed: true, exitCode: 1, stdout: '', stderr: '', ...extra }
    const out = await send(runner, await bidsDir())
    assert.equal(out.allow, false)
    assert.equal(out.result.userError.code, 'PRISM_UNCHECKED')
    assert.match(out.result.userError.message, /nothing was sent/)
  }
})

test('gateSend validates afresh even when the cache says valid', async () => {
  const dir = await bidsDir()
  const state = { report: validReport }
  const runner = fakeRunner({ validator: () => ok(state.report) })
  const cache = new Map()
  assert.equal((await check(runner, dir, { cache })).verdict, 'valid') // the cache now holds "valid" for this exact folder
  state.report = { valid: false, issues: [mk('BIDS_X', 1)], summary: { errors: 1 } }
  assert.equal((await check(runner, dir, { cache })).verdict, 'valid') // proves the kept answer would be trusted
  const out = await send(runner, dir, { cache })
  assert.equal(out.allow, false)
  assert.equal(out.result.userError.code, 'PRISM_INVALID')
})

test('gateSend looks at nested datasets whatever the ignore setting says', async () => {
  const runner = sendRunner()
  await send(runner, await bidsDir())
  const status = runner.calls.find(([, , , ...rest]) => rest.includes('status'))
  assert.ok(status.includes('--ignore-submodules=none'))
})

test('gateSend still gates when the marker file was deleted but is saved (the deletion is unsaved)', async () => {
  const dir = await bidsDir()
  await rm(join(dir, 'dataset_description.json'))
  await rm(join(dir, 'project.json'), { force: true })
  const runner = sendRunner({ status: ' D dataset_description.json\0' })
  const out = await send(runner, dir)
  assert.equal(out.allow, false)
  assert.equal(out.result.userError.code, 'SEND_UNSAVED')
})

test('gateSend refuses when the validator timed out', async () => {
  const runner = sendRunner()
  const base = runner.run
  runner.run = async (command, args, options) =>
    command === 'git' ? base(command, args, options) : { failed: true, exitCode: 124, stdout: '', stderr: '' }
  const out = await send(runner, await bidsDir())
  assert.equal(out.allow, false)
  assert.equal(out.result.userError.code, 'PRISM_UNCHECKED')
})

test('gateSend puts git\'s own words in the details when it cannot read the folder state', async () => {
  const runner = sendRunner()
  const base = runner.run
  runner.run = async (command, args, options) =>
    command === 'git' && args.includes('status') ? { failed: true, exitCode: 1, stdout: '', stderr: 'boom' } : base(command, args, options)
  const out = await send(runner, await bidsDir())
  assert.equal(out.result.userError.code, 'SEND_UNSAVED')
  assert.match(out.result.userError.technicalDetails, /boom/)
})

test('gateSend allows when git says it is not a repository', async () => {
  assert.deepEqual(await send(sendRunner({ gitExit: 128 }), await bidsDir()), { allow: true })
})

test('gateSend refuses when git cannot say what is saved', async () => {
  const out = await send(sendRunner({ gitExit: 1 }), await bidsDir())
  assert.equal(out.allow, false)
  assert.equal(out.result.userError.code, 'PRISM_UNCHECKED')
})

// --- marker removed: a project that had dataset_description.json / project.json is not "ordinary" once they are gone ---
const withLog = (runner, log) => {
  const base = runner.run.bind(runner)
  runner.run = async (command, args, options) =>
    command === 'git' && args.includes('log') ? (runner.calls.push([command, ...args]), log) : base(command, args, options)
  return runner
}
const noMarkerDir = () => mkdtemp(join(tmpdir(), 'no marker '))

test('gateSend refuses when a marker file existed in the history and is gone now', async () => {
  const runner = withLog(sendRunner({ noMarkers: true }), { failed: false, exitCode: 0, stdout: 'abc123\n', stderr: '' })
  const out = await send(runner, await noMarkerDir())
  assert.equal(out.allow, false)
  assert.equal(out.result.userError.code, 'SEND_MARKER_REMOVED')
  assert.equal(out.result.userError.title, 'Not sent')
  assert.match(out.result.userError.message, /dataset_description\.json \(or project\.json\).*removed.*Put the file back, save, and send again\./)
  assert.equal(validations(runner).length, 0)
  const logCall = runner.calls.find((c) => c.includes('log'))
  assert.deepEqual(logCall.slice(-3), ['--', 'dataset_description.json', 'project.json'])
})

test('gateSend allows a project that never had a marker, without running the validator', async () => {
  const runner = withLog(sendRunner({ noMarkers: true }), { failed: false, exitCode: 0, stdout: '', stderr: '' })
  assert.deepEqual(await send(runner, await noMarkerDir()), { allow: true })
  assert.equal(validations(runner).length, 0)
})

test('gateSend refuses when git cannot say whether a marker ever existed', async () => {
  const runner = withLog(sendRunner({ noMarkers: true }), { failed: true, exitCode: 128, stdout: '', stderr: 'boom' })
  const out = await send(runner, await noMarkerDir())
  assert.equal(out.allow, false)
  assert.equal(out.result.userError.code, 'SEND_MARKER_REMOVED')
})

test('gateSend names the command it gates (pushTags too)', async () => {
  const out = await send(sendRunner({ status: ' M a\0' }), await bidsDir(), { commandName: 'pushTags' })
  assert.equal(out.result.commandName, 'pushTags')
  assert.equal((await send(sendRunner({ status: ' M a\0' }), await bidsDir())).result.commandName, 'push')
})

test('a missing validator at Save says what to do; an unreadable report does not send people to Setup', async () => {
  const missing = await gate(fakeRunner({ validator: () => assert.fail('no') }), await prismDir(), { checkValidator: async () => false })
  assert.match(missing.warning.message, /Open Setup and install the PRISM Validator\.$/)
  const garbage = await gate(fakeRunner({ validator: () => ({ failed: false, exitCode: 0, stdout: 'nope', stderr: '' }) }), await prismDir())
  assert.doesNotMatch(garbage.warning.message, /Setup/)
})
