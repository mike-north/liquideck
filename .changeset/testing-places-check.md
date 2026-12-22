---
"@liquideck/testing": minor
---

A user project can check that it keeps to the model's places. `checkPlaces`
reads a project's `src/` and reports each module that sits in no place; each
source that imports what the designer writes; each of the functions of
`@liquideck/core` that make a part of the deck imported outside its place
(`defineSource`, `defineFeed`, `defineActions` and `action` outside
`src/sources/`, `key`, `dial`, `stripLayer` and `container` outside
`src/keys/`, `state` outside `src/state/` and `src/keys/`, and `defineRoles`,
`defineStyle`, `defineDeck` and `page` outside their own files); and each
value import of `child_process`, `http`, `https` or `http2`, or call of
`fetch`, outside `src/sources/`. Each violation names its file and line and
its rule, with a remedy to read. The new `liquideck-testing places` command
runs that check in the current directory and exits 1 on any violation, so a
project's `check:places` script is the command alone. `PLACES` lists the
places.

The check parses with the project's own TypeScript, now a peer dependency.
