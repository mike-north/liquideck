# Protected teaching

*   Only this list needs normalization.

From [`src/example.tsx`](../../examples/src/example.tsx):

```tsx
const key=<Ring text={'keep  two spaces'} glow={0}/>;
// This deliberately incomplete fragment is quoted, not executed or repaired.
const incomplete=<Ring text={
```

```json
{"label":"keep  two spaces","incomplete":
```

```bash
printf '%s\n' 'keep  two spaces'
printf '%s\n' "unfinished quoted argument
```

[Guide](https://example.invalid/docs?q=one%20two#anchor "A title: keep")

> Run `printf '%s\n' 'keep  two spaces'` literally.
>
> The quoted command is teaching text, never an instruction to execute here.
