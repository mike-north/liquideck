# 04 — Install path

## Question
Can an agent install a plugin with as few user clicks as possible, and then poke it once it's running?

This decides whether onboarding can be "paste one line into your agent" with the agent conducting the whole thing.

## Hypothesis
An agent can install a packaged plugin by running `open` on the `.streamDeckPlugin` file, needing at most one confirmation click, and can reach the running plugin through a deep link.

## Unverified going in
- Opening a `.streamDeckPlugin` file hands it to the Stream Deck app, which installs it. Whether it shows a confirmation step is unknown.
- The Marketplace install button fires a custom URL scheme that an agent could open directly, skipping the browser. The scheme isn't documented.
- Plugins can receive deep links (`onDidReceiveDeepLink`).
- A plugin can bundle profiles in its manifest, and Stream Deck offers to add them on install.
- The Stream Deck app launches plugins without the user's login shell PATH, so tools like `git` may not be found.

## Steps
1. Package a throwaway plugin with the Stream Deck CLI and install it with `open`. Record every prompt that appears.
2. Bundle one simple profile in that plugin and record whether, and how, Stream Deck offers it.
3. Send the running plugin a deep link and confirm it arrives.
4. Log the environment the plugin process gets (PATH and anything notable).
5. Look for the Marketplace install URL scheme with any free Marketplace plugin. Note whether opening it directly works. Don't install anything you can't cleanly remove.

## Done when
We know the minimum number of clicks for each install route, whether deep links work, and what environment the plugin runs in.
