---
"@liquideck/plugin": minor
---

The plugin keeps each kept source in
`~/.local/state/liquideck-kept/<profile name>/<file name>.json`, so its data
survives a plugin restart, a push, a reinstall and a clean build. In
`<file name>`, each capital letter of the kept source's name is written as
`_` and the letter in lower case (`Focus` in `_focus.json`, `micLevel` in
`mic_level.json`), so two kept sources whose names differ only by case keep
separate files even on a disk that ignores case. The folder is keyed by the
profile name, so a renamed profile starts from `initial`. During a
push, kept data passes from the old build to the new one when the new one is
accepted: the old build's later writes are refused and logged, and the new
build loads the last value the old one kept, so a push shows loading
briefly. An old build that is stopped mid-save leaves no temporary file
behind: the new build removes it before it loads. When the deck's
environment has a missing, empty or relative `HOME`, kept sources read as
unavailable and the deck logs which it saw and what to set; nothing is
written anywhere, as the secret store also refuses such a `HOME`.

Reinstall the plugin once after updating (`pack`, then open the
`.streamDeckPlugin`): its shell now hands kept data over during a push, so a
push to an installed plugin from before this release is refused with "This
build uses another protocol; the deck needs a reinstall".
