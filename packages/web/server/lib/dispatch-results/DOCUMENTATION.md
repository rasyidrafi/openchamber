# Dispatch Results

## Purpose

Delivers the result of a session an agent dispatched with `returnResult` back
into the session that dispatched it, and wakes that session. The agent's
`session.create`, `session.send` or `session.fork` call returns at once; when
the dispatched session's turn ends, its final answer arrives as a synthetic
message and the agent continues on its own. This is OpenCode 2's background
subagent report (core `session/subagent-completion.ts`) for primary sessions
the user can also follow and talk to.

It replaces the agent tool's blocking `wait`: a blocked tool call held the
agent's whole turn open for up to ten minutes. The CLI keeps `--wait`, since a
terminal has no session to deliver into.

## Files

- `runtime.ts` — `createDispatchResultsRuntime(...)`: pending entries,
  persistence, the delivery loop, event handling; plus the pure
  `readDispatchOutcome`. `message.ts` holds `buildDispatchResultMessage`, the
  one builder of the `<openchamber-session>` block for a local child and for a
  machine's (`machine="<name>"` and `metadata.origin` when a hub delivers it),
  `createMessageId` and `escapeAttribute`; `runtime.ts` re-exports them.
  `remote-owner.ts` is the owner key and the outbox write for a child another
  machine's hub owns (*Children a hub on another machine owns*). The runtime returns
  `pending()` (entries oldest first) and `flush()` (the queued write) for tests
  and diagnostics. Workflow runs
  (`../workflows`) reuse `readDispatchOutcome` to tell when an agent's turn
  ended, and `createMessageId` and `escapeAttribute` for their report.
  Auto-review (`../auto-review`) reads each step's end with
  `readDispatchOutcome(..., { withText: true })`, which takes the text from
  the newest reply of the turn that has any, and mints its ids with
  `createMessageId`.

Remote followers created with ownership are registered as followers before
their first tick. An ownership change schedules a check that survives busy
events, so Take over can send its final cancellation during the user's next
turn. The follower persists the cancellation ID and payload before writing
the outbox. Deletion and a standalone one-turn result also mark the outbox
entry final so the hub can stop collecting.
When no follower exists, the metadata write detects the removed remote owner
and writes the same final cancellation after OpenCode accepts the change.
This lets the hub close its delegation without waking the parent that opted
out of results.
- `report.ts` — the report states an entry or message persisted by the report
  build can still carry. Nothing writes them now.
- `status-delivery.ts` — the one-time upgrade of such an entry: drop its
  waiting/check-in fields so the next delivery is an ordinary answer
  (*Entries persisted by the report build*).
- `result-text.ts`, `own-work.ts`, `store.ts` — message bodies, what a session
  still runs, and the locked file store.
- `runtime.test.js` — delivery, waiting on running sessions, not waiting on
  their children,
  archived and deleted parents, a deleted dispatched session, idempotent
  retries, one result for several sends into one run, unknown versus idle,
  restart, a corrupt file, and the upgrade of entries persisted by the
  report build.

Wiring: created in `server/index.js` after the message queue, handed to the
control service as `dispatchResults`, stopped by
`server-frame/shutdown-runtime.js`. The control service registers an entry after a
dispatch whose prompt landed (`promptDispatched: true`); the calling session
comes from the agent tool (`contextSessionId`).

## Invariants

- Raw JSON from the results file, from OpenCode and from hub events is parsed
  only through the boundary schemas at the top of `runtime.ts` and the status
  fields of an entry in `status-delivery.ts`; the
  rest of the module branches on what those schemas return.
- Public entry, registration, outcome, message and dependency types belong to
  `runtime.ts`. Entry types derive from the persistence schema, including its
  optional and nullable fields. Relative imports retain `.js` specifiers.

### Why requests receive a response schema

Each HTTP read parses its response before returning it to the delivery loop.
Synthetic delivery ignores the response body, so its schema accepts any value
and discards it; HTTP failures still determine retry and acknowledgement.

### Why exception properties use guards

