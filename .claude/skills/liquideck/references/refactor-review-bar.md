# Reviewing a behaviour-preserving refactor

A refactor that claims to change no behaviour needs a stated bar, or every review round invents a new exotic input and no refactor can be shown clean. State this bar in the review brief and the pull request description.

In scope, the refactor must preserve:

- For plausible inputs: identical log text, thrown error type and message, ordering and persisted data.
- For any value or callback a deck passes in, including ones that throw or return odd values: no skipped cleanup or take-back, no lost or wrongly persisted data, no unhandled rejection and no unsettled promise.

Out of scope, because core does not defend against them and `main` already breaks under them:

- Stack-frame identity and `Error.stackTraceLimit` effects.
- Mutating an error object after it is thrown.
- The maximum re-entrant recursion depth before a stack overflow.
- Code that writes the runtime's private fields.
- Decks that replace or wrap JavaScript built-ins or globals (`Map`, `Array.prototype.*`).

List any known difference outside the bar in the pull request description. If another pull request touching the same file merged after CI started, merge `main` into the branch and recheck before signing off.
