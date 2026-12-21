export type ScopedFieldSource = 'default' | 'environment' | 'project';

export type ScopedFieldEntry<T> = { id: string; label: string } & (
  | { status: 'ready' | 'readOnly'; value: T; source: ScopedFieldSource }
  | { status: 'missing' | 'unavailable' }
);

export function resolveScopedField<T>(entries: readonly ScopedFieldEntry<T>[], equal: (a: T, b: T) => boolean = Object.is) {
  const groups: { value: T; entries: ScopedFieldEntry<T>[] }[] = [];
  const unavailable: ScopedFieldEntry<T>[] = [];
  for (const entry of entries) {
    if (entry.status === 'ready' || entry.status === 'readOnly') {
      const group = groups.find(({ value }) => equal(value, entry.value));
      if (group) group.entries.push(entry);
      else groups.push({ value: entry.value, entries: [entry] });
    } else {
      unavailable.push(entry);
    }
  }
  const state = unavailable.length || !groups.length ? { kind: 'unavailable' } as const
    : groups.length > 1 ? { kind: 'mixed' } as const
      : { kind: 'same', value: groups[0].value } as const;
  return { state, groups, unavailable, writable: state.kind !== 'unavailable' && entries.every(({ status }) => status === 'ready'),
    projectOverride: entries.some((entry) => (entry.status === 'ready' || entry.status === 'readOnly') && entry.source === 'project') };
}
