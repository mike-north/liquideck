---
"@liquideck/plugin": patch
"@liquideck/secrets": patch
---

A deck's `PATH` no longer falls back to the operating system's home folder.
When the environment a deck runs in has no `HOME`, an empty one or a relative
one, the directories under the home folder (`~/.local/bin` and `~/.cargo/bin`)
are left out of its `PATH` and the plugin logs why, once. The kept-data store
and the secret store follow the same rule, now with the same message when
`HOME` is missing, empty or relative: `The user's home folder cannot be found`,
saying which of the three was seen and what to set.
