---
name: before-any-code
description: This skill should be used after research and before the first file of a LiquiDeck key, dial or source is written: when a design is about to be proposed to the user, when the user's ask leaves the look or the behaviour open, or when a key will need data from an app. It gives the three things that are said to the user, and settled with them, before any code.
---

# Three things before any code

Each is said to the user, plainly, and the user's answer is taken before a file is written. Code written before these three are settled is written twice. Before writing the proposal, the orchestrating agent reads the project's `notes/integrations.md` and `notes/marketplace.md` in full. A proposal is not ready to go to the user until the curator's note covers all five areas of `research-before-proposing` step 2; a guide entry for the app does not excuse any of them.

## 1. The styling source

Say which design language the keys will follow. The rule: match the app the keys are about (OmniFocus's own colours, type and the look of its Apple Watch complications, for an OmniFocus key), unless the deck already has a style, in which case the style wins and the app's language is not used. A deck without a style does not get one for a key: it draws its own picture, and the style is added when the deck has a reason (`arc`). A deck's style restyles by role, so a new key takes a role the style already names, or the proposal says which new role it adds and what the style does with it at each look. Name the source in one sentence ("the rings follow OmniFocus's complications: red, orange and yellow, the count inside, a small-caps label under it"), so the user can say no.

## 2. The ask is underspecified

The orchestrating agent carries the Marketplace research into the proposal: name and link the listings found, say which interactions they offer, and show their screenshots where possible. Say which screenshots cannot be shown and why, including when the search itself could not be completed. Ask the user, "Which features do you like?" A role's "findings are in" is not the handoff; the user must receive the findings and that question before choosing a design.

After each user answer about Marketplace features, the orchestrating agent relays it to the designer, who updates the preferences section of `notes/marketplace.md` before design or building continues.

The user may not know what a deck can do, so the sentence they said is the start of the design, not its specification. Offer two or three options that differ in something the user would care about: what a press does, whether a key expands into more keys, what is shown when there is nothing to show, and which keys move together (whether a mode or a choice is one key's own, shared by a group, or the whole deck's). Before recommending one, ask for the facts it depends on: a feature of the user's plan, something they must already have made or installed. An option that needs a fact nobody asked about is not yet an option. When the user answers a fact an option rests on against it, drop the option or re-offer it changed; never build it anyway. When research finds that the software has its own setting or definition for something the deck would otherwise decide, "follow the software's own setting" is an option: offer it, marked unverified if it is, and do not fold it into a fixed default. If a different data route is what reaches it, the option says so. Then say which one is recommended and why. When words will not decide it, build a throwaway prototype on the test deck and show the user a picture of each option: serialize the test key's finished `shows` tree with `keySvg` from `@liquideck/core`, save the SVG, and display it with the host's image viewer or a browser screenshot. Supply a fixed moment to preview motion, and show more than one moment when motion is the choice. Describe what a press does alongside the picture. Then throw the prototype away: nothing from it is kept, and the design is built from the user's choice. Do not build the literal sentence and ask afterwards.

A value the design needs and the ask does not give, such as a threshold, a colour or what a title too long for its key shows, is asked here, so that no test has to make one up later.

State a fixed threshold or window as the deck's own choice, with its exact boundaries. Only say it matches the app's default, setting, view or badge when evidence in the research note establishes that match; otherwise tell the user "I haven't checked whether this matches the app." Choosing a native field or status does not itself verify that correspondence.

The complete throwaway prototype is [`examples/test/preview.tsx`](../../examples/test/preview.tsx); run it with the project's JSX tooling. It runs no actions and fetches nothing. Its output is `proposal.svg`. The preview uses the same serializer as the device.

From [`test/preview.tsx`](../../examples/test/preview.tsx):

```tsx
const live = await startDeck(prototype, { at: "2026-11-02T10:40" });
const image = keySvg(live.key(0, 0).shows, new Date("2026-11-02T10:40:00.300"));
await writeFile("proposal.svg", image);
```

## 3. Data access and the permission prompt

Before any option is promised, the curator says whether the deck can reach the data and perform the actions at all, which route it will take and why, and what the user will be asked to allow: the macOS Automation prompt and the name of the process it will say is asking, any API key the user creates and what it is scoped to, any server the user must run. Say what is hard and what is impossible, in those words. What the research note marks unverified reaches the user as unverified, in the note's words: "not possible" is only for what research shows cannot be done, "I couldn't find it" stays that, and a page that failed to load is not evidence. Relay the curator's answer in the curator's words, and a finding of the curator's that bears on an option goes to the user too; a designer who guesses at a permission has promised something the deck may not keep.

## What this produces

A proposal the user has agreed to: the styling source, the chosen option, the route with its permission prompt, and what will not be possible. Building starts from it, with `build-a-key`.
