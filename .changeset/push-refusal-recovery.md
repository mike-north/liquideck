---
"@liquideck/plugin": patch
---

Push checks the stored build before requesting a mount and again at acknowledgement. If verification finds a damaged build, push reports how to repair it. The shell can answer a refused push even when it cannot update mount status. Push quotes shell diagnostics. When the refusal calls for a fresh or conditional install, push prints its own **Install recovery** instructions after writing the archive. This includes the earlier protocol-12 shell's invalid-slot refusal when the installed layout key matches.
