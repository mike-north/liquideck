---
"@liquideck/core": patch
"@liquideck/plugin": patch
---

Text that wraps onto several lines now draws on separate lines on the device.
The Stream Deck app ignores a `tspan`'s position, so lines ran together, as in
"Design review" reading "signrevie". The key image now holds one `text` per
line; the message shown when the deck cannot be found is drawn the same way.
