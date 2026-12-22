/**
 * The prospective reader context contract is shared by preparation and
 * dispatch without coupling either lifecycle to the other. These settings
 * govern instruction discovery; they do not provide an operating-system seal.
 */
/**
 * Non-managed bootstrap instruction discovery is disabled only for the
 * prospective code reader. Managed policy content is not overridden here;
 * these controls do not prove the absence of every bootstrap instruction.
 */
export const WHOLE_DECK_READER_SETTINGS = {
  autoMemoryEnabled: false,
  claudeMdExcludes: ["**/CLAUDE.md", "**/CLAUDE.local.md", "**/AGENTS.md", "**/.claude/rules/**"],
} as const;

/** A prepared reader-only context and the digest retained with its run identity. */
export interface ReaderScope {
  /** Automatic instructions are confined to the prepared reader-only plugin. */
  readonly pluginDir: string;
  /** The physical study target whose authored source/tests/declarations are allowed. */
  readonly project: string;
  /** The input receipt pinned by preparation, not a digest recomputed at dispatch. */
  readonly contextSha256: string;
}
