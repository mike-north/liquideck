---
"@liquideck/simulator": minor
---

Host the deck in the simulator on the emulated Stream Deck app, through the
plugin's own surface, so the page shows what the device does. Pages change as
on the device: by dragging across the strip past a slice's width, by the new
`‹` `›` buttons or the ← → keys, all of which swipe and wrap, or by a key that
shows a page, which now goes through the device's page request. The page
buttons are gone, since the device cannot jump to a page; the page marked is
the one the device shows. A banner shows anything the real app would get
wrong silently, such as images sent faster than it draws them.
