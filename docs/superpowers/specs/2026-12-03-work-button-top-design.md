# "Work on this project" on top, compact project block

**Why:** it is the main next step but sat in the middle of the project card; the card took too much height before Save.

**Design:** the button is the first thing in the project block, directly under the header, with the tool names on the
same line where there is room. Below it: icon, title and badges; folder path and subject count on one line; saved status
and last save on one line, last action on the right. The "Current project" and "Right now" headings are no longer shown
(the first stays for screen readers). Nothing else is removed; long paths wrap.

**Approaches:** a button standing outside the card needs its own show/hide wiring; as the card's first child it follows
the card as before. Chosen: first child.

**Not doing:** no changes to what the badges, status or log do.
