# "How was this file made?" and "Copy citation text"

**Why:** a scientist writing up results must be able to say how a file was produced and which state of the project was used.

**Goals:** from a file, reach the recorded command and inputs; from a marked version, copy one citation line.
**Non-goals:** re-running anything; naming a remote, share or address in the citation; software versions (own design later).

**Approaches:** (a) a button in Files that opens History at the last save of that file — reuses what History already shows (chosen);
(b) a second panel inside Files showing the command — the same thing twice.

**Behaviour**
- Each file row in Files: "How was this file made?". Opens that save in History. A save without a run record says it was
  not made by a recorded command.
- Files of nested parts are not in the project's own saves: the app says so.
- On a marked version in History: `<project title or folder name>, version <name>, save ID <id>, <day month year>.`
