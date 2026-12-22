/**
 * The LiquiDeck secret store: where a secret a source declares lives.
 *
 * A source names the secrets its fetch needs (`secrets: ["mactsApiKey"]`)
 * and the surface that mounts it hands it their values from a
 * `SecretStore`. This package is the user's own store, `userSecrets`: one
 * file per exact secret name under `~/.config/liquideck/secrets/`, outside every
 * project, which the plugin and the dev run read. The `liquideck-secrets`
 * command stores a secret in it from a pipe, so the value never appears on
 * a command line, in a shell history or in a transcript:
 * `pbpaste | pnpm exec liquideck-secrets set mactsApiKey`.
 *
 * It is runtime for the plugin and the dev server, and Node only: the
 * simulator's page reaches the store through the dev server. A test never
 * reads it unless it hands it in as `secretStore`.
 *
 * @packageDocumentation
 */

export { userSecrets } from "./user-secrets.js";
