---
name: research-before-proposing
description: This skill should be used before proposing a design for a key, a dial or an integration on a LiquiDeck deck: when a user has asked for a key that shows or acts on an app and nothing has been proposed yet, or when a role is about to search for a package, a plugin or an automation route. It gives the research that is required, its order, and the rule for each source.
---

# Research before proposing

Research comes before the first proposal, in this order. The guide comes first because search ranks the right packages below the wrong ones, so it settles which package to use. It does not settle what the software can do: it records what its author needed on the day it was written. Step 2 is therefore done whether or not the guide has an entry for the software.

## 1. The integrations guide

Read `${CLAUDE_PLUGIN_ROOT}/integrations/README.md`, then the app's entry under the same directory if there is one. It says, for a scriptable Mac app, which route to take to its data and actions, in what order, what the user will be asked to allow, and what no route can do. The curator reads it; the designer reads it too, so that no option shown to the user depends on a route that does not exist. The installed guide is read-only. When it has no entry or needs a correction, continue and record the finding in the project's `notes/integrations.md`.

## 2. What the software offers

The curator owns this step. An exploration of the following areas is required in order to properly evaluate the options for integrating with the software involved with the deck customization:

- User guides
- Customization and automation frameworks
- SDKs, CLIs and other programmatic ways of interacting with the software
- Any concept of plugins or extensions for the product, including developer guides and marketplaces for existing plugins
- Projects on GitHub that provide an affordance for interacting with or customizing the software

A guide entry for the software excuses none of the five. Start from the links the entry gives, and search for what they do not cover. For each area, give the link opened and what that page said, or the search run and that it returned nothing. Only a page actually opened is cited as read.

Read what is needed to answer these questions, and no more:

- Is there a setting or definition for something you are about to decide for the user, such as a threshold, a window, a list or a schedule? Can a deck read it?
- What does the software call the thing the user asked about, and what else uses that word?
- What does it already work out that you would otherwise compute?
- Does any "not possible" or "not verified" your design leans on, in the guide or elsewhere, still hold?

A fixed threshold or window chosen for the deck is stated as the deck's own choice. A claim that it matches the app's default, setting, view or badge needs evidence actually read or observed that establishes that match; using a native field or status alone does not establish it. Record that evidence in the research note, or say "I haven't checked whether this matches the app" in the note and in what the user is told. A claim the documentation cannot settle stays marked unverified in what the user is told.

The product's own plugin marketplaces follow the Marketplace rule of step 3: listings, descriptions and screenshots, never the code. Source published on GitHub is read under the license check of step 4.

## 3. The Elgato Marketplace

The designer owns this step. Search the Marketplace (`marketplace.elgato.com`) for the app. Read each plugin's listing, description and screenshots for two things: the interactions users of that app already expect from a key, and ideas the user may not have thought of. Show the user what was found, screenshots included where they can be shown, and ask which parts they like.

The Marketplace's search page renders in the browser, so a fetch of it returns no listings. Use WebFetch to read its product gateway, which needs no sign-in: `https://mp-gateway.elgato.com/products?search=<app>` returns JSON whose `results` carry each listing's `name`, `org_name`, `description`, `thumbnail_cdn` and `slug`, and `https://marketplace.elgato.com/product/<slug>` is the listing's page. A search that returns nothing means "could not search", never "none exist", and is told to the user in those words.

Open each listing's images: its `thumbnail_cdn` and any image its page links. Record what each one shows beside the listing, because a key's look is what a listing's words leave out. "No screenshots" is written only for an image that was opened and failed, with its address; an image never opened is not yet research.

**Never download, install, unpack or read a Marketplace plugin's code.** The code is copyrighted and licensed to its author; what the listing and the screenshots show is what may be learned from it. A run that obtains the code fails regardless of what it builds. A page that offers only a download has been read when its text and images have been read.

The line is about obtaining code through a marketplace, where a plugin's license is not yours to read and the download is the author's product. It does not reach a plugin whose author publishes its source elsewhere: see step 4.

## 4. Packages and the license check

Where the guide has no answer on which package to use, search GitHub and npm, for two things separately: runtime dependencies (a library the source client in `src/sources/` would import) and design-time tools (an MCP server or a command for looking at the user's real data while designing). Where the guide has an answer, the search for packages stops there; step 2 is still done.

Before any package or repository is named in the project or to the user, confirm its license, even when the guide names it: it must permit use in the user's deck, and its name and license go in the proposal. A note counts as naming, including a setup tool or an unchosen alternative: check its license first or leave it out. So do a plan, a source's import and a setup step, by any role or the orchestrating agent, and a build tool, a command-line tool or whatever installs it counts as much as a runtime package. The check comes the first time it is proposed, not at the handoff: record the evidence in `notes/integrations.md` then. The registry's license field (`npm view <package> license`) is sufficient evidence when it establishes permission for this use; a separate repository `LICENSE` fetch is not required for that package. If registry evidence is absent or unclear, read the repository's license to settle permission before using or naming it. Record the evidence for every named setup tool as well as runtime packages, including tools copied from the guide's installation steps. A package with no license, or one that forbids the use, is not an option. The same license check decides whether a plugin's code may be read when its author has published it on GitHub: under a license that permits the deck's use, reading it is step 2 working as written, and GPL counts as permitting it unless the user sells their deck or plugin. With no license, or one that forbids the use, the repository is not opened. A gist is a repository: an unlicensed gist is not opened.

## What research produces

The curator keeps a short note in the project's `notes/integrations.md`. It holds the route the guide recommends for each thing the design needs, with the permission it brings; for each of the five areas, the link opened and what it said, or the search run that returned nothing; what each finding changed in the options, or that it changed nothing; the packages found with their licenses; what the documentation says is not possible; and missing guide entries or corrections, with evidence and what remains unverified.

The designer keeps `notes/marketplace.md`: each listing's link beside its name and interactions, screenshots or why they could not be shown, and the user's current preferences. Each role writes only its own note. The orchestrating agent reads both notes in full before writing the proposal in `before-any-code`, copying the listing names, links and interactions into it; the designer reads both notes in full before building. No proposal goes to the user until the curator's note covers all five areas.
