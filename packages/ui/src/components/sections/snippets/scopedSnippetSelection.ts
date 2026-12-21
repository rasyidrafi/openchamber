import { createStore, useStore, type StoreApi } from 'zustand';
import type { LibraryPageTargets } from '@/hooks/useLibraryBulkScope';
import type { ContextType } from 'react';

type EditorVisit = NonNullable<ContextType<typeof LibraryPageTargets>>['setFieldDirty'];
type Selection = { name: string | null };
const selections = new WeakMap<EditorVisit, StoreApi<Selection>>();

function selectionOf(visit: EditorVisit) {
  const existing = selections.get(visit);
  if (existing) return existing;
  const store = createStore<Selection>(() => ({ name: null }));
  selections.set(visit, store);
  return store;
}

export function useScopedSnippetSelection(visit: EditorVisit) {
  return useStore(selectionOf(visit), (selection) => selection.name);
}

export function selectScopedSnippet(visit: EditorVisit, name: string) {
  selectionOf(visit).setState({ name });
}
