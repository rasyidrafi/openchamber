import type { LibraryTarget } from './library-target';

export interface LibraryTextAdapter {
  list: (target: LibraryTarget) => Promise<readonly { id: string; label: string }[]>;
  read: (target: LibraryTarget, id: string) => Promise<{ text: string; baseline: unknown }>;
  write: (target: LibraryTarget, id: string, baseline: unknown, text: string) => Promise<void>;
}

type Listed = { target: LibraryTarget; items: Awaited<ReturnType<LibraryTextAdapter['list']>> | null };
type Readable = { target: LibraryTarget; status: 'ready'; text: string; baseline: unknown };
type Value = Readable | { target: LibraryTarget; status: 'missing' | 'unavailable' };

export async function listLibraryText(adapter: LibraryTextAdapter, targets: readonly LibraryTarget[]) {
  const listed: Listed[] = await Promise.all(targets.map(async (target) => {
    try {
      return { target, items: await adapter.list(target) };
    } catch {
      return { target, items: null };
    }
  }));
  const items = new Map<string, string>();
  for (const row of listed) {
    for (const item of row.items ?? []) {
      if (!items.has(item.id)) items.set(item.id, item.label);
    }
  }
  return { listed, items };
}

export async function readLibraryText(adapter: LibraryTextAdapter, listed: readonly Listed[], id: string): Promise<Value[]> {
  return Promise.all(listed.map(async ({ target, items }) => {
    if (!items) return { target, status: 'unavailable' };
    if (!items.some((item) => item.id === id)) return { target, status: 'missing' };
    try {
      const { text, baseline } = await adapter.read(target, id);
      return { target, status: 'ready', text, baseline };
    } catch {
      return { target, status: 'unavailable' };
    }
  }));
}

export function summarizeLibraryText(rows: readonly Value[]) {
  const readable = rows.filter((row): row is Readable => row.status === 'ready');
  const [first] = readable;
  if (!first || readable.length !== rows.length) return { status: 'unavailable' } as const;
  if (readable.some((row) => row.text !== first.text)) return { status: 'mixed', readable } as const;
  return { status: 'same', text: first.text, readable } as const;
}

export async function reviewFailedLibraryText(
  adapter: LibraryTextAdapter,
  id: string,
  text: string,
  failed: readonly Readable[],
  assertCurrent: () => void,
) {
  const scopedAdapter: LibraryTextAdapter = {
    ...adapter,
    list: (target) => {
      assertCurrent();
      return adapter.list(target);
    },
    read: (target, item) => {
      assertCurrent();
      return adapter.read(target, item);
    },
  };
  const { listed } = await listLibraryText(scopedAdapter, failed.map(({ target }) => target));
  const rows = await readLibraryText(scopedAdapter, listed, id);
  const matching: Readable[] = [];
  const remaining: Value[] = [];
  for (const row of rows) {
    if (row.status === 'ready' && row.text === text) matching.push(row);
    else remaining.push(row);
  }
  return { matching, remaining };
}

export async function writeLibraryText(
  adapter: LibraryTextAdapter,
  id: string,
  text: string,
  targets: readonly Readable[],
  assertCurrent: () => void,
) {
  const saved: Readable[] = [];
  const failed: Readable[] = [];
  for (const row of targets) {
    try {
      assertCurrent();
      await adapter.write(row.target, id, row.baseline, text);
      saved.push(row);
    } catch {
      failed.push(row);
    }
  }
  return { saved, failed };
}
