# Skills catalog

The catalog owns source browsing, local batch selection, and confirmation of catalog operations. The Library scope owns the selected environments and the matching registered checkouts.

- In All environments, source cards match by repository and subpath. A machine's catalog and Git identity IDs stay on that machine. Duplicate matches and failed reads leave that environment unavailable.
- Skill rows keep the original search and selection. The layers control groups the installation state and storage source by environment. Catalog metadata differences appear on the source card.
- A confirmation captures the selected skills and destinations. Install pins the scan revision and leaves existing copies in place. Uninstall requires a verified installation and a matching content snapshot. Removing a source leaves installed skills on disk. Retry only sends unconfirmed operations.

### Why adding and editing sources require one environment

Each source stores its own Git identity binding. The source editor opens only for one environment so identities and unedited source settings cannot be copied to another machine.
