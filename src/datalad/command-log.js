// What an action runs, for the read-only command log. An action switches it on (withCommandLog); every program the
// runner starts inside it reports here, however deep. Nothing outside an action is collected, nothing is stored.
import { AsyncLocalStorage } from 'node:async_hooks'
import { redactUrlCredentials } from './redact.js'

const actions = new AsyncLocalStorage()
// A long output shows its start as it arrives and its end when done: that is where a send says what failed.
const HEAD_LINES = 300
const TAIL_LINES = 200
// git's listings (every file of every nested folder) would push the other steps out of the log: a few lines do.
const LISTINGS = new Set(['ls-files', 'ls-tree', 'ls-remote', 'status', 'log', 'diff', 'rev-list', 'for-each-ref'])
const LISTING_LINES = 5
const MAX_LENGTH = 2000
const MAX_PARTIAL = 64 * 1024
let lastId = 0

export const withCommandLog = (sink, fn) => actions.run(sink, fn)

// Masked first, then cut: cutting first could leave half a secret. Control and direction characters could disguise text.
const AUTH_VALUE = /(authorization:\s*|extraheader=).*/i
const clean = (text) =>
  redactUrlCredentials(text).replace(AUTH_VALUE, '$1***').replace(/\t/g, ' ').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').slice(0, MAX_LENGTH)

const clock = () => new Date().toTimeString().slice(0, 8)

// A sentence from the app itself (why it chose what it ran). Nothing outside an action.
export const noteInCommandLog = (text) => actions.getStore()?.(`[${clock()}] ${clean(text)}`)

// null outside an action. Otherwise: out(chunk), err(chunk), end(exitCode).
export function startCommandLog(command, args) {
  const sink = actions.getStore()
  if (!sink) return null
  const id = `#${(lastId += 1)}`
  const startedAt = Date.now()
  sink(`[${clock()}] ${id} $ ${[command, ...args].map(clean).join(' ').slice(0, MAX_LENGTH)}`)

  // Git config can hold access tokens (http.extraheader), in any form: its output is never shown.
  const secret = args.includes('config')
  if (secret) sink(`${id}   (output not shown: it can contain access tokens)`)
  const listing = command === 'git' && args.some((arg) => LISTINGS.has(arg))
  const [headMax, tailMax] = listing ? [LISTING_LINES, 0] : [HEAD_LINES, TAIL_LINES]
  let shown = 0
  let hidden = 0
  const tail = []
  const say = (text) => sink(`${id}   ${text}`)
  const line = (text) => {
    if (!text.trim()) return
    if (shown < headMax) {
      shown += 1
      say(clean(text))
      return
    }
    tail.push(clean(text))
    if (tail.length > tailMax) {
      tail.shift()
      hidden += 1
    }
  }
  // Only whole lines are masked and shown: a password split across two chunks would slip through.
  const stream = () => {
    let partial = ''
    let skipping = false // the rest of an over-long line, which must not be shown on its own
    return {
      push(chunk) {
        const parts = (partial + String(chunk)).split(/\r\n|\r|\n|\0/)
        partial = parts.pop()
        for (const part of parts) {
          if (skipping) skipping = false
          else line(part)
        }
        if (partial.length > MAX_PARTIAL) {
          if (!skipping) line(partial)
          partial = ''
          skipping = true
        }
      },
      flush() {
        if (!skipping) line(partial)
        partial = ''
      }
    }
  }
  const out = stream()
  const err = stream()
  return {
    out: (chunk) => secret || out.push(chunk),
    err: (chunk) => secret || err.push(chunk),
    end(exitCode) {
      out.flush()
      err.flush()
      if (hidden) say(`(${hidden} more lines not shown)`)
      tail.forEach(say)
      sink(`[${clock()}] ${id} finished in ${((Date.now() - startedAt) / 1000).toFixed(1)} s (exit ${exitCode})`)
    }
  }
}
