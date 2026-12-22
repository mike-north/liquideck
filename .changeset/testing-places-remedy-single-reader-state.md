---
"@liquideck/testing": patch
---

The `made-in-its-place` remedy for `state` now says where UI state that only
one control reads belongs: in `src/keys/` beside that control, in its factory,
a container's content or its file's module scope, not in `src/state/`. The
rule itself is unchanged: `state(...)` is allowed in `src/state/` and
`src/keys/`, and the check does not count readers.
