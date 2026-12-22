/**
 * The page keys, bottom right on each page. Each flips to the other page
 * and says whether something there wants Mike.
 */
import { Breathe, Words, key, showPage } from "@liquideck/core";
import { PALETTE } from "./look.js";
import { NEEDS_ME, claude } from "../sources/claude.js";
import { govee } from "../sources/govee.js";
import { roles } from "../roles.js";

export const toHome = key({
  read: (view) => view.data(govee).value?.lights.filter((light) => light.online && light.on).length ?? 0,
  role: roles.page,
  show: (lightsOn) => <Words text="Home ›" label={lightsOn > 0 ? `${String(lightsOn)} on` : undefined} />,
  tap: showPage("home"),
});

export const toWork = key({
  read: (view) => view.data(claude).value?.sessions.filter((session) => NEEDS_ME.includes(session.state)).length ?? 0,
  role: roles.page,
  show: (waiting) =>
    waiting > 0 ? (
      <Breathe period={2000}>
        <Words text="‹ Work" label={`● ${String(waiting)}`} color={PALETTE.white} />
      </Breathe>
    ) : (
      <Words text="‹ Work" />
    ),
  tap: showPage("work"),
});

export const toTasks = key({
  role: roles.page,
  show: () => <Words text="Tasks" />,
  tap: showPage("tasks"),
});
