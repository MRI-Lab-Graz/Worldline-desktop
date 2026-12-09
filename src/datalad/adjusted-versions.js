// A git-annex bug, met on adjusted branches (Windows): a commit is copied down to the branch underneath, but the new
// version of a nested dataset below a subfolder (derivatives/fs) is dropped. That branch is the one sent and cloned.
import { lstat, mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { ADJUSTED_BRANCH_PATTERN } from './branch-pattern.js'

const ADJUSTED_MESSAGE = 'git-annex adjusted branch'

// Writes the versions the adjusted branch has into the branch underneath. Only references and objects are written, never
// a file of the folder. false: that branch is behind and could not be set right.
// One dataset at a time: the caller goes deepest first (nested inside nested). `replaced` carries, folder by folder,
// the commits a repair replaced (its adjusted commit and the tip underneath) and what took their place, so that the
// folder above records the new ones.
export async function repairNestedVersions(runner, repo, replaced = new Map()) {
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
      // A folder that is not downloaded is empty: git would find this dataset there, whose branch is not the folder's.
      if (!(await lstat(join(repo, path, '.git')).catch(() => null))) {
        return version
      }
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
      // A folder the branch underneath does not have yet is git-annex's to add; one it has must hold what the folder holds now.
      const right = below.has(path) ? await wanted(path, version) : undefined
      if (right !== below.get(path)) {
        stale.push([path, right])
      }
    }
    // A nested folder repaired just before has new commits; this folder's own adjusted commit still names the old ones.
    const renamed = [...(await versions('HEAD'))].flatMap(([path, version]) => {
      const to = replaced.get(join(repo, path))?.get(version)
      return to ? [[path, to]] : []
    })
    if (stale.length === 0 && renamed.length === 0) {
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
    const fixed = stale.length === 0 ? tip : await must(['commit-tree', await must(['write-tree'], own), '-p', tip, '-m', 'Record the new version of nested folders'])
    await must(['read-tree', `${old}^{tree}`], own)
    if (renamed.length > 0) {
      await must(['update-index', '-z', '--index-info'], { ...own, input: renamed.map(([path, version]) => `160000 ${version}\t${path}\0`).join('') })
    }
    const onTop = await must(['commit-tree', await must(['write-tree'], own), '-p', fixed, '-m', ADJUSTED_MESSAGE])
    // All three or none, and only from what was just read.
    await must(['update-ref', '--stdin'], {
      input: [
        ...(stale.length === 0 ? [] : [`update refs/heads/${base} ${fixed} ${tip}`, `update refs/basis/${adjusted} ${fixed} ${basis}`]),
        `update refs/heads/${adjusted} ${onTop} ${old}`
      ].join('\n') + '\n'
    })
    replaced.set(repo, new Map([[old, onTop], [tip, fixed]]))
    // The folder's index names the old commits too, which would show as a staged change. Only these entries, no file.
    if (renamed.length > 0) {
      await must(['update-index', '-z', '--index-info'], { input: renamed.map(([path, version]) => `160000 ${version}\t${path}\0`).join('') })
    }
    return true
  } catch {
    return false
  } finally {
    if (index) {
      await rm(index, { recursive: true, force: true })
    }
  }
}
