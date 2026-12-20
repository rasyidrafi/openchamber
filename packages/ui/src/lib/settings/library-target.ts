import type { NodeMark } from '@/lib/locations/nodes-store';
import { locationOf } from '@/lib/locations/location';

export type LibraryPage = 'skills.installed' | 'skills.catalog' | 'magic-prompts' | 'snippets';

export function isLibraryPage(slug: string): slug is LibraryPage {
  return slug === 'skills.installed' || slug === 'skills.catalog' || slug === 'magic-prompts' || slug === 'snippets';
}

export type LibraryTarget = {
  machine: string | null;
  label: string;
  directory: string | null;
  projectId: string | null;
};

export type LibraryBulkProps = {
  targets: readonly LibraryTarget[];
  setDirty: (dirty: boolean) => void;
  assertCurrent: () => void;
  blocked?: boolean;
};

export type LibraryRepository = { url: string; prefix: string };
export type LibraryProject = { path: string; id: string; repository: LibraryRepository | null };
export type LibraryTargetProblem = 'offline' | 'unknown' | 'missing' | 'ambiguous';

export function resolveLibraryTargets({ label, project, nodes, reported }: {
  label: string;
  project: LibraryProject | null;
  nodes: ReadonlyMap<string, NodeMark>;
  reported: ReadonlyMap<string, readonly string[]>;
}) {
  const targets: LibraryTarget[] = [{ machine: null, label, directory: project?.path ?? null, projectId: project?.id ?? null }];
  const problems: { machine: string; label: string; reason: LibraryTargetProblem }[] = [];
  for (const node of [...nodes.values()].sort((a, b) => a.id.localeCompare(b.id))) {
    const label = node.name || node.id;
    const blocked = (reason: LibraryTargetProblem) => problems.push({ machine: node.id, label, reason });
    if (node.reach !== 'online') {
      blocked(node.reach === 'checking' ? 'unknown' : 'offline');
      continue;
    }
    if (!project) {
      targets.push({ machine: node.id, label, directory: `/nodes/${node.id}@settings`, projectId: null });
      continue;
    }
    const checkouts = reported.get(node.id);
    if (node.projectsKnown === false || !checkouts || !project.repository) {
      blocked('unknown');
      continue;
    }
    const { url, prefix } = project.repository;
    const candidates = node.projects.filter((item) => {
      const location = locationOf(item.directory);
      return checkouts.includes(item.directory) && location.kind === 'node' && location.nodeId === node.id &&
        !item.identityUnread && item.identity === url && item.prefix === prefix;
    });
    if (candidates.length !== 1) {
      blocked(candidates.length > 1 ? 'ambiguous' : node.projects.some((item) => item.identityUnread || (item.identity && item.prefix === undefined)) ? 'unknown' : 'missing');
      continue;
    }
    if (node.projects.some((item) => item.identityUnread || (item.identity === url && item.prefix === undefined))) {
      blocked('unknown');
      continue;
    }
    const [match] = candidates;
    targets.push({ machine: node.id, label, directory: match.directory, projectId: match.projectId ?? null });
  }
  return { targets, problems };
}

export const libraryTargetKey = (targets: readonly LibraryTarget[]) => JSON.stringify(
  targets.map(({ machine, directory, projectId }) => [machine, directory, projectId]),
);
