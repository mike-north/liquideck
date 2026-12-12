/**
 * The simulator's page, as the dev server serves it.
 *
 * The page is a string rather than a file so the package owns it completely:
 * no copy step at build time, and nothing for a user project to carry. The
 * dev server passes it through Vite's HTML pipeline, which wires up the
 * module script and hot reloading, before sending it to the browser.
 */

/** The HTML for `/`. `main.js` is the compiled `main.ts` bootstrap beside this module. */
export const PAGE_HTML = `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>LiquiDeck simulator</title>
    <style>
      body {
        margin: 0;
        min-height: 100vh;
        display: flex;
        align-items: safe center;
        justify-content: safe center;
        background: #0b0b0c;
      }
      #preview-status {
        position: fixed;
        inset: auto 1rem 1rem;
        z-index: 1;
        padding: 0.75rem;
        background: #242126;
        color: #f2f2f7;
        font: 0.875rem system-ui, sans-serif;
      }
    </style>
  </head>
  <body>
    <main id="deck"></main>
    <aside id="preview-status" role="status" hidden></aside>
    <script>
      (() => {
        // Observe failures before the parser-inserted module runs. Its static
        // dependency still evaluates at the normal deferred-script boundary.
        const startup = new AbortController();
        window.addEventListener("liquideck:preview-mounted", () => startup.abort(), { signal: startup.signal });
        window.addEventListener("error", (event) => {
          // Link and evaluation errors reach Window. A failed module graph
          // fetch instead targets the entry script and needs capture.
          if (event.target !== window && event.target !== document.getElementById("preview-entry")) return;
          startup.abort();
          const refusal = document.createElement("pre");
          refusal.style.color = "#f2f2f7";
          refusal.style.whiteSpace = "pre-wrap";
          refusal.textContent = "The deck could not start.";
          if (event instanceof ErrorEvent && event.error != null) {
            try {
              const message = event.error instanceof Error ? event.error.message : String(event.error);
              if (typeof message === "string" && message.trim() !== "" && message !== "[object Object]") {
                refusal.textContent = message;
              }
            } catch {
              // Some thrown values cannot be converted to readable text.
            }
          }
          document.getElementById("deck").replaceChildren(refusal);
        }, { capture: true, signal: startup.signal });
      })();
    </script>
    <script id="preview-entry" type="module" src="/main.js"></script>
  </body>
</html>
`;
