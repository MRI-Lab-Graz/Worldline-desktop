// Links that may open in the person's own browser. https only, exact host names (no wildcards, no sub-domains,
// no user:password@); anything else is refused and nothing opens.
const HOSTS = new Set(['worldline-desktop.readthedocs.io', 'openneuro.org', 'zenodo.org', 'osf.io'])

export function isAllowedExternalUrl(url) {
  if (typeof url !== 'string') return false
  let parsed
  try {
    parsed = new URL(url)
  } catch {
    return false
  }
  return parsed.protocol === 'https:' && !parsed.username && !parsed.password && !parsed.port && HOSTS.has(parsed.hostname)
}
