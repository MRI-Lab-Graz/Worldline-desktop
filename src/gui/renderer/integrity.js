// Pure summary of `git annex fsck --json` output (one JSON object per checked file).
export function summarizeFsck(stdout) {
  let checked = 0
  const damaged = []
  for (const line of String(stdout ?? '').split(/\r?\n/)) {
    let entry
    try {
      entry = JSON.parse(line)
    } catch {
      continue
    }
    if (entry?.command !== 'fsck') {
      continue
    }
    checked++
    if (entry.success === false) {
      damaged.push(entry.file)
    }
  }
  return { checked, damaged }
}

// What to say when nothing is damaged. Nothing checked is not the same as intact.
export function integrityHeadline(checked) {
  if (checked === 0) {
    return 'No large files to check. This looks only at large files on this computer; small files are not part of it.'
  }
  return checked === 1
    ? 'The 1 large file on this computer is intact.'
    : `All ${checked} large files on this computer are intact.`
}
