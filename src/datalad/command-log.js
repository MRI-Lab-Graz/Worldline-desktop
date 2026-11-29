// What an action runs, for the read-only command log. An action switches it on (withCommandLog); every program the
// runner starts inside it reports here, however deep. Nothing outside an action is collected, nothing is stored.
import { AsyncLocalStorage } from 'node:async_hooks'
import { redactUrlCredentials } from './redact.js'

const actions = new AsyncLocalStorage()
const MAX_LINES = 500
const MAX_LENGTH = 2000
const MAX_PARTIAL = 64 * 1024
let lastId = 0

export const withCommandLog = (sink, fn) => actions.run(sink, fn)

// Masked first, then cut: cutting first could leave half a secret. Control and direction characters could disguise text.
const AUTH_VALUE = /(authorization:\s*|extraheader=).*/i
const clean = (text) =>
  redactUrlCredentials(text).replace(AUTH_VALUE, '$1***').replace(/\t/g, ' ').replace(/[\p{Cc}\p{Cf}\p{Zl}\p{Zp}]/gu, '').slice(0, MAX_LENGTH)

const clock = () => new Date().toTimeString().slice(0, 8)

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
  let shown = 0
  let hidden = 0
  const line = (text) => {
    if (!text.trim()) return
    if (shown >= MAX_LINES) hidden += 1
    else {
      shown += 1
      sink(`${id}   ${clean(text)}`)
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
      if (hidden) sink(`${id}   (${hidden} more lines not shown)`)
      sink(`[${clock()}] ${id} finished in ${((Date.now() - startedAt) / 1000).toFixed(1)} s (exit ${exitCode})`)
    }
  }
}
