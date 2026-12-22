---
"@liquideck/core": patch
"@liquideck/testing": patch
---

Preserve unrelated kept-source writes when an action fails. Restore each changed top-level field only while it still equals the value the failed press wrote, comparing nested values whole. Kept data rejects class instances, sparse lists, Array and Date subclasses, accessors and symbol keys before storage can change them. Numeric zero is normalized to positive zero when admitted, so reads agree with saved data. Data that throws during inspection is refused without interrupting a kept read or press. Test-deck starting data uses the same checks. Ordinary valid Dates, dense lists, frozen data fields and null-prototype records remain supported, and taking back a field preserves a null prototype. Group actions that replace the same field in an exclusive group; keep unrelated actions outside it. An earlier failure can otherwise undo an equal later write that worked.
