# Run & record moves under "Advanced"

**Why:** the app is for easy version control of big data. Run & record is a power feature (it runs a typed command). It stays, but it must not look like part of the everyday loop. Decided 2026-12-12: keep it, add nothing to it (no software versions, environments or containers for now), and move it under "Advanced".

**Goals:** the last tab of the project is **Advanced**. It holds Run & record exactly as it is today.
**Non-goals:** no new run features; no change to the confirmation dialog, the administrator switch, or what is recorded; "Analyses" stays where it is (it belongs to the Raw data / Analysis switch at the top).
**Anti-goal:** a second way to start a run, or a setting in Setup that hides it.

**Approaches**
- (a) The tab **Advanced** at the end of the project tabs; its panel holds Run & record. Chosen: smallest change, same keyboard and screen-reader behaviour as the other tabs, nothing hidden behind a second click.
- (b) A fold "Advanced" in the tab column, holding the tab. Needs new keyboard handling inside a tab list. Not chosen.
- (c) A group in Setup. Setup is for settings; running a command is work with output. Not chosen.

**Design (my calls)**
- The tab keeps its id and its rule: hidden on BIDS and PRISM raw data (then Advanced is hidden too, as nothing else is in it), shown in analyses, derivatives and other projects.
- Order: Save, Files, Sync, History, Analyses, Advanced.
- Panel: heading "Advanced", one line "For people who run their own commands. Most projects never need this.", then the existing "Run & record" part unchanged.
- Text: README, tutorial 06 and SECURITY.md say "Advanced → Run & record". Screenshot 10 is retaken after the layout is final.