File reads, JSON parsing and injected requests can throw arbitrary values.
The guards preserve property reads on objects and functions, including inherited
properties, and retain the existing nullish fallback when a message is absent.

### Why hub events are checked before processing

The unconverted hub can translate unrelated events. Its callback narrows payloads
through the dispatch event schemas before passing them to the typed handler.
The public `processPayload` entry also retains validation for JavaScript callers.
The activity probe's unconverted signature infers `signal` as required despite
its optional runtime behavior; passing `undefined` preserves the existing timeout.

## Entry and persistence

`{ id, parentSessionId, sessionId, dispatchedAt, afterIdleId?, messageId?, follow?, awaitingTurn?, targetIdleId?, held?, watching?, outgoing?, <report-build fields> }` in
`<data-dir>/dispatch-results.json`, written atomically through a serialized
write chain, owner-readable only. A file lock serializes writers across server
processes. Each write updates only the entries changed by that operation and
compares their previous values with the current file. A conflict restores the
authoritative entries so the next delivery attempt starts from the saved cursor,
hold, watch or outgoing message. `register` resolves once the entry is on
disk, so a restart right after the tool answers still delivers; when the write
fails it rejects and drops the entry, and the tool tells the agent no result is
coming. A failed write leaves the chain running for the next one. A missing file
is nothing pending; a file that is not JSON or has no `entries` array is moved
aside as `dispatch-results.json.corrupt-<timestamp>`; a failed read keeps writes off
until a load succeeds; one malformed entry is dropped alone. At most 200
entries. A registration that finds 200 frees the place of the follower that
has been idle longest (oldest cursor, `afterIdleId`; message ids rise with
time) and owes nothing: its answer went out (`awaitingTurn` is set at registration
and on every new prompt to the pair, and cleared when a turn is delivered),
nothing of it is held, minted or waiting, OpenCode does
not list it as running, and no timer or tick of this server is on it. With no
such follower, or when the running sessions cannot be read, the registration
is refused (*Why only an idle follower that answered gives its place*). Every
field after `dispatchedAt` is optional, so a file an older server wrote still
loads; its followers have no `awaitingTurn`, so the live checks alone decide
for them.

Timers, retry counts and the in-flight guard are memory only: after a restart
`start()` re-arms every watched session from a fresh tick.

### Why only an idle follower that answered gives its place

