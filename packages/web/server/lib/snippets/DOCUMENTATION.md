# Snippets

## Ownership

This module owns snippet files: discovery, CRUD and hashtag expansion. The `/api/config/snippets` routes are registered by `../opencode/config-entity-routes.js`, which also states their request contract.

## Invariants

- Canonical names take precedence over aliases. Project files override global files, and `snippet` overrides `snippets` within a scope.
- YAML aliases retain string coercion for scalar and array values. Descriptions are exposed only when they are primitive strings.
- Rename and scope changes preserve collision checks and cross-device move handling.

## Decisions

### Conditional canonical body edits

`GET` and `PUT /api/config/snippets/:name/body` require `scope=global` or
`scope=project` with an explicit registered checkout directory. A supplied
`projectId` must agree with that registration.
The lookup uses the canonical filename in exactly that scope. PUT requires
the `expectedRevision` from GET and the new `content`. Replacing the body
keeps the original frontmatter bytes, including keys the editor does not use.
The revision binds the checkout-specific file path and full file bytes; a
changed or removed file answers 409 without publishing a write.

`GET` and `PUT /api/config/snippets/:name/fields` use the same lookup, checkout
checks, and revision guard. GET also exposes description, aliases, and whether
the frontmatter can be edited. PUT takes a nonempty patch: omitted fields stay
unchanged, empty strings clear text fields, and alias `add` / `remove` lists
match case-insensitively. Metadata edits require mapping frontmatter (or none)
and preserve unrelated YAML keys. Neither endpoint creates a missing snippet.
Explicit field values still require the expected revision when they already
match the current fields. A matching patch leaves the file bytes unchanged.

### Sync imports preserve markdown bytes

`createGlobalSnippetFiles` lists actual snippet files and exposes a conditional
`importFile`. The synchronous read, compare and atomic write share the same
execution boundary as UI snippet saves. Imported markdown retains its
frontmatter and formatting. The normal writer uses the same atomic replacement.

### Why YAML roots are boxed before property access

YAML roots can be scalars, arrays or mappings. Boxing preserves JavaScript property-read behavior for every root, including inherited fields, while each accessed value remains unchecked until normalized or validated.
