import type { AssetStoreDependencies } from './asset-store.js';
import { createAssetStore, type AssetStore } from './asset-store.js';
import type { AttachmentInfo, StoredAttachment, StoredContext, StoredPlan } from './contracts.js';
import { hasErrorCode } from './contracts.js';
import { assetReferencesInBody } from './stored-inputs.js';

export const stripSharedPlanAttachments = (plans: StoredPlan[]): StoredPlan[] => plans.map((plan) => {
  if (!plan.shared) return plan;
  const { attachments: _droppedShared, ...rest } = plan;
  return rest;
});

export const assertAttachmentReferences = (
  mutationError: (message: string, status: number) => Error & { status: number },
  body: string,
  attachments: StoredAttachment[] | undefined,
  ownerLabel: string,
) => {
  const known = new Set((attachments ?? []).map((entry) => entry.id));
  for (const id of assetReferencesInBody(body)) {
    if (!known.has(id)) {
      throw mutationError(`Attachment ${id} is not attached to this ${ownerLabel}; attach the file first or remove the reference`, 400);
    }
  }
};

export const pruneUnreferencedAttachments = (
  body: string,
  attachments: StoredAttachment[] | undefined,
): StoredAttachment[] | undefined => {
  if (!attachments?.length) return undefined;
  const referenced = new Set(assetReferencesInBody(body));
  const kept = attachments.filter((entry) => referenced.has(entry.id));
  return kept.length ? kept : undefined;
};

export type AssetContextWriters = {
  writeNoteAttachments(projectId: string, noteId: string, attachments: StoredAttachment[] | undefined): Promise<void>;
  writePlanAttachments(projectId: string, planId: string, attachments: StoredAttachment[] | undefined): Promise<void>;
};

export const createAssetWriters = (deps: {
  readStoredContext(projectId: string): Promise<StoredContext>;
  writeContext(projectId: string, context: StoredContext): Promise<void>;
}): AssetContextWriters => ({
  async writeNoteAttachments(projectId, noteId, attachments) {
    const current = await deps.readStoredContext(projectId);
    const next = {
      ...current,
      notes: current.notes.map((note) => {
        if (note.id !== noteId) return note;
        const { attachments: _drop, ...rest } = note;
        return attachments?.length ? { ...rest, attachments } : rest;
      }),
    };
    await deps.writeContext(projectId, next);
  },
  async writePlanAttachments(projectId, planId, attachments) {
    const current = await deps.readStoredContext(projectId);
    const next = {
      ...current,
      plans: current.plans.map((plan) => {
        if (plan.id !== planId) return plan;
        const { attachments: _drop, ...rest } = plan;
        return attachments?.length ? { ...rest, attachments } : rest;
      }),
    };
    await deps.writeContext(projectId, next);
  },
});

export const withAttachmentsOnNote = (
  note: StoredContext['notes'][number],
  attachments: StoredAttachment[] | undefined,
): StoredContext['notes'][number] => {
  const { attachments: _drop, ...rest } = note;
  return attachments?.length ? { ...rest, attachments } : rest;
};

export const withAttachmentsOnPlan = (
  plan: StoredPlan,
  attachments: StoredAttachment[] | undefined,
): StoredPlan => {
  const { attachments: _drop, ...rest } = plan;
  return attachments?.length ? { ...rest, attachments } : rest;
};

export type AssetRuntimeDeps = {
  fsPromises: AssetStoreDependencies['fsPromises'];
  path: AssetStoreDependencies['path'];
  storageDirFor: (projectId: string) => string;
  storageKeyOf: (projectId: string) => string;
  mutationError: (message: string, status: number) => Error & { status: number };
  createId: () => string;
  withWriteLock: AssetStoreDependencies['withWriteLock'];
  notify: (projectId: string) => void;
  readStoredContext(projectId: string): Promise<StoredContext>;
  readLocalContext(projectId: string): Promise<StoredContext>;
  readPlanRaw(projectId: string, planId: string): Promise<string | null>;
  writeContext(projectId: string, context: StoredContext): Promise<void>;
  sharedPlanIdPrefix: string;
};

