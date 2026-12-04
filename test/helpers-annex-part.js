// `test` for the real git-annex files. CI sets ANNEX_PART=i/n and each parallel job registers every n-th test of each
// file; without it (a developer's machine) every test runs. Each test must therefore stand on its own.
import nodeTest from 'node:test'
import { basename } from 'node:path'

export function dealt(base, part, file) {
  if (!part) return base
  const [, mine, parts] = /^([1-9]\d*)\/([1-9]\d*)$/.exec(part)?.map(Number) ?? []
  if (!(mine <= parts)) throw new Error(`ANNEX_PART must look like 2/8, not "${part}"`)
  // Where a file starts depends on its name, so that files with few tests do not all fill the first job.
  let next = [...file].reduce((sum, char) => sum + char.codePointAt(0), 0)
  const test = (...args) => (next++ % parts === mine - 1 ? base(...args) : undefined)
  return Object.assign(test, { before: base.before, after: base.after, beforeEach: base.beforeEach, afterEach: base.afterEach })
}

export default dealt(nodeTest, process.env.ANNEX_PART, basename(process.argv[1] ?? ''))
