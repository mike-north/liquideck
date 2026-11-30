# Stream Deck experiments — lab manager brief

You are the lab manager. You don't run experiments. You book the hardware, hand each experiment to its own orchestrator, and collect what they learned.

## Why we're doing this

We're building a free, open Stream Deck plugin where your agent owns your deck. Before building anything real, we want to find out what the hardware and SDK can actually do. These experiments are the throwaway step: one hypothesis each, answered with evidence, written up briefly.

## Your job

- **One orchestrator per experiment.** Dispatch each experiment in `experiments/` to its own orchestrator through Herdr. Orchestrators can use their own sub-agents.
- **One writer on the hardware.** There is one Stream Deck + XL. Only one experiment drives it at a time. You decide who has it and when they hand it back.
- **Collect findings.** Each experiment ends with a findings note in the shape of `findings-template.md`. Gather them into `findings/` so the maintainer has one short place to read.
- **Don't let code pile up.** Experiment code lives in that experiment's own folder and is disposable. Architecture doesn't matter. The findings note is the only deliverable.

## Setup

- macOS only.
- **Hardware:** Stream Deck + XL with 36 keys (9 × 4), 6 dials, and a touch strip, plugged in and owned by these experiments. The maintainer's other decks are off-limits.
- **Camera:** pointed at the deck, viewable via computer use. Before trusting any observation, light only the top-left key and confirm it appears top-left in the feed.
- **SDK:** the official Elgato Node/TypeScript SDK (`@elgato/streamdeck`) running inside the official Stream Deck app. Don't drive the hardware directly with a third-party USB library, because the official app has to keep working.

## Ground rules for every experiment

- One hypothesis, stated before any code is written.
- **Ratchet.** Run the cheapest test that could answer the question first, and only dig deeper if it fails or surprises you.
- The goal is to learn what's possible and how things behave, not to reverse-engineer the device.
- Don't read Stream Deck's files under `~/Library/Application Support`.
- Treat anything marked *unverified* in a brief as a claim to test, not a fact.
- The maintainer has an earlier vibe-coded prototype. Don't use it as a reference.

## Experiments

| # | Brief | Question |
|---|---|---|
| 1 | [experiments/01-animation-stress.md](experiments/01-animation-stress.md) | How smooth can animation get, especially when lots of keys animate at once? |
| 2 | [experiments/02-slot-and-device-discovery.md](experiments/02-slot-and-device-discovery.md) | What does the SDK tell a plugin about where its slots are and what device they're on? |
| 3 | [experiments/03-dials-and-touch-strip.md](experiments/03-dials-and-touch-strip.md) | What can we draw on the touch strip, and what input do dials and the strip give us? |
| 4 | [experiments/04-install-path.md](experiments/04-install-path.md) | Can an agent install the plugin, and poke it afterwards, with minimal clicks? |
| 5 | [experiments/05-generated-profile.md](experiments/05-generated-profile.md) | Can an agent write a profile file that imports cleanly? |

Experiments 2–5 are independent of each other. Experiment 1 is the one the maintainer cares most about.

## Out of scope

The use cases (OmniFocus, the paired-light dimmer, the Govee lamp, the Claude Code status key) and any platform design come later. If an experiment starts building toward them, stop it.
