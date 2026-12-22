---
"@liquideck/simulator": patch
---

Protect the simulator's secret store from other local accounts and previously
used browser origins. Previews with stored secrets open in an isolated Google
Chrome window and keep access across reloads when session storage is available.
The printed address works as a manual preview, and `--no-secrets` uses the
default browser with an empty store.
