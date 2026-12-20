# Voice Call gateway

## Ownership

This module owns Voice Call configuration, caller authorization and gateway routes. It does not change dictation or speech playback.

## Invariants

- Enterprise mode refuses every gateway request at use time. Settings contain an API key and are never returned with it.
- Only a password-authenticated UI session, a direct loopback passwordless browser session, or the local desktop client may change settings. Paired clients cannot change credentials. Tunnel and unknown public scopes are refused.
- Calls and history are scoped to the authenticated caller in `res.locals.voiceOwner`. Passwordless direct browsers receive a scoped cookie; the network address is not an owner identity.
- Changing the endpoint clears the previous key unless the request explicitly supplies a replacement. Concurrent configuration writes are serialized and published by rename.
- A call belongs to its authenticated client, with an opaque local ID distinct from the upstream ID. Live claims its sideband before answering; standard realtime uses the browser data channel. Hangup and setup failures close the sideband and request upstream hangup. Calls expire after one hour.
- Sideband events retain their order in a bounded queue. A reader whose cursor fell behind the retained events receives an error rather than a partial history. Long polls and event sizes are bounded, and a closed sideband ends its call.
- Voice history checks the session against the host OpenCode before reading or writing. Space and remote-machine sessions are refused until a request-scoped reader can route to their own runtimes. A failed read cannot be treated as a missing session.
- Register the archive guard and remote dispatch before the voice routes so the host never claims a remote request. The local event subscription purges voice history on confirmed session deletion.

## Decisions

### Why calls use a server gateway and not browser credentials

The browser never receives the upstream API key. Live requires a server-owned sideband connection while standard realtime uses a browser data channel.

### Why remote history is refused

An OpenCode session belongs to its own runtime. A host lookup cannot establish whether a session in a space or on a remote machine exists, so a host 404 must not delete its history.
