import test from 'node:test'
import assert from 'node:assert/strict'
import { afterDelay } from '../src/gui/renderer/busy-delay.js'

function step(t) {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const seen = { shown: 0, hidden: 0 }
  const done = afterDelay(() => {
    seen.shown++
    return () => seen.hidden++
  })
  return { seen, done, tick: (ms) => t.mock.timers.tick(ms) }
}

test('a step shorter than half a second shows nothing', (t) => {
  const { seen, done, tick } = step(t)
  tick(499)
  done()
  tick(1000)
  assert.deepEqual(seen, { shown: 0, hidden: 0 })
})

test('a longer step shows at 500 ms and hides once', (t) => {
  const { seen, done, tick } = step(t)
  tick(500)
  assert.equal(seen.shown, 1)
  done()
  done()
  assert.deepEqual(seen, { shown: 1, hidden: 1 })
})

test('show may decline', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const done = afterDelay(() => undefined)
  t.mock.timers.tick(500)
  assert.doesNotThrow(done)
})
