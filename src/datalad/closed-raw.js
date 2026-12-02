// Closed raw data: the last saved project.json (HEAD, never the working tree) says RawData.Status is "closed".
const MAX_BYTES = 1024 * 1024

export async function rawDataClosed(runner, repo) {
  const shown = await runner.run('git', ['-C', repo, 'show', 'HEAD:project.json'], { timeoutMs: 30000, maxOutputBytes: MAX_BYTES })
  if (shown.failed) return false
  try {
    return JSON.parse(String(shown.stdout).slice(0, MAX_BYTES))?.RawData?.Status === 'closed'
  } catch {
    return false
  }
}

// Paths are relative to the project root with / separators; case-insensitive (Windows, macOS).
export const isLockedPath = (relativePath) => /^(rawdata|sourcedata)\/sub-[^/]/i.test(relativePath)
