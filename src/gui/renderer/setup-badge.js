// The red number on the Setup button: how many of the basic tools (from the environment report) are missing.
export function setupBadge(report) {
  const count = (report?.checks ?? []).filter((check) => check.status === 'missing').length
  return { count, label: count ? `Setup, ${count} ${count === 1 ? 'tool' : 'tools'} missing` : 'Setup' }
}

// What each foldable group of Setup says in its title, and whether it should open by itself. Unknown says nothing.
export function setupGroups({ identity, toolsMissing, validatorReady }) {
  const you = !identity ? { state: '', needs: false }
    : identity.complete ? { state: identity.name, needs: false }
    : { state: 'Name and email missing', needs: true }
  const tools = toolsMissing > 0 ? { state: `${toolsMissing} ${toolsMissing === 1 ? 'tool' : 'tools'} missing`, needs: true }
    : validatorReady === false ? { state: 'Data checker not installed', needs: true }
    : toolsMissing === 0 && validatorReady ? { state: 'All ready', needs: false }
    : { state: '', needs: false }
  return { you, tools }
}

// One calm line for a student: the most useful thing that is known to be missing, or null. Unknown says nothing.
// An unset name/email has its own dialog, so it never adds a second prompt here.
export function startNotice({ toolsMissing, validatorReady, projectIsBidsOrPrism, identityComplete }) {
  if (identityComplete === false) return null
  if (toolsMissing > 0) {
    const text = toolsMissing === 1 ? 'A tool Worldline needs is missing on this computer.' : `${toolsMissing} tools Worldline needs are missing on this computer.`
    return { text, action: 'open-setup-tools', button: 'Show what is missing' }
  }
  if (toolsMissing === 0 && validatorReady === false && projectIsBidsOrPrism) {
    return { text: 'The data checker is not installed, so this project cannot be checked yet.', action: 'install-validator', button: 'Install the data checker' }
  }
  return null
}
