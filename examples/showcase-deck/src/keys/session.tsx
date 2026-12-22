/**
 * One key per session: its name, why it stopped, and for how long. A tap
 * puts what it said on the strip and its answers on the keys beneath.
 *
 * The keys follow the order the source lists the sessions in, never how
 * pressing they are, so with six or fewer a session does not change keys
 * when it stops.
 */
import { Animate, cutLine, key } from "@liquideck/core";
import { agents, type Session } from "../sources/agents.js";
import { chosenAsk } from "../state/chosen.js";
import { inMeeting } from "./attention.js";
import { ago, LOOKS } from "./looks.js";

/** How many sessions have a key. */
const KEYS = 6;

/** The sessions on the keys: all of them, or, when there are too many, without the finished ones that came first. */
function onKeys(sessions: readonly Session[]): readonly Session[] {
  const spare = sessions.filter(({ status }) => status === "done").slice(0, Math.max(0, sessions.length - KEYS));
  return sessions.filter((each) => !spare.includes(each)).slice(0, KEYS);
}

/** The bar that sweeps from side to side while a session works. */
const Sweep = ({ moves }: { readonly moves: boolean }) => {
  const bar = <rect x={34} y={67} width={28} height={8} rx={4} fill="#8e8e93" />;
  return (
    <g>
      <rect x={34} y={67} width={76} height={8} rx={4} fill="#2c2c2e" />
      {moves ? (
        <Animate translate={[[0, 0], [48, 0]]} period={2_400} easing="in-out">
          {bar}
        </Animate>
      ) : (
        bar
      )}
    </g>
  );
};

export const sessionKey = (index: number) =>
  key({
    read: (view) => {
      const { value, stale } = view.data(agents);
      const session = onKeys(value?.sessions ?? [])[index];
      return session === undefined ? undefined : { session, stale, waited: ago(session.since, view.now), chosen: view.state(chosenAsk).value === session.ask, still: inMeeting(view) };
    },
    show: (it) => {
      if (it === undefined) return null;
      const { session, stale, waited, chosen, still } = it;
      const { color, word, mark } = LOOKS[session.status];
      const working = session.status === "working";
      return (
        <g>
          {chosen && <rect x={4} y={4} width={136} height={136} rx={16} fill="none" stroke={color} strokeWidth={5} />}
          {working ? <Sweep moves={!still && !stale} /> : <g transform="translate(72 74)">{mark(color)}</g>}
          <text x={72} y={32} fontSize={19} fontWeight="bold" textAnchor="middle" fill="#ffffff" opacity={working ? 0.6 : 1}>
            {cutLine(session.name, { width: 122, fontSize: 19 })}
          </text>
          <text x={72} y={126} fontSize={16} fontWeight="bold" textAnchor="middle" fill="#ffffff" opacity={0.6}>
            {stale ? "stale" : working ? waited : `${word} ${waited}`}
          </text>
        </g>
      );
    },
    tap: (it) => (it === undefined ? undefined : it.chosen ? chosenAsk.close() : chosenAsk.choose(it.session.ask)),
  });
