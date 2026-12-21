# Git and Providers: machine sync mockup

Use this brief to render a design preview in a separate session. The backend session owns server changes. Leave product UI files untouched. Use the React mockup skill with synthetic data. The examples below describe behavior, not a finalized wire format.

## Entry points

Start from `packages/ui/src/components/sections/`. Use `shared/SettingsScopeBar.tsx`, `shared/FieldLayers.tsx` and `machines/MachineFields.tsx` for the existing **Applying settings for**, **Mixed**, layers icon, grouped values and **Use Hub value** confirmation. Match the current theme, spacing and icons. Keep common values quiet. Use labels and icons as well as color.

- Git: `git-identities/GitPage.tsx` and `GitIdentityEditorDialog.tsx`. Keep the system identity separate from saved profiles. General Git UI preferences already apply globally.
- Providers: `providers/ProviderGrid.tsx` and `ProvidersPage.tsx`. On the grid, the machine selector scrolls away with the list. No sticky picker in details. The default view is global per machine. Keep **View project configuration** and **Back to global** for a single machine. Do not mix project overrides into machine-wide sync. In detail, show the relevant item's scope and actions without another machine picker.
- Reference `shared/LibraryBulkText.tsx` for handling unavailable machines and partial writes. This is a manual copy, never background synchronization.

## What to show

1. Machine menu: **Soy Workbox (Hub)**, **Bull**, **All machines**. Hub is the default source. A single machine keeps its own editor, with **Copy to…** on a row and **Copy from Hub** on a destination. All machines shows a union, including destination-only items. Group equal field values by machine. Only show a difference count for confirmed differences. Offline or unread means **Unavailable**, never **Missing**.
2. On a matching row leave the name and normal metadata alone. On a differing row show the existing layers icon and **Mixed**. Opening it compares individual fields and names their machines. Offer **Use Hub value** for a single field, **Use Hub version** for the item's portable fields, **Copy from Hub** for an absent item and **Copy to…** for another source. A list heading has a layers indicator with the difference count and **Sync from Hub**. Do not put a separate row of sync buttons on every item.
3. **Review changes** shows source, selected destinations, rows to create or update, unchanged and destination-only rows to keep, conflicts and unavailable machines. Show before/after values for safe fields only. Let users narrow the selection. Confirmation says **Apply 2 changes** for two pending writes. No automatic deletion or replacement of whole collections. No writes on opening, changing the picker or dismissing a preview.
4. On completion show results per machine and item. Keep successes. Retry only failed work. A changed source or destination needs a fresh review. Offline, unsupported and policy-blocked are different states. No silent fallback to Hub. A missing local binding needs setup on that machine.

## Sample screens

Git identities on All machines: Personal matches. Work is linked but has author email `work@example.org` on Hub and `old@example.org` on Bull. Open Source exists only on Hub. Server Bot exists only on Bull. Preview Hub to Bull: update Work, create Open Source, keep Personal and Server Bot. Show an alternate case with two unlinked Work profiles: prompt to match explicitly, never assume names or emails establish identity. Show default selection separately after mapping. System author changes need separate confirmation. Preserve local account, SSH, signing and transport choices. Never offer copying a key or silently disabling signing.

Providers grid: Halotec has 5 models on Hub and 3 on Bull, Kenari is absent on Bull, LongCat matches, NaraRouter has 5 accounts on Hub and 2 on Bull. Account counts are informational. Do not treat different logins as portable changes. Compare by provider ID and model ID, not counts. In Halotec detail show a protocol difference, one matching model, GPT Ultra visible on Hub and hidden on Bull, and two missing custom models. Separate model visibility from model definitions. Catalog models come from the machine's installation. Show unavailable catalog entries as such. Preserve destination-only models. Logo and safe configuration are separate from credentials. If a provider needs credentials first, show **Connect on Bull**. Never show tokens, API keys, private headers, certificates or account identifiers in previews.

Render the list, open comparison, review, and partial failure with Retry. Include one narrow layout. Use a third fixture machine named Studio for the partial failure example. Keep the single-machine view usable when another machine is offline. Report mockup decisions separately from implemented backend capabilities.

## Backend contract for the mockup

See [manual machine sync](packages/web/server/lib/machine-sync/DOCUMENTATION.md) for the routes and response fields. Each review covers one collection. The Hub is `local`. Git links are explicit per request. After creating a profile, use its returned destination ID when reviewing the default. Different provider connections and missing providers need local setup, not an Apply button. Catalog and account details come from existing views, not sync responses. Logo comparisons use equality groups, not image bytes. A visibility review can show a hidden model becoming visible. Retry is available only for transient failures in an applied plan. For a conflict, expired review or previously offline machine, request a fresh preview.
