# Sync asks the server before it says "synced"

**Why:** the Sync tab compared with what this computer last heard, so "Everything is in sync" could be out of date.

**Design:** opening Sync (and "Check now", and after Get updates / Send) fetches only the tracked branch from the
tracked remote. No file, local branch or tag changes; nothing is merged. Green "✓ Everything is synced" only after a
successful check with nothing waiting, nothing unsent and nothing unsaved; amber lists what is waiting; grey "Could
not check the server" with the last successful time. Without a successful check the counts never say "none waiting".

**Security:** never a password prompt; 20 s limit; hooks and background maintenance off; no `ext::` transport; the
raw error is not shown (it can hold credentials). The automatic check runs only while the folder is still trusted,
without asking; "Check now" may show the trust question. A server that is a folder is only read, as Get updates does
(git treats fetching from an untrusted repository as safe). Get updates and Send stop a running
check first.

**Approaches:** check at every project start (slows opening, fails offline); button only (green is rarely seen).
Chosen: on opening Sync, plus the button.

**Not doing:** nested folders are not fetched one by one (a send also moves the project itself).
