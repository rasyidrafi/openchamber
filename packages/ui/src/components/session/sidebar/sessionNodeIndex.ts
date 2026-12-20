import type { Session } from '@/lib/opencode/model';
import type { SessionNode } from './types';

export type IndexedSessionNodes = {
  byId: ReadonlyMap<string, SessionNode>;
  sessionsById: ReadonlyMap<string, Session>;
  preorderIds: readonly string[];
  subtreeRangeByNode: Pick<WeakMap<SessionNode, readonly [start: number, end: number]>, 'get'>;
};

export const indexNodes = (roots: readonly SessionNode[]): IndexedSessionNodes => {
  const byId = new Map<string, SessionNode>();
  const sessionsById = new Map<string, Session>();
  const preorderIds: string[] = [];
  const subtreeRangeByNode = new WeakMap<SessionNode, readonly [start: number, end: number]>();
  type Entry = { node: SessionNode; start?: number };
  const stack: Entry[] = roots.map((node) => ({ node })).reverse();
  while (stack.length > 0) {
    const entry = stack.pop();
    if (!entry) continue;
    const { node, start } = entry;
    if (start !== undefined) {
      subtreeRangeByNode.set(node, [start, preorderIds.length]);
      continue;
    }
    const { session, children } = node;
    byId.set(session.id, node);
    sessionsById.set(session.id, session);
    const offset = preorderIds.length;
    preorderIds.push(session.id);
    if (children.length === 0) {
      subtreeRangeByNode.set(node, [offset, offset + 1]);
      continue;
    }
    stack.push({ node, start: offset });
    for (let index = children.length - 1; index >= 0; index -= 1) {
      const child = children[index];
      if (child) stack.push({ node: child });
    }
  }
  return { byId, sessionsById, preorderIds: Object.freeze(preorderIds), subtreeRangeByNode };
};
