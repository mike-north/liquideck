# @liquideck/secrets

## 0.0.1

### Patch Changes

- e4f5a41: Keep `apiToken` and `ApiToken` in separate files even on case-insensitive filesystems. To upgrade, update the deck project's LiquiDeck packages. If the secrets command is missing, run `pnpm add -D @liquideck/secrets` in the project. Verify each secret and store it again with `pbpaste | pnpm exec liquideck-secrets set <name>` using its exact declared name. Push the deck again and restart any running simulator. The installed deck keeps its bundled store code until a new build is pushed.

  Secret rotation refuses to replace a file with multiple hard links, keeping the old value unreadable through its aliases.

  Delete an old file only after confirming every consumer that could read it has switched to the current format with the credential stored under its exact declared name, or has been retired. Check all projects that share the store, including decks that declare a differently capitalized name for the same legacy file. For an installed deck, require a successful push acknowledgement or verify that the updated worker is running after a reinstall. Keep the old file if a push was refused or went unacknowledged until you confirm the updated worker is running. Keep it whenever any consumer's upgrade is uncertain.

  Old files in `~/.config/liquideck/secrets/` have the secret name as the entire filename, such as `mactsApiKey`. Keep the current files, whose names start with `v1-` followed by lowercase hex digits. If a credential may have appeared in a log, replace it with its provider and store the replacement using the same command.

- a8ee753: Published JavaScript source maps embed their original source, so debuggers can
  show it directly from an installed package.
- 017f4cf: A deck's `PATH` no longer falls back to the operating system's home folder.
  When the environment a deck runs in has no `HOME`, an empty one or a relative
  one, the directories under the home folder (`~/.local/bin` and `~/.cargo/bin`)
  are left out of its `PATH` and the plugin logs why, once. The kept-data store
  and the secret store follow the same rule, now with the same message when
  `HOME` is missing, empty or relative: `The user's home folder cannot be found`,
  saying which of the three was seen and what to set.
- e0b6cd7: Storing a secret now replaces it atomically: the new value is written to a private file beside the old one and renamed over it, so a failed write leaves the old value intact. A secret whose path is a link is refused rather than written through. A process that can write the user's config directory itself is out of scope: it could already read or replace the credentials.
- e6c943e: The secret store now finds its folder from the `HOME` of the environment it runs in, so a deck worker started with its own `HOME` reads and stores secrets there and never reaches the real home folder. When `HOME` is missing, empty or relative, a source or action that declares a secret fails, and the deck's log says which of the three it saw and to set `HOME` to the absolute path of the home folder; a deck that declares no secret is unaffected.
- Updated dependencies [a348f75]
- Updated dependencies [1002d9d]
- Updated dependencies [55148c9]
- Updated dependencies [617277e]
- Updated dependencies [087798f]
- Updated dependencies [1bbe6d3]
- Updated dependencies [c3e0727]
- Updated dependencies [c324507]
- Updated dependencies [7599fad]
- Updated dependencies [bc0a04e]
- Updated dependencies [9d60d87]
- Updated dependencies [ad9a8ba]
- Updated dependencies [cc0afce]
- Updated dependencies [860168b]
- Updated dependencies [a472b35]
- Updated dependencies [8b8cfa7]
- Updated dependencies [5c7480d]
- Updated dependencies [733e786]
- Updated dependencies [5336583]
- Updated dependencies [05e52c5]
- Updated dependencies [b1cf7bb]
- Updated dependencies [86f5821]
- Updated dependencies [4112467]
- Updated dependencies [3055b91]
- Updated dependencies [e25b2d3]
- Updated dependencies [b34931d]
- Updated dependencies [aab02f5]
- Updated dependencies [90b1779]
- Updated dependencies [438254d]
- Updated dependencies [6240f43]
- Updated dependencies [174a6b9]
- Updated dependencies [a764350]
- Updated dependencies [4abe26d]
- Updated dependencies [d02d062]
- Updated dependencies [f7662b2]
- Updated dependencies [d3dfbfb]
- Updated dependencies [962d18e]
- Updated dependencies [f1309cd]
- Updated dependencies [fbfad4d]
- Updated dependencies [55fbb4b]
- Updated dependencies [bd2c422]
- Updated dependencies [41e0b2a]
- Updated dependencies [a8ee753]
- Updated dependencies [b7e1e9c]
- Updated dependencies [f13ea27]
- Updated dependencies [f8a263f]
- Updated dependencies [8b071e2]
- Updated dependencies [c97518c]
- Updated dependencies [70dde55]
- Updated dependencies [675b1c7]
- Updated dependencies [025c8a5]
- Updated dependencies [dc1a62a]
- Updated dependencies [e8600a0]
- Updated dependencies [7676302]
- Updated dependencies [da931c0]
- Updated dependencies [8403360]
- Updated dependencies [f32422f]
- Updated dependencies [fc4f121]
  - @liquideck/core@0.1.0
