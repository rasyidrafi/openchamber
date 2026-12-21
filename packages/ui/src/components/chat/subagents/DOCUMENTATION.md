# Subagents panel

## Ownership

The context panel's Subagents surface: every subagent of the session on
screen, with what it does now. Each subagent's row is the work-status
section's own (`SubagentStatusRow`): one component, the same data from
`useSubagentRows`, so the panel and the section never disagree. In the panel
the row shows the current tool call and expands to show the latest report
and task. In Work status it opens the child's session directly.
Every active descendant that lights the sidebar robot appears here, including
archived reviewers, workflow agents and agents working for another agent.

The children come from the live directory stores plus the global session
list. A session an agent started with `ownWork` often lives in another folder
(a worktree) that has no live store until the user opens it, and it gets its
agent and model by events after `session.created`; the list record carries
both, so such a child shows at once with its model
(`useSessionsWithListedChildren`; the parent's cost rollup reads the same
membership through `readSessionCostTree`, so the rows and the total add up). It takes them from the store's child index
(`structure.activeChildrenByParentId`), never by scanning the list: the store
calls `set` on every streamed step of any session (`noteDeferredSessionUpdate`),
and every subscriber's selector runs each time. Its permission and question state comes
from the cross-folder request index as well, and opening it gives the chat
tab the child's own folder.

## Invariants

- The surface is `has-content` with a live presence check (`useSubagentsSurfaceShown`
  and `isSubagentsSurfaceShown` in `panel.ts`): its rail icon shows whenever the
  current session is a lead, has non-workflow subagents or a Subagents tab is already open,
  unless the user hid it in Rail panels, and never on VS Code. Both the rail and
  the digit shortcuts read the same presence check from the global child index
  and live directory stores. `useActiveSubagents` follows the same live status
  and parent links as the robot. Until a record loads, the row shows its ID.
  When activity stops, `isSubagentPanelMember` keeps ordinary direct children
  and pool workers in the list. Other workflow agents stay in Workflows.
- Rows with questions or permission requests start open. Each toggle flips
  that default for one child. Expanded rows stay mounted while scrolling so
  an answer in progress survives leaving the visible range.
- The report comes from the latest result in the parent. When the row opens,
  it reads the parent's first subagent prompt for this child, falling back to
  the child's first user message. The full-width card shows the task until
  a nonempty report arrives, then puts the task behind a disclosure below
  the report. Task stays hidden if neither prompt is loaded.
- Open session uses `useOpenChildSession`: a chat tab beside the current one
  on web and desktop, the child's own chat on mobile and VS Code.
- The panel's body is mounted only while its zone shows it: from the moment
  it opens until its closing animation ends (`useOpenUntilSettled` in
  `ContextPanel`). A closed zone keeps drawing its last tab under `inert`,
  which for this surface would keep every row's store selectors running for
  nothing on screen.
- On web and desktop a lead shares this context surface between Overview and
  Subagents. On mobile and VS Code the lead's Overview dialog hosts the same
  two tabs. Ordinary sessions keep the work-status rows.

## Decisions

### Why a context panel surface and not a dialog

A dialog covers the chat it reports on and closes when the user reads
something else. A panel stays beside the chat while the subagents work, and
the work-status card yields to it as it does to every other surface.
