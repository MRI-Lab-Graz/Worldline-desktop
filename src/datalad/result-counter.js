// Counts DataLad's per-file result lines ("get(ok): a.nii (file) [...]") across output chunks.
const FILE_RESULT = /^(?:get|copy)\((?:ok|notneeded)\): .* \(file\)/

// DataLad logs this on stderr once per folder of a send, also for one with nothing to send.
const FOLDER_SENT = /^\[INFO\] Finished push of Dataset\(/

export function createResultCounter(pattern = FILE_RESULT) {
  let partial = ''
  let count = 0
  return {
    push(chunk) {
      const lines = (partial + String(chunk)).split(/\r?\n/)
      partial = lines.pop()
      for (const line of lines) {
        if (pattern.test(line)) {
          count++
        }
      }
      return count
    }
  }
}

export const createPushCounter = () => createResultCounter(FOLDER_SENT)
