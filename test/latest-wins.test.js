import test from 'node:test'
import assert from 'node:assert/strict'
import { createRefreshQueue } from '../src/gui/renderer/latest-wins.js'

const deferred = () => {
  let resolve, reject
  const promise = new Promise((a, b) => { resolve = a; reject = b })
  return { promise, resolve, reject }
}

// Also the regression for issue #3: Save awaited a status refresh that a file-watcher refresh superseded, so it must
// get the newer answer, not its own stale one.
test('while one runs, later calls share one follow-up with the newest task, and everyone gets its result', async () => {
  const run = createRefreshQueue()
  const first = deferred()
  const started = []
  const task = (name, result) => () => { started.push(name); return result }
  const a = run('p', task('a', first.promise))
  const b = run('p', task('b', Promise.resolve('b')))
  const c = run('p', task('c', Promise.resolve('c')))
  assert.deepEqual(started, ['a'])
  first.resolve('stale')
  assert.deepEqual(await Promise.all([a, b, c]), ['c', 'c', 'c'])
  assert.deepEqual(started, ['a', 'c'])
})

test('another project never waits', () => {
  const run = createRefreshQueue()
  const started = []
  run('p', () => { started.push('p'); return new Promise(() => {}) })
  run('q', () => { started.push('q'); return new Promise(() => {}) })
  assert.deepEqual(started, ['p', 'q'])
})

test('when nothing runs, a call starts at once', async () => {
  const run = createRefreshQueue()
  assert.equal(await run('p', async () => 'one'), 'one')
  let started = false
  run('p', async () => { started = true })
  assert.equal(started, true)
})

test('a failed run does not block the next', async () => {
  const run = createRefreshQueue()
  const first = deferred()
  const a = run('p', () => first.promise)
  const b = run('p', async () => 'fine')
  first.reject(new Error('drive gone'))
  assert.equal(await b, 'fine')
  assert.equal(await a, 'fine')
  await assert.rejects(run('p', async () => { throw new Error('again') }), /again/)
  assert.equal(await run('p', async () => 'ok'), 'ok')
})
