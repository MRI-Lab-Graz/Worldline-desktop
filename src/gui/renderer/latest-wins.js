// One run per key at a time. Calls made meanwhile share one follow-up that starts afterwards, with the newest task, so
// runs never pile up and nobody gets an answer older than their request.
// ponytail: a task that never ends (git on a lost network drive) holds up its key; give the run a time limit if that happens.
export function createRefreshQueue() {
  const running = new Map()
  const start = (key, task) => {
    const entry = {}
    running.set(key, entry)
    const result = (async () => task())()
    entry.done = result.catch(() => {}).then(() => {
      if (!entry.next) running.delete(key)
    })
    return result.then(
      (value) => entry.next ?? value,
      (error) => {
        if (entry.next) return entry.next
        throw error
      }
    )
  }
  return (key, task) => {
    const entry = running.get(key)
    if (!entry) return start(key, task)
    entry.task = task
    return (entry.next ??= entry.done.then(() => start(key, entry.task)))
  }
}

/** A pending fetch for the same path may be shared, unless the caller just changed something (fresh). */
export function reusePendingFetch({ pendingPath, projectPath, fresh = false }) {
  return !fresh && pendingPath !== undefined && pendingPath === projectPath
}
