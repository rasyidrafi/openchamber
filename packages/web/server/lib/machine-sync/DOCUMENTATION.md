# Manual machine sync

`nodes/wiring.ts` mounts the coordinator on the Hub and the storage adapters on each machine. The Hub can be the source, a destination or neither. Only an explicit apply writes values. There is no background job, persistent link between profiles or collection replacement.

## Hub HTTP contract

POST JSON to `/api/openchamber/nodes/sync/{compare,preview,apply}` through the authenticated web server. The Hub is `local`. Use the 12-character lowercase hexadecimal registry ID for each peer. The source and up to 16 destinations must be distinct. A project directory is never part of a scope.

`compare` takes `{scope, source, destinations, gitMappings?}`. For example:

```json
{
  "scope": { "collection": "gitIdentities" },
  "source": "local",
  "destinations": ["abc123abc123"],
  "gitMappings": [{ "machine": "abc123abc123", "sourceId": "work", "destinationId": "office" }]
}
```

The response includes `scope`, `source`, `machines` (source first, then destinations, each with `machine` and `status`) and `rows` across all readable collections. Each row has `id` and `cells`. A cell has `machine`, `status` (`present`, `missing`, `blocked` or `unavailable`) and, when present, `item: {id, fields, blocked?}` and a row-local `group`. Equal groups represent equal portable values. Use `machines[].status` for the reason an entire machine could not be read. Only a successful read establishes absence.

`preview` takes the same input and optionally `selection: [{id, fields?}]`. Omit selection for all source items. Use source IDs and top-level field names. Field subsets update existing items, except visibility, where a visible model has no stored row. The response replaces `rows` with `changes`, `token` and `expiresAt` (epoch milliseconds). Each change has `machine`, destination `id`, optional `sourceId`, `before`, `after` and `action`. Count only `create` and `update` toward confirmation. `keep` and `unchanged` do nothing. Failure codes are `invalid`, `conflict`, `needsSetup`, `forbidden`, `unsupported` and `unavailable`. No actionable changes means a null token and expiry.

`apply` accepts `{token, confirmedSystem?, retryFailed?}` only. Each `results` entry has `machine`, `id`, `sourceId` and `status` (`applied` or a failure code). If `retryable` is true, send the same token and `retryFailed: true` to retry only `unavailable` operations. Results include previous successes. A conflict requires a new preview. Expired, busy, evicted or consumed plans return HTTP 409. Plans live in Hub memory for five minutes, with at most 32 plans and 4 MiB per plan. Restarting the Hub discards them.

## Collection rules

- `gitIdentities`: map each source profile explicitly per destination. A null destination ID requests a new local ID. No mapping means no write, even for identical IDs or email addresses. Copy only `name`, `userName`, `userEmail`, `color` and `icon`. A source with local bindings needs setup before creation but can update an explicitly mapped profile. The storage transaction preserves the destination account, transport, SSH and signing fields.
- `gitDefault`: the `default` row holds `profileId`. Map saved profile IDs with `gitMappings` after creating any needed profiles. `global` selects the destination system author and null clears the default. `gitSystem` uses the `system` row and requires `confirmedSystem: true` on every apply attempt. Only global author name and email are writable. The adapter refuses ambiguous values and tries to restore earlier writes if a later step fails.
- `providers`: global user configuration only. Names are writable. Missing providers and package or endpoint changes require local setup. Legacy definitions, overlapping `OPENCODE_CONFIG` entries and unsupported connection shapes are blocked. Do not use catalog entries, project overrides or account counts to infer matches.
- `models`: include `scope.providerId`. Model IDs are local to the provider. Merge custom names, supported capabilities, limits and prices. Preserve private options, variants and unselected values. A missing provider or change of model type needs setup.
- `visibility`: include `scope.providerId`. The union covers stored hidden model references. Absence on a readable machine means visible. Copying the whole scope can unhide a destination model without deleting its definition.
- `logos`: preset `icon` and atomic raster `image` are independent fields. Browser responses expose only `{present:true}` and comparison groups. Collection snapshots use MIME and a content digest. Apply fetches one changed image at a time, checks it against the reviewed source and revalidates it on the destination. Images are limited to 1 MiB decoded. PNG validation includes bounded scanline decompression. JPEG and WebP checks cover the container, not a full decode. SVG stays local.

## Trust and consistency

Only a paired Hub can POST to `/api/openchamber/node/sync/read` (scope or `{logoId}`) and `/write` (one conditional write). The generic machine proxy refuses these paths. A paired Hub cannot call another Hub's coordinator. Both ends check remote-machine policy. Enterprise mode also rejects provider and model writes. Never include secrets, private headers, TLS data, account identifiers or paths in a portable projection. Validate each peer response against the collection schema before using it.

Apply rereads the source and destination for each destination batch, including referenced profiles and provider owners. Each storage adapter checks the reviewed destination value again at write time. This is not a distributed transaction. A source edit during a batch may require another comparison. Preserve successful writes when another item fails. The HTTP tests use loopback servers and fixture authentication. Git system tests inject a command runner instead of changing the developer's global author.
