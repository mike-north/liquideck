---
"@liquideck/core": minor
---

A release decides from what the control showed when it went down. A key's
`tap`, `hold` and `up`, and a dial's `press` and `hold`, are now given what
`read` returned at the down, not a fresh read at the release. A key whose
`down` changes its own data can tell at release what the user pressed: a
push-to-talk mic goes live on `down`, and its `tap` mutes only a mic that was
already live. Data that changes between the down and the release for any
other reason, such as a fetch that lands, does not reach the release either.
The view a press is handed is the view at the press.

A release belongs to the control that went down. When another control sits
at the place by the release, or nothing sits there now, or the down found
nothing to press there, the release performs nothing, so a release never
performs a key the user did not press: not the key on a page the `down` showed, not a list item a fetch laid
on an empty place, and not a key a container uncovered or covered. A key
whose `down` shows another page therefore cannot make the key at that place
on the new page act on the same release; the user presses it afresh, unless
the same key sits at that place on both pages, when the release performs. Two
keys built from one spec are two controls. A key placed on two pages is one
control on both. In a container's area the control is the container's
showing, from its opening for an item to its closing: a release in the same showing finishes the press of the key
pressed, on that key's own reading, even when content that is a function of
the view has since built the key anew or laid another key there. Only a
release with no down, whose down came before the deck started, is a tap of
the key there now, read at the release, and so is a repeated release. A
container that closes and shows the same item again is another showing only
if a draw saw it closed in between.

A key whose own `down` throws or is refused was still pressed, so its release
performs its `tap` or `hold` and `up`.

When a control's `read` throws as it goes down, or finding it throws (a
container's `shows`), the press is refused there, once, and the release of
that control does nothing, a key's `up` included. A surface logs one line for
the press, "A key going down failed" or "A dial going down was refused",
where a key with only a `tap` used to log its refusal as it came up.
