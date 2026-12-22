---
"@liquideck/core": minor
"@liquideck/testing": patch
---

Describe work owed by kept data with a pure `due` callback and register its source in `DeckSpec.dueSources`. The deck loads every registered source, selects effects at a fresh admission check and can perform a loaded obligation late. Waiting work reserves no input order; exclusive actions retain ordinary supersession, including within one selected set.

Attempt memory is local to a mount. Empty selections log once, and unchanged owed records may be selected again after restart. Processed detach disables due admissions and continuations. Due action bodies currently refuse kept writes. The test deck validates registration when serving data and records selected actions without running their bodies.

Unavailable required data leaves the moment eligible after read recovery. Expected changes to another listed due source are refused before the set runs. Retirement and stop report reached work and waiting continuations with their respective reasons; future obligations remain for the next mount without a missed-work diagnostic. The registration helper is available from the core root, with no additional published subpath.
