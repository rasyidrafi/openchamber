import { describe, expect, test } from 'bun:test';
import { parseNodeMarks } from '@/lib/locations/nodes-store';
import { libraryTargetKey, resolveLibraryTargets } from './library-target';

const machine = 'abcdef012345';
const repo = 'github.com/example/library';
const root = `/nodes/${machine}/work/library`;
const docs = `${root}/docs`;
const project = { path: '/home/work/library/docs', id: 'host-id', repository: { url: repo, prefix: 'docs' } };
const checkout = (directory: string, prefix?: string, identity = repo) => ({ directory, path: directory, identity, prefix, projectId: `receiving:${directory}` });
const resolve = (projects: unknown[], patch = {}, reported = [root, docs]) => {
  const nodes = new Map((parseNodeMarks([{ id: machine, name: 'Remote', state: 'complete', reach: 'online', projects, ...patch }]) ?? []).map((node) => [node.id, node]));
  return resolveLibraryTargets({ label: 'Local', project, nodes, reported: new Map([[machine, reported]]) });
};

describe('Library bulk destinations', () => {
  test('matches both repository and checkout prefix, and passes the receiving project ID', () => {
    const result = resolve([checkout(root, ''), checkout('/nodes/abcdef012345/other', 'docs', 'github.com/other/library'), checkout(docs, 'docs')]);
    expect(result.problems).toEqual([]);
    expect(result.targets[1]).toEqual({ machine, label: 'Remote', directory: docs, projectId: `receiving:${docs}` });
    expect(libraryTargetKey(result.targets)).toBe(libraryTargetKey(result.targets.map((target) => ({ ...target, label: 'Changed' }))));
  });

  test('refuses offline or unreported checkouts even with a remembered match', () => {
    expect(resolve([checkout(docs, 'docs')], { reach: 'unreachable' }).problems[0]?.reason).toBe('offline');
    expect(resolve([checkout(docs, 'docs')], { projectsKnown: false }).problems[0]?.reason).toBe('unknown');
    expect(resolve([checkout(docs, 'docs')], {}, [root]).problems[0]?.reason).toBe('missing');
  });

  test('refuses ambiguous and unknown prefixes without falling back to the repository root', () => {
    expect(resolve([checkout(root, ''), checkout(docs)]).problems[0]?.reason).toBe('unknown');
    expect(resolve([checkout(root, '')]).problems[0]?.reason).toBe('missing');
    expect(resolve([checkout(root, 'docs'), checkout(docs, 'docs')]).problems[0]?.reason).toBe('ambiguous');
    expect(resolve([{ ...checkout(root, 'docs'), identityUnread: true }, checkout(docs, 'docs')]).problems[0]?.reason).toBe('unknown');
  });
});
