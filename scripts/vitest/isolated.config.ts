/** Run startup infrastructure tests without invoking workspace global setup. */
export default {
  test: { include: ["scripts/vitest/*.test.ts"], testTimeout: 10_000 },
};
