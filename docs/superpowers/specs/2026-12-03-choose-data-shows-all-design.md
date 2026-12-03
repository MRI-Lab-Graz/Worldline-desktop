# Choose data shows all available data

**Why:** only large (git-annex) files were listed. Recordings stored directly in git, such as small physio files, looked
as if they did not exist.

**Design (approved):** Choose data also knows the files stored in git inside modality folders. A recording kind made only
of such files is shown as a plain line, "… · already on your computer", with nothing to tick. A modality made only of
them says so in the Modalities list. They are never downloaded and never touched by Free up space.

**Approaches:** a one-line hint that some files are not listed (does not say which); show them with a note. Chosen: show.

**Not doing:** listing files outside modality folders (README, tables at the top); changing how any file is stored.
