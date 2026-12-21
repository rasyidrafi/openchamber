# Installed Skills

## Ownership

This page owns the installed-skill list, detail editor and supporting file views. The catalog owns installation from repositories.

## Invariants

- The single-environment editor owns creation, rename, duplicate and delete. The All environments view only edits fields on installations and supporting files that already exist in every destination.
- Environment defaults can be written in All projects. A specific project edits its registered checkouts only; an inherited environment skill is read-only there.
- A failed read does not count as an empty field. Edits compare against each destination's own installation and field baseline. A partial save leaves successful destinations alone on retry.

## Decisions

### Why invocation and permission stay separate

Automatic versus manual invocation changes the skill document. Off changes the selected scope's permission; enabling can remove an exact deny from that same scope, but never an inherited or wildcard deny. Text changes leave both settings alone.

The scoped permission route can check whether the server owns a deny in the selected scope without writing it. The editor uses that check to lock inherited denies. There is no fallback to the single-environment permission route, which can remove denies from more than one scope.
