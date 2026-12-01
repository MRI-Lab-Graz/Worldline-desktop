// A git-annex bug, met on adjusted branches (Windows): a commit is copied down to the branch underneath, but the new
// version of a nested dataset below a subfolder (derivatives/fs) is dropped. That branch is the one sent and cloned.
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ADJUSTED_BRANCH_PATTERN } from './branch-pattern.js'

const ADJUSTED_MESSAGE = 'git-annex adjusted branch'

// Writes the versions the adjusted branch has into the branch underneath. Only references and objects are written, never
// a file of the folder. false: that branch is behind and could not be set right.
// ponytail: only the dataset saved into; a subfolder-nested dataset inside another nested one is not looked at.
export async function repairNestedVersions(runner, repo) {
  const run = (args, options) => runner.run('git', ['-C', repo, ...args], options)
  const must = async (args, options) => {
    const result = await run(args, options)
    if (result.failed) {
      throw new Error(`git ${args[0]} failed`)
    }
    return result.stdout.trim()
  }
  const head = await run(['symbolic-ref', '-q', 'HEAD'])
  const adjusted = head.failed ? '' : head.stdout.trim().replace(/^refs\/heads\//, '')
  const base = ADJUSTED_BRANCH_PATTERN.exec(adjusted)?.[1]
  if (!base) {
    return true
  }
  let index = null
  try {
    const versions = async (ref) => new Map([...(await must(['ls-tree', '-r', '-z', '--full-tree', ref]))
      .matchAll(/(?<=^|\0)160000 commit ([0-9a-f]+)\t([^\0]+)/g)].map(([, version, path]) => [path, version]))
    const below = await versions(`refs/heads/${base}`)
    // What belongs there: the branch underneath of the nested folder (the one that is sent), not git-annex's commit above it.
    const wanted = async (path, version) => {
      const nested = await runner.run('git', ['-C', join(repo, path), 'symbolic-ref', '-q', 'HEAD'])
      const base = nested.failed ? undefined : ADJUSTED_BRANCH_PATTERN.exec(nested.stdout.trim().replace(/^refs\/heads\//, ''))?.[1]
      if (!base) {
        return version
      }
      const tip = await runner.run('git', ['-C', join(repo, path), 'rev-parse', '--verify', '-q', `refs/heads/${base}^{commit}`])
      if (tip.failed) {
        throw new Error('git rev-parse failed')
      }
      return tip.stdout.trim()
    }
    const stale = []
    for (const [path, version] of await versions('HEAD')) {
      const right = path.includes('/') && below.has(path) ? await wanted(path, version) : below.get(path)
      if (right !== below.get(path)) {
        stale.push([path, right])
      }
    }
    if (stale.length === 0) {
      return true
    }
    const rev = (ref) => must(['rev-parse', '--verify', '-q', ref])
    const [tip, basis, parent, old] = [await rev(`refs/heads/${base}`), await rev(`refs/basis/${adjusted}`), await rev('HEAD^'), await rev('HEAD')]
    // Only while git-annex's commit sits right on that tip: else the branch moved on its own, and is not ours to change.
    const message = (await must(['cat-file', 'commit', 'HEAD'])).split('\n\n').slice(1).join('\n\n').trim()
    if (basis !== tip || parent !== tip || message !== ADJUSTED_MESSAGE) {
      return false
    }
    index = await mkdtemp(join(tmpdir(), 'worldline-index-'))
    const own = { env: { GIT_INDEX_FILE: join(index, 'index') } } // the folder's index is not touched
    await must(['read-tree', tip], own)
    await must(['update-index', '-z', '--index-info'], { ...own, input: stale.map(([path, version]) => `160000 ${version}\t${path}\0`).join('') })
    const fixed = await must(['commit-tree', await must(['write-tree'], own), '-p', tip, '-m', 'Record the new version of nested folders'])
    const onTop = await must(['commit-tree', `${old}^{tree}`, '-p', fixed, '-m', ADJUSTED_MESSAGE])
    // All three or none, and only from what was just read.
    await must(['update-ref', '--stdin'], {
      input: [
        `update refs/heads/${base} ${fixed} ${tip}`,
        `update refs/basis/${adjusted} ${fixed} ${basis}`,
        `update refs/heads/${adjusted} ${onTop} ${old}`
      ].join('\n') + '\n'
    })
    return true
  } catch {
    return false
  } finally {
    if (index) {
      await rm(index, { recursive: true, force: true })
    }
  }
}
