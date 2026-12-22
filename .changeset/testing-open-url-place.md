---
"@liquideck/testing": patch
---

Restrict `@liquideck/core`'s `openUrl` to `src/sources/` in the places check,
including named imports, aliases, named re-exports and namespace members.
Keys import a named helper from the app's source to fire its URL action.
Arbitrary URL strings and their construction are not judged.

Namespace member checks distinguish the imported namespace from same-named
parameters and local bindings, avoiding false violations for their properties.

Default parameter initializers keep their separate JavaScript environment:
function-body declarations cannot hide a namespace member read there,
including existing restricted members such as `defineSource`.
