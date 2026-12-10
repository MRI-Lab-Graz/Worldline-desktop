// The address of an OpenNeuro dataset's web page is not a repository address: git cannot clone it. OpenNeuro mirrors
// every dataset at github.com/OpenNeuroDatasets/<id>. The result is built from the validated id only, never from the
// pasted text, and it is only ever suggested to the user, never swapped in silently.
export function openNeuroRepoAddress(text) {
  let url
  try {
    url = new URL(String(text ?? '').trim())
  } catch {
    return null
  }
  if (url.protocol !== 'https:' || !['openneuro.org', 'www.openneuro.org'].includes(url.hostname)) return null
  return openNeuroRepoAddressFromId(/^\/datasets\/(ds\d{6})(?:\/|$)/i.exec(url.pathname)?.[1])
}

// The one rule: only an exact dataset number such as ds000001 (no spaces, no path, no address) makes an address.
export function openNeuroRepoAddressFromId(id) {
  return typeof id === 'string' && /^ds\d{6}$/i.test(id) ? `https://github.com/OpenNeuroDatasets/${id.toLowerCase()}` : null
}
