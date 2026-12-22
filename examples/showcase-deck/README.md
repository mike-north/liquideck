# showcase-deck

A sample LiquiDeck user project that shows what a deck can do when it reads
two things at once: the coding agents that need an answer, and the day's
meetings. Everything it shows is made up, so it runs with nothing installed.

![The deck in the simulator: a ring over four keys counts three agents that need the user, a session's command is on the strip, and Allow, Deny and Open are beneath the sessions](../../docs/images/simulator-showcase.jpg)

```bash
pnpm run build
pnpm --filter showcase-deck dev
pnpm --filter showcase-deck test
```

The sample story starts when the page loads: an agent asks for permission
after six seconds, more stop over the next minute and a half, and a meeting
starts two to seven minutes in.

## What it does

- **Attention.** Four keys pulse as one ring while a session needs the user,
  in the colour of the most pressing reason: permission, then a question,
  then a failure. A finished session does not count. A tap puts that
  session's words on the strip, and the next tap moves to the next session.
- **Sessions.** One key each, up to six: the name, why it stopped, and for
  how long. A tap picks it.
- **Answers.** Allow and Deny for a command, or a question's own choices, and
  Open. Only what the strip shows whole can be answered: a command that is
  cut, has a second line or holds a character that does not draw offers Open
  alone. The answer names the request it is for, and is refused if the
  session has since asked something else.
- **The day.** The strip is six hours, one a slice, with now in the second.
  Any dial scrolls, a press comes back to now, and a tap on an hour picks its
  meeting. In the last minute before a meeting a countdown fills the strip,
  and a tap on it joins.
- **The meeting keys.** A ring that empties toward the next meeting, then
  through it, with its title, Join and Running late.
- **Quiet.** During a meeting nothing on the agent keys moves.

## Where things are

- `src/sources/hook-records.ts`: why a session stopped, read from its latest
  [Claude Code hook](https://code.claude.com/docs/en/hooks) record.
- `src/sources/agents.ts` and `src/sources/calendar.ts`: the two sources and
  their actions. Both are stand-ins over made-up data
  (`src/sources/sample-sessions.ts` is the agents' story).
- `src/keys/wide.tsx`: one picture over four keys.
- `src/keys/`: one file per control, and `looks.tsx`, the table of how each
  reason looks.
- `src/state/chosen.ts`: what the user is looking at. Each choice lets go by
  itself.

## Making it real

The sources are the only files to replace. For the agents, a hook would
write each session's latest record where the source reads it, and a
`PermissionRequest` hook would wait for the deck's answer and return it. A
session that ended its turn with a question in words has no such hook
waiting, so it can only be opened.
