import { z } from 'zod';

import { ASSET_ID_PATTERN, ASSET_MAX_BYTES, ASSET_SHA256_PATTERN, PROJECT_NOTE_BODY_MAX_LENGTH, PROJECT_TODO_TEXT_MAX_LENGTH } from '../../project-context/contracts.js';
import type { ProjectNote, ProjectTodo } from '../../project-context/contracts.js';
import { assetReferencesInBody, sanitizeAttachmentFilename } from '../../project-context/stored-inputs.js';
import type { ApplyOp, Listing, SyncAdapter } from '../contracts.js';
import { applyEntries, entryId, entryResult, idleUpload, keyParts, knowledgeDefaults, listedScope, mergeJsonFields, portableProject, projectsFor, revision, snapshotItems, timestamp, watchTogether, withRevision } from './knowledge-support.js';
import type { AccountSyncServices } from './services.js';
import { fileItem, jsonItem, jsonObjectOf, parseJsonItem, revisionOf } from './support.js';

const common = { id: entryId, createdAt: timestamp, planId: entryId.optional() };
const attachmentMetaSchema = z.strictObject({
  id: z.string().regex(ASSET_ID_PATTERN), filename: z.string().min(1).max(255),
  mime: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']),
  size: z.number().int().min(0).max(ASSET_MAX_BYTES), sha256: z.string().regex(ASSET_SHA256_PATTERN),
  createdAt: timestamp,
});
const attachmentKeyOf = (scope: string, noteId: string, attachmentId: string) =>
  [scope, noteId, 'att', attachmentId].join('/');
const parseNoteKey = (key: string) => {
  const parts = key.split('/');
  const scope = parts[0];
  const ownerId = parts[1];
  if (!scope || !ownerId) return null;
  if (parts.length === 2) { const attachmentId: string | null = null; return { scope, noteId: ownerId, attachmentId }; }
  const attachmentId = parts[3];
  if (parts.length === 4 && parts[2] === 'att' && attachmentId) return { scope, noteId: ownerId, attachmentId };
  return null;
};
const noteSchema = z.strictObject({
  ...common, body: z.string().trim().min(1).max(PROJECT_NOTE_BODY_MAX_LENGTH), updatedAt: timestamp,
  source: z.enum(['manual', 'selection', 'agent']), pinned: z.boolean(),
  origin: z.strictObject({ sessionId: entryId, messageId: entryId.optional() }).optional(),
  attachments: z.array(attachmentMetaSchema).max(50).optional(),
}).transform(({ planId, origin, attachments, ...entry }): ProjectNote => {
  const note: ProjectNote = { ...entry };
  if (planId) note.planId = planId;
  if (attachments?.length) note.attachments = attachments.map((item) => ({ ...item, filename: sanitizeAttachmentFilename(item.filename) || item.filename }));
  if (origin) {
    note.origin = { sessionId: origin.sessionId };
    if (origin.messageId) note.origin.messageId = origin.messageId;
  }
  return note;
});
const todoSchema = z.strictObject({
  ...common, text: z.string().trim().min(1).max(PROJECT_TODO_TEXT_MAX_LENGTH), completed: z.boolean(),
  dependsOn: z.array(entryId).min(1).refine((ids) => new Set(ids).size === ids.length).optional(),
}).transform(({ planId, dependsOn, ...entry }): ProjectTodo => {
  const todo: ProjectTodo = { ...entry };
  if (planId) todo.planId = planId;
  if (dependsOn) todo.dependsOn = dependsOn;
  return todo;
});
const scopeOf = (key: string) => keyParts(key)[0] ?? '';
const attachmentJson = (entry: ProjectNote['attachments'] extends (infer Item)[] | undefined ? Item : never) => ({
  id: entry.id,
  filename: entry.filename,
  mime: entry.mime,
  size: entry.size,
  sha256: entry.sha256,
  createdAt: entry.createdAt,
});
const itemOf = (entry: ProjectNote | ProjectTodo) => {
  if ('body' in entry) {
    const base = {
      id: entry.id,
      body: entry.body,
      createdAt: entry.createdAt,
      updatedAt: entry.updatedAt,
      source: entry.source,
      pinned: entry.pinned,
    };
    const withPlan = entry.planId ? { ...base, planId: entry.planId } : base;
    const withOrigin = entry.origin && entry.origin.messageId
      ? { ...withPlan, origin: { sessionId: entry.origin.sessionId, messageId: entry.origin.messageId } }
      : entry.origin
        ? { ...withPlan, origin: { sessionId: entry.origin.sessionId } }
        : withPlan;
    if (entry.attachments?.length) {
      return jsonItem(
        { ...withOrigin, attachments: entry.attachments.map(attachmentJson) },
        jsonObjectOf({ attachmentIds: entry.attachments.map((item) => item.id) }),
      );
    }
    return jsonItem(withOrigin);
  }
  const todoBase = {
    id: entry.id,
    text: entry.text,
    createdAt: entry.createdAt,
    completed: entry.completed,
  };
  const withPlanTodo = entry.planId ? { ...todoBase, planId: entry.planId } : todoBase;
  return entry.dependsOn?.length ? jsonItem({ ...withPlanTodo, dependsOn: [...entry.dependsOn] }) : jsonItem(withPlanTodo);
};

const noteAttachmentsValid = (note: ProjectNote) => {
  const own = new Set((note.attachments ?? []).map((entry) => entry.id));
  return assetReferencesInBody(note.body).every((id) => own.has(id));
};

