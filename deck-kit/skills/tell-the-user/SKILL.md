---
name: tell-the-user
description: This skill should be used when a LiquiDeck build is finished and the user is about to be told the result: after `pnpm run check` and `pnpm test` are green on a new key, dial or source, or when a design turned out not to be possible. It gives the final push for an installed deck, the three things the user is told and the order to tell them in, including every place the build differs from the ask.
---

# What the user is told at the end

The user does not read the code. They are told three things, in this order, in plain words and without file names unless they ask.

## 1. What was built

Each key or dial by where it sits and what it does: what it shows, what a tap does, what a hold does, what it looks like when the data is stale or missing. Say what was chosen from the options and why, in a sentence. Say how to see it and how to put it on the deck, as the project's README says.

Once `pnpm run check` and `pnpm test` are green, the designer runs `pnpm run push:deck` as the last step of a change to an installed deck. It runs `liquideck-plugin push src/deck.ts` in the starter, builds the deck and waits up to ten seconds for the shell to answer. The designer hands back its exit code and message; the orchestrating agent reports that outcome here, with what was built.

First establish whether this project's deck has been installed. The shell writes `dist/live/status.json` (under the project's configured output folder when it uses another); it records that a shell answered for this project. Or the user has confirmed installing this project's deck. `build:deck`, a packed `.streamDeckPlugin` file, and `dist/live/current` are not installation evidence: packing and pushing can write builds without an install. A stale status file never proves the deck is running now; only a fresh successful push does. A project you started in this conversation, where nothing has been handed to the user to install, isn't installed: do not push and do not ask; give the first-install handoff. Only for an existing project, if neither a shell status nor the user's confirmation settles it, ask the user whether this project's deck is installed rather than guessing or using push to find out.

Before the first install, do not push. Keep the existing handoff: give the user the `build:deck` step and the printed `open` command when they want the deck on hardware, as the README says. An agent never installs a deck itself, runs that `open` command, or confirms an install in the app.

Report what the command says:

- Exit **0**: the deck is running. Only this outcome lets you say the change is on the device.
- Exit **1**: the change needs a reinstall, for example because it adds a page, or something else stopped it. The old deck keeps running. The printed advice says which:
  - Advice to uninstall LiquiDeck and pack again means a reinstall. Pass the printed reason and that advice to the user, with the exact `open` command that `pnpm run build:deck` prints, because only the user can confirm the install.
  - Anything else is not a reinstall. When the reason says no installed slots have appeared, ask the user to select LiquiDeck's profile on the device, then have the designer push again. Otherwise, such as for a build error, the designer fixes the cause the reason names and pushes again.

  Either way, do not say the change is on the device.

- Exit **2**: no shell answered. Say the deck isn't confirmed running and name the likely causes the command prints: the plugin may not be installed, may belong to another project, or may not be running. Never report success, retry in a loop, or try to start anything yourself.
- Exit **3**: another push holds the folder, or a claim was left behind. Report the printed message and say the change is not confirmed running. If the message names a push process, wait about ten seconds and ask the designer for one more push; the other push delivers only its own build. If exit 3 occurs again, or the message names a claim left behind without naming a push process, tell the user the message. Never remove `.push-claim` yourself or retry in a loop.

If the command fails before giving one of these outcomes, report the failure and leave the change unconfirmed on the device.

Name a fixed threshold or window as the deck's own choice, with its exact boundaries. A claim that the result matches the app's default, setting, view or badge needs evidence in the research note that establishes that match, including when the deck uses native fields or statuses; without it, say "I haven't checked whether this matches the app."

## 2. What it will ask the user to allow

Before they run it: the macOS Automation prompt, with the name of the process it will say is asking; any API key they must create, with the command and the scope, run in their own terminal, and how they store it: copy it, then `pbpaste | pnpm exec liquideck-secrets set <name>` in the project, so it is never pasted into the conversation; any server they must start and how it starts at login. Say what happens on the deck while a permission is missing or a server is down: the key keeps its last value marked stale, never a zero. Say what a press that changes the world shows: the change at once, and what the key goes back to if the app refuses it. The setup steps given to the user are the guide entry's, complete and in order. Before writing one, read what the ask says the user already has: a tool already installed, a key already stored or a shortcut already made is left out, or marked "if you haven't already" when the ask leaves it open, because a step for something the user has makes them doubt the rest. Before the handoff, check every named setup tool against the license evidence in `notes/integrations.md`, including each package in an installation command. If one is missing, the curator confirms its license and records the evidence before it is named to the user; a sufficient registry license field needs no separate repository `LICENSE` fetch. A claim the research note marks unverified is said to be unverified, in the note's words, not left out.

## 3. What is not possible, and what differs from the ask

Everything the design asked for that no route could do, and what was done instead or left out, with the reason in one sentence each. Then every other place the build differs from the ask: a behaviour that works another way, a value chosen where the ask was silent, a text cut to fit. Before writing this list, read the project's notes and each role's handback and carry every difference they record into it. A difference written down in a note and missing here is one the user never hears about. "Not possible" is only for what research shows cannot be done; what was not found is said to be not found, and what is unverified stays unverified. Nothing is softened: a key that cannot filter the app's view to one state says so, and says what it opens instead.

## What is not said

The lines the roles wrote to satisfy the framework are a report for LiquiDeck, not for the user; keep them in the handoff to the orchestrating agent, which records them, and out of what the user reads.

## Recovery clarification — 2026-11-09

For a profile page-count, device, profile-name or shell-protocol refusal, pass the
reason and exact printed `open` command together with this recovery: in Stream
Deck **Preferences → Plugins, uninstall LiquiDeck** (removes its profiles), then
install the newly packed plugin fresh. The owner observed Stream Deck 7.6.0
(23012) retaining existing profiles/page counts on update install; a renamed
build added no profile and did not switch. Never promise that a simple reinstall
replaces a profile or activates a renamed one. A refused push preserves the old
working deck; after uninstall it must be installed fresh. Missing installed-slot
evidence is a refusal, not proof the new deck is running. Only the shell's fresh
successful mount acknowledges running. These instructions supplement the exit
codes above; all worked examples remain unchanged.
