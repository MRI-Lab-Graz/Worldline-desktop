// The command log shows people what an action runs. It is read on screen, so nothing secret or disguised may get in.
import test from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { withCommandLog, noteInCommandLog } from '../src/datalad/command-log.js'
import { ProcessRunner } from '../src/datalad/process-runner.js'
import { createLineBatcher } from '../src/gui/run-registry.js'

const runner = new ProcessRunner()
async function logged(command, args, options) {
  const lines = []
  await withCommandLog((line) => lines.push(line), () => runner.run(command, args, options))
  return lines
}
const script = (code, ...rest) => [process.execPath, ['-e', code, ...rest]]

test('the command, its output and how long it took are listed', async () => {
  const lines = await logged(...script('console.log("hello"); console.error("oh no"); process.exit(3)'))
  assert.match(lines[0], /^\[\d\d:\d\d:\d\d\] #(\d+) \$ .*node.* -e /)
  const id = /#\d+/.exec(lines[0])[0]
  assert.ok(lines.includes(`${id}   hello`), lines.join('\n'))
  assert.ok(lines.includes(`${id}   oh no`), lines.join('\n'))
  assert.match(lines.at(-1), new RegExp(`${id} finished in \\d+\\.\\d s \\(exit 3\\)$`))
})

test('nothing is collected outside an action', async () => {
  const lines = []
  await withCommandLog((line) => lines.push(line), async () => {})
  await runner.run(...script('console.log("background")'))
  assert.deepEqual(lines, [])
})

test('a password in an address is masked, also when it arrives in two pieces', async () => {
  // The pieces come from the environment, so the listed script does not contain them itself.
  const code = 'process.stdout.write(process.env.A); setTimeout(() => console.log(process.env.B), 100)'
  const env = { A: 'push to https://ana:sec', B: 'ret@example.org/x?token=abc123' }
  const text = (await logged(...script(code, '--', 'https://bo:hunter2@example.org/y'), { env })).join('\n')
  for (const secret of ['secret', 'ret@', 'hunter2', 'abc123']) assert.ok(!text.includes(secret), text)
  assert.ok(text.includes('https://***@example.org/x?token=***'), text)
})

test('what git config prints is never shown', async () => {
  execFileSync('git', ['--version'])
  const lines = await logged('git', ['-c', 'http.extraheader=Authorization: Bearer abc123', 'config', '--list'])
  const text = lines.join('\n')
  assert.ok(!text.includes('abc123'), text)
  assert.match(text, /output not shown/)
  assert.equal(lines.length, 3, text)
})

test('characters that could disguise text are removed and long lines are cut', async () => {
  const lines = await logged(...script('console.log("a\\u202Eb\\u001b[31mc"); console.log("x".repeat(100000))'))
  assert.ok(lines.some((line) => line.endsWith('  ab[31mc')), lines.slice(0, 3).join('\n'))
  assert.ok(lines.every((line) => line.length <= 2100))
})

// The end of a long send is where it says what failed.
test('a long output keeps its start and its end', async () => {
  const lines = await logged(...script('for (let i = 0; i < 2000; i++) console.log("line " + i)'))
  assert.ok(lines.length <= 503, String(lines.length))
  const text = lines.map((line) => line.replace(/^#\d+   /, ''))
  assert.ok(text.includes('line 0') && text.includes('line 299'))
  assert.ok(!text.includes('line 300'))
  assert.ok(text.includes('(1500 more lines not shown)'), text.slice(298, 304).join('\n'))
  assert.ok(text.includes('line 1800') && text.includes('line 1999'))
  assert.match(lines.at(-1), /finished in/)
})

test('a file listing shows only its first lines, so it cannot push the other steps out', async () => {
  const lines = await logged('git', ['-C', new URL('..', import.meta.url).pathname.replace(/^\/(\w:)/, '$1'), 'ls-files'])
  assert.equal(lines.length, 8, lines.join('\n')) // command, 5 files, how many more, finished
  assert.match(lines.at(-2), /more lines not shown/)
})

test('lines are sent to the screen in bundles, and the rest when the action ends', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const sent = []
  const batch = createLineBatcher((lines) => sent.push(lines), 200)
  batch.push('a')
  batch.push('b')
  assert.deepEqual(sent, [])
  t.mock.timers.tick(200)
  assert.deepEqual(sent, [['a', 'b']])
  batch.push('c')
  batch.flush()
  t.mock.timers.tick(200)
  assert.deepEqual(sent, [['a', 'b'], ['c']])
})

test('a note from the app is listed with the commands, and only inside an action', async () => {
  const lines = []
  noteInCommandLog('outside: not collected')
  await withCommandLog((line) => lines.push(line), async () => noteInCommandLog('Sending all folders: why.\u202E'))
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^\[\d\d:\d\d:\d\d\] Sending all folders: why\.$/) // control and direction characters are dropped
})