Every entry in the file stands for a parent that was told its result will
arrive, and a parent that was told so ends its turn and waits. Dropping one to
make room broke that promise in silence: the parent never heard again, and
only a server log said why (#7802). A follower whose answer already went out
and that runs nothing has kept that promise; freeing its place lets the new
dispatch work, at a price the maintainer accepted: a later turn of that
session no longer reaches its parent on its own, and the `pending` note the
agent gets says so. The follower idle longest goes first because a worker the
parent keeps prompting is the one most likely to end another turn soon. A one-answer entry, a
follower that still owes an answer and one that still runs never give their
place. When only those are left the registration is refused, a promise not
yet made: the tool answers `not-scheduled` and tells the agent to read the
answer itself, so no agent waits for a message that cannot come.

## When the turn is over

Event-driven like `../message-queue`: `session.status` idle for a watched
session arms a 500 ms quiet timer, busy clears it, and startup and hub
reconnects reconcile watched sessions once the hub is connected (`isConnected()`
when provided). On hub `connect`, retry backoff timers and failure counts are
cleared so failed sessions re-arm immediately without clobbering intentional
`holdMs` wait timers. `register` arms once too, because a short turn can end
before its entry exists. An idle event that lands while a tick is reading
re-arms that session: the tick may have seen the session busy a moment earlier,
and the event would otherwise be lost. The tick then asks OpenCode, and unknown
is never "over": a failed status read, a message page that does not parse, and
a malformed record all leave the entry waiting.

1. `/api/session/active` lists it → running; its next idle event re-arms.
2. The newest page of its records (`order: desc`, 50), then the session
   record. OpenCode appends an
   `idle` record with `outcome` (`succeeded`, `failed`, `interrupted`) when a
   run ends. The dispatch route reads the newest one before the prompt goes
   out (`afterIdleId`, null when the session has none); a newer idle record
   ends the dispatched turn, and the answer is the newest assistant reply
   between the two. Matching by record order keeps OpenChamber's clock out of
   it, so a remote OpenCode whose clock lags still matches; only an entry
   stored without the baseline compares `time.created` with `dispatchedAt`.
   No newer record yet → not over; three 2 s rechecks cover a record trailing
   its event, then events take over. A `session.send` into a session that is
   already running can end on that running turn when OpenCode steers the
   prompt into it; that turn's answer then includes the prompt's work.
3. The session itself answers 404 → it was deleted; reported as stopped.

A failed read retries with backoff (2 s doubling to 60 s).

### Why the tick waits for a quiet period

Idle events arrive in bursts around a turn boundary. A tick on each event asks
OpenCode several times about the same boundary, and the first tick can still see
the session busy. One 500 ms quiet timer per session collapses the burst into a
single confirmation.

### Why an answer of a session the parent does not run goes out while its children still run

Subagents in OpenCode 2 run in the background, as do workflow agents and
sessions started with `ownWork`: the session answers and goes idle while they
work, and their results arrive later as messages that start a new turn.
Waiting on them, as `hasWorkingChildren` does for goals and notifications,
kept a question to an orchestrating session from coming back for hours while
its workflow ran, though the session had answered in 36 seconds.

## Delivery

Before posting to a local owner, offer the minted report to `../watch`.
Acceptance commits the original report and replaces the POST. The follower
still advances and checks its bound work. An approval that releases a legacy
answer carries `wakesLead` even if there is no notice text. The hub applies
the same policy to remote results in `../nodes/result-delivery.ts`.

`POST /api/session/:parent/synthetic` with
`{ id, text, description, metadata, delivery: 'steer', resume }`:

- `text`: `<openchamber-session sessionID="…" state="…" title="…">answer</openchamber-session>`,
  the answer cut at 50 000 characters with a pointer to `session.messages`.
  A failure or stop says so ("The session failed: …", "stopped before it
  finished") and keeps any last reply; an empty completed answer says it had
  no text, never silence.
- `metadata`: `{ source: 'openchamber-session', sessionID, state, status?, title?, origin?, chosenByAuto?, wakesLead? }`,
  `state` one of `completed`, `error`, `cancelled`: how the turn ended.
  A result stored by the report build can also carry `status`
  (`done`, `waiting`, `needs-decision`, `failed`); nothing writes it now, and
  the UI titles the row by `state`. The UI renders a compact
  "Session finished: <title>" row that opens to the answer. Its separate
  place label uses `origin` for a named machine and `chosenByAuto` to show
  how the placement was picked. `wakesLead: true` marks a result sent to wake
  the parent while it still had work or a blocker. It rides the outbox to
  the hub like `chosenByAuto`.
- `delivery: 'steer'`: a parent that is busy reads it at its next step, the
  way OpenCode delivers a subagent report; an idle one is woken by `resume`.
  A parent waiting on a page or a secret card reads it right after the user's
  answer, and the chat shows the row only then (`../openchamber-control/`,
  *Why a background message waits behind a page*).
- `resume: false` for an archived parent: the answer is
  recorded, nothing runs behind the user's back. A failed archive lookup counts as not archived
  and wakes the parent: the agent asked for this result. The lookup is awaited
  before that decision; `isSessionArchived` returns a Promise, and a Promise
  read as a value is truthy, which would record every answer without waking
  anyone.
- `id`: minted in OpenCode's `msg_` format at the first attempt and persisted
  before it; when that write fails the minted ids are dropped from memory and
  the attempt waits for the next retry, because an unsaved id would be minted
  again after a crash and the same run could arrive twice. OpenCode refuses a
  second admission of the same id (409), so a
  retry after a crash or a lost response cannot deliver twice; 409 counts as
  delivered. 404 means the parent is gone and the entry is dropped. A deleted
  parent's entries also go on its `session.deleted` event.

## Sessions a parent runs keep reporting

A session that is the parent's `operator-child` (created with `ownWork`, or
handed to a lead) reports every turn it ends, not only the one after a
prompt: a turn its own subagents' reports, a wait or a pull request event
started reaches the parent the same way. Every tick reads the session's
record first, running or not; while its link names the entry's parent and it
is not archived, the entry is marked `follow`, so a session taken over or
archived before its first turn ended is already known as followed. Each turn is delivered with its final answer as
it ends (*Held answers*). One
follower per parent and session carries the cursor (`afterIdleId`); other
entries of the pair fold into it. The tick delivers every turn that ended
after the cursor: turns that ended before one read go out together in one
message, each with its own body, so a failed turn still says it failed, and the message's state is `error` when any of them failed. Before posting, the follower persists the minted `messageId` with the
idle record it covers (`targetIdleId`); a retry after a crash resends exactly
those turns under that id, so OpenCode's 409 acknowledges them, and newer
turns follow under a new id in the same tick. When the link goes (the user
took the session over) or the session is archived, the follower is dropped
without sending what came after. An archived session starts no turn, so its
`session.archived` event ticks it at once, and its entry leaves the file
without waiting for a restart. A parent that answers 404 drops it too; a
deleted session still reports that it stopped. A session record that does
not parse is a failed read and retries, never a lost link. A hand-over
registers the session whether or not it is running, without a baseline when
the last idle record could not be read (then the time taken before the hand-over
began is the baseline). A registration for a pair that already has a follower
folds into it, marks it `awaitingTurn` again and takes no new place, so it is
accepted at 200 too. An entry stored before
`targetIdleId` existed settles its delivery and keeps following from the newest
idle record. A session the parent only sent a prompt to, one
the user talks to, keeps the one-answer entry.

## Children a hub on another machine owns

A session a hub started here (`metadata.openchamber = { kind: 'operator-child', remoteOwner: { hub, hubLabel, sessionId } }`, no `parentID`) is followed the same way; its entry carries `remoteOwner: { hub, hubLabel }` and `parentSessionId` is the hub's session id. Its owner is compared by key (`remote:<hub>:<session>`), never as a local session id, so a local session with the same id deleted here drops nothing and a local delivery never reaches it. Only delivery differs: the minted message goes to the outbox (`../node-self/outbox.ts`) under the entry's `messageId`, with `recipient: { kind: 'session', sessionId }`, `wake` (not for a silent entry) and the hub's server id. The crash order is the local one: the follower persists the minted id and the exact outgoing message, then writes the outbox entry (a repeated id changes nothing), and only then advances its cursor and clears `outgoing`, so a server stopped before or after the outbox write sends the result once. A metadata change that removes the owner schedules reconciliation even when the session is idle. Take over writes one last `cancelled` entry marked `final`, then stops; archiving drops the follower without that notice. Registration happens before prompt admission, and a failed admission unregisters the follower. Known residual: when the user takes the child over and starts a turn at once, the busy turn postpones the takeover notice until that turn ends.

### Why writers merge entry changes under a lock

The same data directory can be opened by two servers during development or a
service replacement. Writing one server's full in-memory snapshot can move an
unrelated follower's cursor backward or forget an outgoing message ID that the
parent already accepted. Registration also uses that snapshot, and
a server that finds an existing follower uses its cursor. When concurrent
registrations are promoted, the oldest pending registration wins unless a
registration is already following or has an in-flight message. The lock
covers the local read, compare and atomic write only. Requests to OpenCode
stay outside it: a full file's registration reads what runs before it joins
the write chain, then frees a place under the lock, and only a follower whose
copy in this server matches the file, so a change not yet written cannot
bring it back. A fold marks `awaitingTurn` through the same per-entry write
as every other change, so a write of that entry already queued is not taken
for a change by another server. Once a server has persisted a message ID, retries reuse
that same ID.

## Entries persisted by the report build

The build before this one had a child state a status (`done`, `waiting`,
`needs-decision`, `failed`) and the follower delivered by it, watched waits
and sent check-ins into the child. That tool and delivery path are gone: a
session another agent runs ends its turn with its final answer, and that
answer is what reaches the parent. An entry file written by the old build
still loads: its `waiting`, `checkIn`, `reminded`, `unreported`, `reportAt`,
`silent` and `statusNote` fields stay in the entry schema
(`status-delivery.ts`), and the first delivery pass over such an entry drops
them and persists the entry without them, so a saved check-in is never sent
and the next delivery wakes the parent. A delivered message stored by the old
build can still carry `metadata.status`; the envelope and outbox schemas keep
accepting it, and the UI titles the row by how the turn ended.

## Held answers

This is what keeps the turns of a followed session that ended while work of
its own still runs.

When the turns after the cursor all completed and the session still has work of
its own that will wake it (`own-work.ts`: OpenCode's running background jobs of
the session and its subagents, a wait, a running workflow run, its own running,
held or waiting `ownWork` children, sessions whose answer to it is still owed), the follower sends nothing yet. The decision reads
state only, never the answer's text. The held turns go out, all of them, with
the next turn that ends with nothing running, or earlier:

- a failed or stopped turn goes at once, with what was held before it;
- so does a turn while the session, a subagent or child of it waits on an
  answer, or its workflow run waits for approval;
- work that cannot be read (an OpenCode without the job route, a failed read)
  never holds;
- 30 minutes after the first held turn the held turns go out with a list of
  what still runs, and the session stays watched (`watching`, persisted): when
  that work ends without waking it, one more message says so, and nothing is
  sent in between;
- when the work is gone and no turn followed within 30 seconds, they go out
  saying nothing is left to wake the session.

A held turn's text is persisted in the entry (`held`) in the same write that
moves the cursor past it, so a restart, a long later turn, a deleted child, an
archive or a takeover cannot lose it: each of them sends it first. The exact
message is persisted with its minted id (`outgoing`), so a retry, also after
a takeover or a deletion, repeats it and later turns go under their own id.
The 30 minutes
count while a later turn runs too. Texts sent together share the 50 000
characters, each cut to its share, so no later failure is cut off. A hold is
re-checked every minute and on every idle event.

### Why a session with running work is held and others are not

A lead with a child on a long build was woken by every "waiting for the run",
each time for a full turn that changed nothing. The decision reads what still
runs, never the answer's text, because a short answer can be the one that
matters; the price is that an answer or a question such a child gives while
its own work runs can be up to 30 minutes late. A session the user talks to
has the one-answer entry and is never held.

### Why every turn and not only the answer to a prompt

A dispatched session that starts background subagents answers "started the
reviews", goes idle, and gives its real answer in a later turn their reports
start. With one entry per prompt that answer reached nobody. OpenCode 2.3
reports every turn of its own `parentID` children to the parent for the same
reason.

## One result per run and parent

Every entry ready in a tick reads the same newest run, so entries of one
parent that are still without an id share one minted id and one delivery,
then all go. A parent that sends several prompts into a running session hears
back once, with the run that took them all. Another parent watching the same
session gets its own result. An entry that already holds an id from an earlier
attempt keeps it and delivers alone.

### Why one shared result and not one receipt per send

The prompts steer into one run, which produces one answer; a receipt per send
put the same answer into the parent's context once per prompt (eight times in
#6109).

### Why an entry with an id is never grouped

Its id may already have landed with an earlier run whose response was lost.
Grouping a newer entry under that id would make OpenCode answer 409 for the
newer run, and its result would be dropped as delivered.

### Why a group's text can come from any entry in it

An entry stored without `afterIdleId` compares `time.created` with
`dispatchedAt`, so its turn can miss a reply that began before its send while
another entry of the same run holds it. The delivery uses the outcome in the
group that has text, and the newest outcome otherwise.

## Runtime parity

Web and desktop with a managed OpenCode: active (the agent tool exists only
there). VS Code and external OpenCode: the agent tool is not injected, so no
entry is ever registered. Mobile clients see the delivered message through the
server they are connected to.