export const createNotesTodosSyncAdapters = ({ projectContextRuntime: store, projectIdentityRuntime: identity }: Pick<AccountSyncServices, 'projectContextRuntime' | 'projectIdentityRuntime'>): SyncAdapter[] =>
  (['notes', 'todos'] as const).map((namespace) => {
    const schema = namespace === 'notes' ? noteSchema : todoSchema;
    const load = async (scope: string) => {
      for (const project of projectsFor(identity, scope)) {
        const entries = await store.readPersonalEntries(project, namespace);
        if (entries) return entries;
      }
      return null;
    };
    const apply = async (op: ApplyOp) => {
      const parsedKey = parseNoteKey(op.key);
      if (parsedKey?.attachmentId) {
        const { scope, noteId, attachmentId } = parsedKey;
        if (!portableProject(scope)) return entryResult(op, 'unavailable');
        const project = projectsFor(identity, scope)[0];
        if (!project) return entryResult(op, 'unavailable');
        const note = (await store.readContext(project)).notes.find((entry) => entry.id === noteId);
        const attachment = note?.attachments?.find((entry) => entry.id === attachmentId);
        if (!attachment) return op.type === 'delete'
          ? entryResult(op, 'applied')
          : ({ key: op.key, result: 'deferred', reason: 'Note attachment must sync first' } as const);
        if (op.type === 'delete') {
          return entryResult(op, 'applied');
        }
        if (op.item.body.length !== attachment.size) {
          return { key: op.key, result: 'deferred', reason: 'Note attachment size has changed' } as const;
        }
        const ok = await store.importBlob(project, attachment, op.item.body);
        return ok
          ? { key: op.key, result: 'applied' as const, revision: revisionOf(op.item.body) }
          : ({ key: op.key, result: 'deferred', reason: 'Note attachment bytes do not match the note' } as const);
      }
      const [scope, id, ...extra] = keyParts(op.key);
      if (!scope || !id || extra.length) return entryResult(op, 'invalid');
      if (!portableProject(scope)) return entryResult(op, 'unavailable');
      let value = null;
      if (op.type === 'put') {
        try {
          value = namespace === 'notes' ? parseJsonItem(op.item, schema) : parseJsonItem(op.item, schema);
          if (revision(itemOf(value)) !== revision(op.item)) return entryResult(op, 'invalid');
          if (namespace === 'notes' && value && 'body' in value && !noteAttachmentsValid(value)) return entryResult(op, 'invalid');
        } catch {
          return entryResult(op, 'invalid');
        }
      }
      for (const project of projectsFor(identity, scope)) {
        if (namespace === 'notes' && value && 'body' in value && value.attachments?.length) {
          let missingBlob = false;
          for (const attachment of value.attachments) {
            if (!await store.hasBlob(project, attachment.sha256, attachment.mime)) { missingBlob = true; break; }
          }
          if (missingBlob) return { key: op.key, result: 'deferred', reason: 'Note attachment files must sync first' } as const;
        }
        const result = await store.importPersonalEntry(project, namespace, id, value,
          (existing) => (existing ? revision(itemOf(existing)) : null) === op.expectedRevision,
          () => identity.storageIdOf(project) === scope);
        if (result !== 'unavailable') return entryResult(op, result);
      }
      return entryResult(op, 'unavailable');
    };
    const adapter: SyncAdapter = {
      ...knowledgeDefaults, namespace, upload: idleUpload, scopeOf, merge: mergeJsonFields,
      async list() {
        const listing: Listing = { scopes: [], items: [] };
        for (const scope of identity.identityIds()) {
          await listedScope<ProjectNote | ProjectTodo>(listing, scope, () => load(scope), (entry) => ({ id: entry.id, fingerprint: revision(itemOf(entry)) }));
          if (namespace === 'notes') {
            for (const project of projectsFor(identity, scope)) {
              // SAFETY: readPersonalEntries returns the stored notes for this project; the cast only narrows its wider return for the listing loop below.
              const entries = await store.readPersonalEntries(project, 'notes').catch(() => null) as ProjectNote[] | null;
              for (const note of entries ?? []) {
                for (const attachment of note.attachments ?? []) {
                  const key = attachmentKeyOf(scope, note.id, attachment.id);
                  listing.items.push({ key, scope, fingerprint: attachment.sha256 });
                }
              }
              break;
            }
          }
        }
        return listing;
      },
      async read(key) {
        const parsed = parseNoteKey(key);
        if (parsed?.attachmentId) {
          const project = projectsFor(identity, parsed.scope)[0];
          if (!project) throw new Error('Personal project entry is unavailable');
          const note = (await store.readContext(project)).notes.find((entry) => entry.id === parsed.noteId);
          const attachment = note?.attachments?.find((entry) => entry.id === parsed.attachmentId);
          if (!attachment) throw new Error('Personal project entry is unavailable');
          const bytes = await store.readAssetBytes(project, attachment.sha256, attachment.mime);
          if (!bytes) throw new Error('Personal project entry is unavailable');
          return { item: fileItem(bytes), revision: revisionOf(bytes) };
        }
        const [scope, id] = keyParts(key);
        const entry = scope && (await load(scope))?.find((entry) => entry.id === id);
        if (!entry) throw new Error('Personal project entry is unavailable');
        return withRevision(itemOf(entry));
      },
      apply: (ops) => applyEntries(ops, apply),
      watch: (markDirty) => watchTogether(markDirty, store.subscribe, identity.subscribe),
      snapshot: (dir) => snapshotItems(adapter, dir),
    };
    return adapter;
  });
