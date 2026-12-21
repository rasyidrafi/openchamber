# Machines: approved Hub design

Status: implemented for the web UI and server CLI.

## Which machine is the Hub?

The OpenChamber server serving the current Web UI is its only Hub. Opening
`soy-wb` from a phone makes `soy-wb` the Hub. Selecting a project, session or
settings target on `Bull` keeps `soy-wb` as the Hub. Opening Bull's own Web UI
makes `Bull` the Hub in that window.

Derive this read-only role from the connection. There is no persistent `isHub`
flag or "Set as Hub" action.

## Settings > Machines

- Replace "Other machines" with "Machines". Keep the existing card grid and
  "Add machine" action. Show the Hub first, even when it is the only machine.
- Use the computer icon for the Hub and the server icon for remote machines.
  Keep the status dot, version, agent capacity and project chips.
- The Hub's `…` menu offers only "Rename machine". The Hub cannot be removed.
- Keep the existing settings and device access sections below the grid. Use
  headings such as "soy-wb (Hub)" and "Who can use soy-wb (Hub)".

## Naming and pickers

Default to the server hostname. Rename changes the OpenChamber display name
only. The dialog edits the name without the suffix and explains that the OS
hostname stays unchanged. Saving `Workstation` changes `soy-wb (Hub)` to
`Workstation (Hub)` everywhere the UI names that Hub.

Render ` (Hub)` as plain text after the name. Keep it out of stored names and
remote machine labels. Replace "This computer" wherever it identifies the Hub.
Check the referent in help and error messages: some describe the client device
or the machine running a task.

Use the same label in each settings page's machine picker, both on the trigger
and in the list. Where bulk editing is available, the example order is
"All machines", "Workstation (Hub)", "Bull". Selecting a target changes where
edits apply. The Hub role alone grants no settings sync behavior.

## Copy one field

The scope bar shows the project, machine or both. In Machines, differing
values show as Mixed or an indeterminate checkbox. Open the layers icon beside
a field to see each machine's value. Use Hub value previews a one-time copy to
the selected machines that differ. Confirming changes only that field. Retry
targets only failed writes. There is no ongoing synchronization.
