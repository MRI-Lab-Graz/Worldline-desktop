// The last "valid / not valid" badge answer per folder, kept across app starts. Display only: Save checks for itself.
// Whatever cannot be read or does not look like an answer is ignored, and writing is best-effort.
import { mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

const isAnswer = (entry) => typeof entry?.now === 'string' && Number.isFinite(entry.at ?? 0) &&
  typeof entry.result?.kind === 'string' && ['valid', 'invalid'].includes(entry.result.verdict)

export function createCheckCache(file, { limit = 50 } = {}) {
  let entries = new Map()
  try {
    entries = new Map(Object.entries(JSON.parse(readFileSync(file, 'utf8'))).filter(([, entry]) => isAnswer(entry)))
  } catch {}
  return {
    get: (path) => entries.get(path),
    set(path, entry) {
      entries.delete(path) // newest last
      entries.set(path, entry)
      while (entries.size > limit) entries.delete(entries.keys().next().value)
      try {
        mkdirSync(dirname(file), { recursive: true })
        writeFileSync(`${file}.new`, JSON.stringify(Object.fromEntries(entries)))
        renameSync(`${file}.new`, file)
      } catch {} // the answer is still kept until the app closes
    }
  }
}
