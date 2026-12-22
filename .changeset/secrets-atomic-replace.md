---
"@liquideck/secrets": patch
---

Storing a secret now replaces it atomically: the new value is written to a private file beside the old one and renamed over it, so a failed write leaves the old value intact. A secret whose path is a link is refused rather than written through. A process that can write the user's config directory itself is out of scope: it could already read or replace the credentials.
