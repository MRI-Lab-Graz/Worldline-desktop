# Choose data: modality first, then what it contains

**Why:** physio recordings sit in two places, and the flat lists (task, acquisition, direction, type, file ending) did not
say what belongs to which modality.

**Design:** the panel offers Subjects, Sessions and Modalities. Each modality unfolds where it is listed, ticked or not (changed 2026-12-05 after trying it): one box per kind
of recording (every name part except sub, ses and run, plus the type; the same for BIDS and PRISM modalities), all
ticked once the modality is ticked; ticking one in an unticked modality takes only that one. Untick what is not wanted, or use All / None. Run is a list of its own, shown when the choice has runs; it only
narrows files that have a run. Files in a `physio` folder are listed under func when the data has func; a data set
without func keeps physio as its own modality. When everything chosen is already here, the panel says so.

**Approaches:** keep flat filters and add hints (does not answer "what is in func"); a tree per subject (far too long
with 121 subjects). Chosen: per-modality lists, stored as what is unticked, so new kinds that appear when subjects are
added start ticked.

**Not doing:** no change to which files are listed (git-annex files only), or to the side files that come along.
