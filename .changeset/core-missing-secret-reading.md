---
"@liquideck/core": minor
"@liquideck/testing": minor
---

A source stale because a secret it declares is not stored now says so on its
reading: `Reading.missingSecret` holds the secret's name and the store's
`howToStore` sentence, never a value, so a key can show which secret to store.
A world reports the cause by rejecting with the new `MissingSecretError`, and
`Source.secrets` lists the names a source declares. The test deck takes
`missingSecrets` to start a deck with secrets missing, and keeps every line
the deck logged in `logged`.

Runtime log lines remove declared secret values, including values not yet
used, as raw and JSON-escaped text. The protection also applies when a world
rebuilds a request context. Values the store could not supply and other
encodings are not covered.
