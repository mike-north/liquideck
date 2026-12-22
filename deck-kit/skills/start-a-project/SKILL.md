---
name: start-a-project
description: This skill should be used when a user asks for anything on their LiquiDeck deck and the folder holds no LiquiDeck project yet, no `package.json` that depends on `@liquideck/core`, such as a first "make me some buttons for OmniFocus" in an empty folder, or "start a new deck". It gives the starter project to copy and the commands that prove it, before the arc's first step.
---

# Start a project

A deck lives in a user project: a folder with a `package.json`, a `tsconfig.json`, `src/` and `test/`. When the folder the user works in has no `package.json` that depends on `@liquideck/core`, start one before the arc's first step, from the starter beside this skill, `${CLAUDE_PLUGIN_ROOT}/skills/start-a-project/starter/`.

The starter holds one key, the counter, on the top-left key of one page, with its tests on the test deck; the scripts a project runs (`check`, which is the types, the places and the tests, and `check:types`, `check:places` and `test`; `dev`, which opens the deck in the browser simulator, and `build:deck`, which packs it into a plugin and installs nothing; `push:deck`, which finishes a tested change once the deck is installed, as `tell-the-user` says); the framework's dependencies at the versions released with this plugin; a `pnpm-workspace.yaml` with the one install setting they need; and a strict `tsconfig.json` that draws in JSX. None of it is a choice the user makes, so none of it is written by hand, asked about or explained to them.

1. Look first. If the folder already has any of the starter's files (`package.json`, `pnpm-workspace.yaml`, `tsconfig.json`, `README.md`, `src/`, `test/`), copy nothing: the folder is someone's project, so ask the user where the deck should go.
2. Copy the starter in as it is: `cp -R "${CLAUDE_PLUGIN_ROOT}/skills/start-a-project/starter/." .`
3. `pnpm install`.
4. `pnpm run check` and `pnpm test`, both green. A red one is a problem with the starter or the machine, never something to fix in the project: tell the user what failed, in their words, and stop.

The orchestrating agent does this. Copying the starter unchanged writes none of a role's layers, so it is the one time the orchestrator puts files under `src/`; everything after is the roles'. Then the arc begins, and the counter stays until the first real key is placed (`arc`, "The starter and the style").
