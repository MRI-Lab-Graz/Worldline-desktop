// Ctrl+S (Windows, Linux) or Cmd+S (macOS). AltGr arrives as Ctrl+Alt on Windows, so Alt never counts.
export const isSaveShortcut = (event) =>
  (event.ctrlKey || event.metaKey) && !event.altKey && !event.shiftKey && !event.repeat && event.key.toLowerCase() === 's'
