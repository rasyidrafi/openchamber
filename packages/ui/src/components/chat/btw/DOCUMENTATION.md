# BTW panel

## Ownership

This module owns the `/btw` peek panel, its composer dock priority, and its parent-scoped live identity. Session creation, promotion, deletion, and inherited-history filtering belong to `@/lib/btw`; transient panel state belongs to `useBtwStore`. The transcript body is the shared `MessageList`; this module owns only the fork tail, the footer cards and the body height.

## Invariants

- The main composer is also the BTW input. The panel docks above it on desktop and mobile and leaves it uncovered.
- The draft and startup share one header row. The loading indicator stays there until the fork has a message, so creating the fork alone never opens an empty transcript.
- Panel identity comes from the parent's authoritative metadata and requires the linked fork to exist in the live stores. Deletion from another client or the sidebar removes the panel without separate deletion tracking. The fork's directory can be server-canonicalized.
- Live data uses the fork's identity, and the transcript shows only messages after its inherited-history boundary. That tail is rendered through the shared `MessageList`, so the turn projection, activity fold, row window and live tail are the main chat's, not a panel copy.
- Collapse returns the composer to the parent while the fork continues running. Promotion makes the fork a normal session and navigates to it. Destruction leaves the parent conversation untouched.
- A collapsed panel yields the dock to a parent permission or question so the parent cannot wait on an invisible request.
- Composer and popup Escape handlers have priority. The panel owner decides whether exiting cancels or collapses.
- The working indicator keeps its row reserved to prevent a line-height layout shift. Its clock pauses while the row is invisible because the mounted clock otherwise continues stepping.
- The session error notice remains available when a turn fails before producing an assistant reply, so a lone question still has a visible failure explanation.
- "Add to chat" appends the fork's deep link to the parent's composer draft and collapses the panel, so the parent's next message carries the fork as a session reference. The link lands once: a draft that already holds it is left alone.

## Decisions

### Why "Add to chat" hands over a session link and not a copy of the fork

The parent's next message carries `openchamber://session/<fork id>`, the same reference a pasted session link or a session `@`-mention produces, and the agent reads the fork with the `openchamber` tool (`session.messages`). The reference stays live, so an answer the fork gives after the click is included when the agent reads it, and the message stays short. Copying the fork's messages into the composer would freeze a snapshot, grow the message with the parent's own history the fork inherited, and need its own trimming rules.

The handler appends through `restoreDraft`, which merges into the target draft whether or not that draft is on screen and writes it through `writeChatDraft`. The btw composer is the one on screen while the panel is expanded, so the parent's draft is not visible then; collapsing the panel brings the composer back to the parent and the link renders as a chip.

### Why the fork's session reference says its inherited history is the parent's

A fork copies the parent's messages, so reading it with `session.messages` returns the parent's history twice over. `sessionReference` marks a fork (`isBtwSession`) and its context text says the inherited history is the thread's own and only messages after the fork are new, and it asks for the tail (`last: 20`). A plain session reference keeps the generic wording.

### Why primitive subscriptions and memoization and not whole-session updates

Live session readers return primitives, and the panel-state object keeps its identity until a field changes. Status and timestamp updates arrive throughout a turn without changing the BTW link; the memoized panel also avoids rerendering for composer keystrokes because it does not depend on draft text.

### Why the last conversation message and not the last record

Plumbing roles can trail an assistant message. Working-state completion follows the last conversation message so those records cannot hide an incomplete assistant turn.

### Why the shared MessageList and not a per-panel transcript

Rendering each tail message through `ChatMessage` skipped the main chat's turn projection: no phase group lines, no fold header, no row window, and the Activity setting never applied here. A per-panel copy would drift from every later change to the turn projection and activity view.

The shared `MessageList` already owns the turn projection, the row window, the fold and the live tail. The panel supplies the tail records, the footer cards and the body height.

### Who follows the answer

The panel owns following (`hooks/useBtwTranscriptFollow.ts`); the transcript engine only reports content growth and keeps a released reader's position. Following hooks the engine's total-size listeners, not row changes alone: streamed text grows the live tail without adding a row, and footer cards grow below the rows. Growth never releases following. Only the reader does: scrolling up, or opening a folded row while the panel overflows. Returning to the end resumes it.

### Why one scroller with the overlay scrollbar

The transcript's own scroller is the only scroller in the panel; a wrapper scroller would fight the engine's window and anchoring. The panel keeps the overlay scrollbar and edge fades the panel had before it moved to `MessageList`, attached to that scroller, so crossing the overflow threshold does not shift the text. The body is a flex column whose scroller shrinks, so the frame's measured maximum reaches the scroller and the last row and footer cards stay reachable inside the frame. The body carries `data-selection-menu-boundary` so the text selection menu still clamps and hides within the panel.

### Why measured mobile room and not a viewport-height cap

The on-screen keyboard raises the composer anchor, so a viewport-height cap can push the panel under the app header. The frame's max height is the measured room above the anchor, bounded by the lowest strip above the transcript when one is on screen (the lead digest row, the phone's pinned row) and by the app header otherwise; it only tightens the scroll body's `min(55vh, 520px)` cap. The scroll body has no minimum height: when room runs short it shrinks first, and when even the header has no room the frame clips from the bottom, so the close button's top stays below the digest instead of sliding under it (the digest stacks above the composer slot). Resize observers on the transcript and the composer slot keep that bound current: the panel is memoized, so a strip that appears after mount or a draft that grows the floating composer does not re-render it. A strip takes its height from the transcript, so the transcript's observer sees it come and go.

The frame's bottom stays anchored as the cap changes. The height clamp subtracts the distance to the body bottom measured while the body still had height. The spacer below the body keeps its height while the transcript shrinks. At zero height the body's own bottom moves with the cap; reading that edge directly can recalculate the cap indefinitely and crash the chat.

### Why separate keyed panels and not one changing frame

The draft and creation share a frame so the label changes in place. The live sheet and its collapsed and expanded panels have separate keys for cross-fades. Exit propagation lets the whole sheet's exit reach whichever panel is visible.
