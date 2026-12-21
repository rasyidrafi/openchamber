import { describe, expect, test } from 'bun:test';
import { LOCALES } from '../i18n/runtime';
import { libraryBulkTextI18n } from '../i18n/messages/libraryBulkText.i18n';
import { listLibraryText, readLibraryText, reviewFailedLibraryText, summarizeLibraryText, writeLibraryText, type LibraryTextAdapter } from './library-bulk-text';
import type { LibraryTarget } from './library-target';

const local = { machine: null, label: 'Local', directory: '/local', projectId: 'p' };
const remote = { machine: 'remote', label: 'Remote', directory: '/nodes/remote/project', projectId: 'rp' };
const third = { machine: 'third', label: 'Third', directory: '/nodes/third/project', projectId: 'tp' };
const item = { id: 'example', label: 'Example' };

function fixture(readText: (target: LibraryTarget) => string = () => ''): LibraryTextAdapter {
  return {
    list: async () => [item],
    read: async (target) => ({ text: readText(target), baseline: target.directory }),
    write: async () => {},
  };
}

describe('Library bulk text', () => {
  test('uses exact equality, including empty text and trailing whitespace', async () => {
    for (const second of ['', ' ']) {
      const adapter = fixture((target) => target.machine ? second : '');
      const { listed } = await listLibraryText(adapter, [local, remote]);
      const summary = summarizeLibraryText(await readLibraryText(adapter, listed, item.id));
      if (second === '') expect(summary).toMatchObject({ status: 'same', text: '' });
      else expect(summary).toMatchObject({ status: 'mixed' });
    }
  });

  test('keeps missing items distinct from list and body read failures', async () => {
    const adapter: LibraryTextAdapter = {
      ...fixture(),
      list: async (target) => {
        if (target === third) throw new Error('private failure');
        return target === remote ? [] : [item];
      },
      read: async () => { throw new Error('private failure'); },
    };
    const { listed, items } = await listLibraryText(adapter, [local, remote, third]);
    expect(Array.from(items)).toEqual([[item.id, item.label]]);
    const rows = await readLibraryText(adapter, listed, item.id);
    expect(rows).toEqual([
      { target: local, status: 'unavailable' },
      { target: remote, status: 'missing' },
      { target: third, status: 'unavailable' },
    ]);
    expect(summarizeLibraryText(rows)).toEqual({ status: 'unavailable' });
  });

  for (const lostResponse of [false, true]) {
    test(lostResponse ? 'accepts a lost response when the failed machine already matches the draft' : 'reviews a stale failed target and uses its reviewed baseline on reconfirmation', async () => {
      const stored = new Map<LibraryTarget, string>([[local, 'previous text'], [remote, 'previous text']]);
      const reads: LibraryTarget[] = [];
      const writes: [LibraryTarget, unknown, string][] = [];
      const adapter: LibraryTextAdapter = {
        ...fixture(),
        read: async (target) => {
          reads.push(target);
          const text = stored.get(target) ?? '';
          return { text, baseline: text };
        },
        write: async (target, _id, baseline, text) => {
          writes.push([target, baseline, text]);
          if (baseline !== stored.get(target)) throw new Error('stale baseline');
          stored.set(target, text);
          if (lostResponse && target === remote) throw new Error('response lost');
        },
      };
      const { listed } = await listLibraryText(adapter, [local, remote]);
      const summary = summarizeLibraryText(await readLibraryText(adapter, listed, item.id));
      if (summary.status !== 'same') throw new Error('Fixture values should match');
      if (!lostResponse) stored.set(remote, 'external edit');
      const first = await writeLibraryText(adapter, item.id, '', summary.readable, () => {});
      expect(first.saved.map(({ target }) => target)).toEqual([local]);
      expect(first.failed.map(({ target }) => target)).toEqual([remote]);

      reads.length = 0;
      const { matching, remaining } = await reviewFailedLibraryText(adapter, item.id, '', first.failed, () => {});
      expect(reads).toEqual([remote]);
      const initialWrites = [[local, 'previous text', ''], [remote, 'previous text', '']];
      expect(writes).toEqual(initialWrites);
      if (lostResponse) {
        expect(matching.map(({ target }) => target)).toEqual([remote]);
        expect(remaining).toEqual([]);
      } else {
        expect(matching).toEqual([]);
        expect(remaining).toMatchObject([{ target: remote, text: 'external edit' }]);
        expect(stored.get(remote)).toBe('external edit');
        const reviewed = summarizeLibraryText(remaining);
        if (reviewed.status !== 'same') throw new Error('Expected reviewed remote text');
        const retried = await writeLibraryText(adapter, item.id, '', reviewed.readable, () => {});
        expect(retried.failed).toEqual([]);
        expect(writes).toEqual([...initialWrites, [remote, 'external edit', '']]);
      }
      expect(Array.from(stored.values())).toEqual(['', '']);
    });
  }

  test('revalidates scope after an earlier write is already in flight', async () => {
    const stored: LibraryTarget[] = [];
    let current = true;
    const adapter: LibraryTextAdapter = {
      ...fixture(),
      write: async (target) => {
        stored.push(target);
        current = false;
      },
    };
    const { listed } = await listLibraryText(adapter, [local, remote]);
    const summary = summarizeLibraryText(await readLibraryText(adapter, listed, item.id));
    if (summary.status !== 'same') throw new Error('Fixture values should match');
    const result = await writeLibraryText(adapter, item.id, 'new text', summary.readable, () => {
      if (!current) throw new Error('scope changed');
    });
    expect(stored).toEqual([local]);
    expect(result.saved.map(({ target }) => target)).toEqual([local]);
    expect(result.failed.map(({ target }) => target)).toEqual([remote]);
  });

  test('resets explicit empty text and recognizes a reset whose response was lost', async () => {
    let override: string | null = '';
    const adapter: LibraryTextAdapter = {
      ...fixture(),
      read: async () => ({ text: override ?? 'Inherited text', baseline: override, canReset: override !== null }),
      reset: async (_target, _id, baseline) => {
        expect(baseline).toBe('');
        override = null;
        throw new Error('Response lost');
      },
    };
    const { listed } = await listLibraryText(adapter, [local]);
    const summary = summarizeLibraryText(await readLibraryText(adapter, listed, item.id));
    if (summary.status !== 'same') throw new Error('Expected an explicit empty value');
    const first = await writeLibraryText(adapter, item.id, null, summary.readable, () => {});
    expect(first.failed).toHaveLength(1);
    const reviewed = await reviewFailedLibraryText(adapter, item.id, null, first.failed, () => {});
    expect(reviewed.matching).toMatchObject([{ target: local, text: 'Inherited text' }]);
    expect(reviewed.remaining).toHaveLength(0);
  });

  test('all locales include the confirmation count and the same editor messages', () => {
    const keys = Object.keys(libraryBulkTextI18n.en).sort();
    for (const locale of LOCALES) {
      expect(Object.keys(libraryBulkTextI18n[locale]).sort()).toEqual(keys);
      expect(libraryBulkTextI18n[locale]['settings.libraryText.apply']).toContain('{count}');
    }
  });
});
