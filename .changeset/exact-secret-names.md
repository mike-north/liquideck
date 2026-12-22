---
"@liquideck/secrets": patch
---

Keep `apiToken` and `ApiToken` in separate files even on case-insensitive filesystems. To upgrade, update the deck project's LiquiDeck packages. If the secrets command is missing, run `pnpm add -D @liquideck/secrets` in the project. Verify each secret and store it again with `pbpaste | pnpm exec liquideck-secrets set <name>` using its exact declared name. Push the deck again and restart any running simulator. The installed deck keeps its bundled store code until a new build is pushed.

Secret rotation refuses to replace a file with multiple hard links, keeping the old value unreadable through its aliases.

Delete an old file only after confirming every consumer that could read it has switched to the current format with the credential stored under its exact declared name, or has been retired. Check all projects that share the store, including decks that declare a differently capitalized name for the same legacy file. For an installed deck, require a successful push acknowledgement or verify that the updated worker is running after a reinstall. Keep the old file if a push was refused or went unacknowledged until you confirm the updated worker is running. Keep it whenever any consumer's upgrade is uncertain.

Old files in `~/.config/liquideck/secrets/` have the secret name as the entire filename, such as `mactsApiKey`. Keep the current files, whose names start with `v1-` followed by lowercase hex digits. If a credential may have appeared in a log, replace it with its provider and store the replacement using the same command.
