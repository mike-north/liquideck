/**
 * The Mac's load, for the gauge dial: CPU, memory, disk and battery, as
 * percentages, every 2 s.
 */
import { defineSource } from "@liquideck/core";
import { systemStats } from "./clients.js";

export const system = defineSource({
  name: "system",
  cadenceMs: 2_000,
  shape: { cpu: "integer", memory: "integer", disk: "integer", battery: "integer" },
  fetch: () => systemStats.read(),
});
