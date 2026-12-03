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
