/** An ESM dependency that feature-detects `__dirname`, which Node never defines for ESM. */
export const value = typeof __dirname;
