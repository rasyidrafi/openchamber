import { describe, expect, test } from 'bun:test';
import { resolveScopedField, type ScopedFieldEntry } from './scoped-field';

const base = { id: 'local', label: 'This computer', status: 'ready', value: false, source: 'default' } as const;
const remote = { ...base, id: 'remote', label: 'Other environment', source: 'project' } as const;

describe('scoped settings fields', () => {
  test('compares effective values separately from their source', () => {
    const field = resolveScopedField([base, remote]);
    expect(field.state).toEqual({ kind: 'same', value: false });
    expect(field.groups[0].entries).toEqual([base, remote]);
    expect(field.projectOverride).toBe(true);
    expect(resolveScopedField([base, { ...remote, value: true }]).state.kind).toBe('mixed');
  });

  test('preserves unavailable and read-only states without inventing values', () => {
    const missing: ScopedFieldEntry<boolean> = { ...remote, status: 'missing' };
    const field = resolveScopedField([base, missing]);
    expect(field.state.kind).toBe('unavailable');
    expect(field.writable).toBe(false);
    expect(field.unavailable).toEqual([missing]);
    const locked = resolveScopedField([base, { ...remote, status: 'readOnly' }]);
    expect(locked.state).toEqual({ kind: 'same', value: false });
    expect(locked.writable).toBe(false);
  });
});
