---
"@liquideck/plugin": patch
---

A deck's code can now run the command-line tools you installed by name. Its
`PATH` is the system directories followed by `/opt/homebrew/bin`,
`/usr/local/bin`, `~/.local/bin` and `~/.cargo/bin`, where before it held the
four system directories only. A tool installed anywhere else is still run by
its absolute path. The change is in the plugin's shell, so an installed
plugin keeps the old `PATH` until it is packed and installed again.