export const createAssetRuntime = (deps: AssetRuntimeDeps) => {
  const { assetsDirFor, noteAssetsDirFor } = assetDirsFor(deps.storageDirFor, deps.path.join);
  const readJson = (filePath: string) => readAssetJsonFile((f, enc) => deps.fsPromises.readFile(f, enc), hasErrorCode, filePath);
  const writers = createAssetWriters({ readStoredContext: deps.readStoredContext, writeContext: deps.writeContext });
  const store: AssetStore = createAssetStore({
    fsPromises: deps.fsPromises,
    path: deps.path,
    assetsDirFor,
    noteAssetsDirFor,
    readJson,
    mutationError: deps.mutationError,
    createId: deps.createId,
    withWriteLock: deps.withWriteLock,
    loadContext: async (projectId) => {
      const current = await deps.readStoredContext(projectId);
      return { notes: current.notes, plans: stripSharedPlanAttachments(current.plans) };
    },
    readPlanRaw: deps.readPlanRaw,
    writeNoteAttachments: writers.writeNoteAttachments,
    writePlanAttachments: writers.writePlanAttachments,
    notify: deps.notify,
  });

  const backfilled = new Set<string>();
  const backfillLegacyOnce = async (projectId: string): Promise<void> => {
    const key = deps.storageKeyOf(projectId);
    if (backfilled.has(key)) return;
    const legacyManifest = deps.path.join(noteAssetsDirFor(projectId), 'assets.json');
    const exists = await deps.fsPromises.access(legacyManifest).then(() => true, () => false);
    if (!exists) {
      backfilled.add(key);
      return;
    }
    backfilled.add(key);
    try {
      await deps.withWriteLock(projectId, async () => {
        await store.backfillLegacyLocked(projectId);
      });
    } catch (error) {
      backfilled.delete(key);
      throw error;
    }
  };
  const backfillLegacyForRead = async (projectId: string): Promise<void> => {
    try {
      await backfillLegacyOnce(projectId);
    } catch {
      return;
    }
  };

  const assertSharedPlanHasNoAttachments = async (projectId: string, planId: string): Promise<void> => {
    const current = await deps.readLocalContext(projectId);
    const link = current.plans.find((entry) => entry.id === planId);
    if (link?.shared || planId.startsWith(deps.sharedPlanIdPrefix)) {
      throw deps.mutationError('Attachments are only available on personal plans. Shared plans live in the team folder as plain markdown', 400);
    }
  };

  const collectGarbageBestEffort = async (projectId: string): Promise<void> => {
    try {
      await store.collectGarbageLocked(projectId);
    } catch {
      return;
    }
  };

  const attachmentInfosForPlan = async (projectId: string, attachments: StoredAttachment[]): Promise<AttachmentInfo[]> =>
    Promise.all(attachments.map(async (entry) => {
      const blobPath = store.blobPathFor(projectId, { sha256: entry.sha256, mime: entry.mime });
      if (!blobPath) return entry;
      const present = await deps.fsPromises.access(blobPath).then(() => true, () => false);
      return present ? { ...entry, path: blobPath } : { ...entry, missing: true };
    }));

  const assertNoteReferences = (body: string, attachments: StoredAttachment[] | undefined): void => assertAttachmentReferences(deps.mutationError, body, attachments, 'note');
  const assertPlanReferences = (raw: string, attachments: StoredAttachment[] | undefined): void => assertAttachmentReferences(deps.mutationError, raw, attachments, 'plan');
  return { store, assetsDirFor, noteAssetsDirFor, backfillLegacyForRead, assertSharedPlanHasNoAttachments, attachmentInfosForPlan, collectGarbageBestEffort, assertNoteReferences, assertPlanReferences };
};

export interface AssetRuntimeRef { current: AssetRuntime | null }

export type AssetRuntime = ReturnType<typeof createAssetRuntime>;

export const assetRuntimeExports = (runtime: AssetRuntime, assetMimeOf: (bytes: Buffer) => string | null) => ({
  assetsDirFor: runtime.assetsDirFor,
  noteAssetsDirFor: runtime.noteAssetsDirFor,
  saveAsset: runtime.store.saveAsset,
  readAsset: runtime.store.readAsset,
  readAssetBytes: runtime.store.readAssetBytes,
  hasBlob: runtime.store.hasBlob,
  importBlob: runtime.store.importBlob,
  resolveAttachment: runtime.store.resolveAttachment,
  sweepOrphans: runtime.store.sweepOrphans,
  collectGarbage: runtime.store.collectGarbage,
  migrateLegacyAssets: runtime.store.migrateLegacyAssets,
  assetMimeOf,
  assertSharedPlanHasNoAttachments: runtime.assertSharedPlanHasNoAttachments,
});

export const applyPrunedAttachments = (
  note: StoredContext['notes'][number],
  body: string,
): StoredContext['notes'][number] => {
  const kept = pruneUnreferencedAttachments(body, note.attachments);
  const { attachments: _drop, ...rest } = note;
  return kept?.length ? { ...rest, attachments: kept } : rest;
};

export const assertPlanShareable = (
  mutationError: (message: string, status: number) => Error & { status: number },
  link: StoredPlan,
  raw: string | null,
): void => {
  if (link.attachments?.length) {
    throw mutationError('This plan has attachments. Remove its attachment references before sharing it to the team folder', 400);
  }
  if (raw !== null && assetReferencesInBody(raw).length > 0) {
    throw mutationError('This plan references attachments. Remove its attachment references before sharing it to the team folder', 400);
  }
};

export const assetDirsFor = (storageDirFor: (projectId: string) => string, pathJoin: (...parts: string[]) => string) => ({
  assetsDirFor: (projectId: string) => pathJoin(storageDirFor(projectId), 'assets'),
  noteAssetsDirFor: (projectId: string) => pathJoin(storageDirFor(projectId), 'note-assets'),
});

export const readAssetJsonFile = async (
  readFile: (filePath: string, encoding: 'utf8') => Promise<string>,
  hasErrorCode: (cause: unknown) => cause is { code: unknown },
  filePath: string,
): Promise<{ missing: true; value: null } | { missing: false; value: unknown }> => {
  try {
    const parsed: unknown = JSON.parse(await readFile(filePath, 'utf8'));
    return { missing: false, value: parsed };
  } catch (error) {
    if (hasErrorCode(error) && error.code === 'ENOENT') return { missing: true, value: null };
    if (error instanceof SyntaxError) return { missing: false, value: null };
    throw error;
  }
};

export const publicPlanWithAttachments = (
  plan: StoredPlan,
  source: 'shared' | 'personal',
): Omit<StoredPlan, 'shared'> & { source: 'shared' | 'personal' } => {
  const { shared: _shared, attachments, ...rest } = plan;
  const publicPlan: Omit<StoredPlan, 'shared'> & { source: 'shared' | 'personal' } = { ...rest, source };
  if (source !== 'shared' && attachments?.length) publicPlan.attachments = attachments;
  return publicPlan;
};
