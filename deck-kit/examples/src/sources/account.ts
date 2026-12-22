/** An authenticated account read: credentials and the HTTP client exist only during a live fetch. */
import { defineSource } from "@liquideck/core";

/** The signed-in account; test decks serve this data without building the client.
 * @public
 */
export const account = defineSource({
  name: "account",
  secrets: ["accountToken"],
  shape: { login: "string" },
  fetch: async ({ secrets }) => {
    // This client captures only the credentials supplied for this refresh.
    const client = (path: string) => fetch(`https://api.github.com${path}`, {
      headers: { Authorization: `Bearer ${secrets.accountToken}` },
    });
    const response = await client("/user");
    if (!response.ok) throw new Error(`Account request failed: ${response.status}`);
    const data: unknown = await response.json();
    if (typeof data !== "object" || data === null || !("login" in data) || typeof data.login !== "string") {
      throw new Error("Account response has no login");
    }
    return { login: data.login };
  },
});
