import { formatAge } from './relative-age.js'

// Words for the "last saved" pill. The commit ID is for the tooltip only; the line stays plain.
export function describeLastSave(lastCommit, nowMs) {
  if (!lastCommit?.hasCommit) {
    if (lastCommit?.reason === 'no-commits') return { text: 'No saves yet in this project.', tone: 'alert', tooltip: '' }
    if (lastCommit?.reason === 'not-git') return { text: 'Selected folder is not a git repository yet.', tone: 'idle', tooltip: '' }
    return { text: 'Last save status unavailable.', tone: 'idle', tooltip: '' }
  }
  const age = formatAge(Math.max(0, nowMs - Number(lastCommit.timestamp) * 1000))
  const message = (lastCommit.message ?? '').trim() || (lastCommit.subject ?? '').trim()
  const tooltip = [lastCommit.commitHash ? `Save ID: ${lastCommit.commitHash}` : '', message ? `Last save message:\n${message}` : '']
    .filter(Boolean).join('\n')
  return { text: `Last saved ${age}.`, tone: 'reminder', tooltip }
}

// One refresher per window: only the newest lookup may draw, and the pill is cleared while it runs.
export function createLastSaveRefresher({ getLastCommit, show, now = Date.now }) {
  let latest = 0
  return async (projectPath) => {
    const mine = ++latest
    if (!projectPath) return show('Select a project to see the last save.', 'idle')
    show('Checking the last save…', 'idle')
    try {
      const lastCommit = await getLastCommit(projectPath)
      if (mine !== latest) return
      const { text, tone, tooltip } = describeLastSave(lastCommit, now())
      show(text, tone, tooltip)
    } catch {
      if (mine === latest) show('Last save status unavailable.', 'idle')
    }
  }
}
