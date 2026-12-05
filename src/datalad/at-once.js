// A study has a hundred subject folders or more: look at several at once. Windows starts programs slowly, so not too many.
const AT_ONCE = 8

/** fn for every item, at most `limit` at a time; the answers in the order of the items. */
export async function mapAtOnce(items, fn, limit = AT_ONCE) {
  const results = new Array(items.length)
  let next = 0
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, async () => {
    while (next < items.length) {
      const index = next++
      results[index] = await fn(items[index], index)
    }
  }))
  return results
}
