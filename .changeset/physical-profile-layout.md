---
"@liquideck/stream-deck-app": minor
"@liquideck/plugin": minor
"@liquideck/simulator": patch
---

Keep installed profiles reusable across same-count page renames and reorders and first/last dial or strip-layer changes. Profiles now place every physical dial and store physical page indices; the running deck maps those indices to current logical pages and clears unused slices. Page count, device, profile name and incompatible protocol still require reinstall. Name-based installed shells require reinstall under the new protocol identity.

Replace `ProfilePage.name` with `index`, `SlotAppearance.page` with `pageIndex`, and expose physical indices through the emulated app's `pages` and `shownPage()`. The simulator maps indices to the current deck's labels.

Validate changing cached appearances through mount, replay and acknowledgement publication. Pre-commit refusal restores the old deck; successful acknowledgement commits the replacement and immediately starts bounded, owned retirement. Later slot faults cannot roll back an accepted generation.

Keep animated reloads progressing by acknowledging a finite initial SDK replay while later frames continue normally. Preserve pending physical page requests across replay and metadata retries.

Pace blank physical slices and key frames through the same image budget, revoke prior bindings on invalid reappearance, and keep released SDK replay waits cancellable on worker failure or shell shutdown. Refusal restores the predecessor before answering; late SDK settlements cannot change a later generation. A fresh pointer-change outcome also answers its matching push notification.

Apply one image budget at actual SDK transmission across initial replay, buffered release and direct worker output. Coalesce unsent pictures while retaining their acknowledgement waiters, and discard output whose generation or exact slot appearance has been superseded before transmission. SDK settlement remains independently owned so delayed acknowledgements cannot strand later output or shutdown.

Complete predecessor pointer rollback and fresh candidate refusal even when restoration redraw rejects or reaches its bounded replay timeout. Preserve both failure diagnostics and reclaim the worker with the unconfirmed replay; pointer restoration does not claim that old pixels returned.

Replay every predecessor detached for replacement, including when the rejected candidate exposed no SDK picture, so source or action progress cached while detached reaches the restored surface. A replay that schedules no draw awaits only currently pending SDK commands, without waiting for future source polling; a replay that schedules drawing still awaits its actual completed draw and finite SDK acknowledgements.

Stamp pictures with their exact slot appearance on receipt, retaining that authority through staging and actual dispatch instead of rebinding old pictures to reused slot ids. Admit a captured finite replay batch to the shared paced queue before joining its lifecycle-owned SDK results, so acknowledgement latency does not serialize admission; later frames cannot extend the batch or bypass validation, cancellation or the actual image budget.

Retain retirement ownership before clearing failed or missing-project worker references. A timed-out native-termination join remains owned for later shutdown joins of the same result; shutdown reports incomplete cleanup instead of silently succeeding while that result remains unsettled. Keep immediate cleanup and existing acknowledgement/join deadlines without another native termination invocation.
