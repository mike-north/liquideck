---
"@liquideck/plugin": patch
---

A packed deck's CommonJS dependencies (`.cjs`, `.js` in a `"type": "commonjs"`
package, and `.js` in a package with no `"type"` whose syntax Node 24 loads as
CommonJS) that locate their own files through `__dirname` or `__filename` now
work: each gets the absolute directory and path it was read from on the
packing machine, as it does unbundled, so a native helper beside its wrapper is
found with no workaround in the deck. ES modules are unchanged, including
paths derived from `import.meta.url`, which resolve against the bundle.
