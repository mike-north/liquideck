/**
 * The credentials a run's sessions are signed in with, by the names of the
 * environment variables that carry them. A module of its own so that what
 * starts a session (`claude.ts`) and what keeps the credential from the
 * session's commands (`session-sandbox.ts`) name the same ones.
 */

/** The credentials a session may be signed in with, in the order they are looked for. */
export const CREDENTIAL_VARIABLES = ["CLAUDE_CODE_OAUTH_TOKEN", "ANTHROPIC_API_KEY"] as const;
