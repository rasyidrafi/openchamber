import { diff3 } from '@openchamber/account-core';
import { z } from 'zod';

import { ASSET_ID_PATTERN, ASSET_MAX_BYTES, ASSET_SHA256_PATTERN, PLAN_FILE_PATTERN, PROJECT_PLAN_TITLE_MAX_LENGTH, type StoredPlan } from '../../project-context/contracts.js';
import { PLAN_FILE_MAX_BYTES } from '../../project-context/plan-file.js';
import { assetReferencesInBody, sanitizeAttachmentFilename } from '../../project-context/stored-inputs.js';
import type { ApplyOp, ItemBody, Listing, MergeInput, MergeResult, SyncAdapter } from '../contracts.js';
import { applyEntries, entryId, entryResult, idleUpload, keyParts, knowledgeDefaults, listedScope, mergeRecords, portableProject, projectsFor, revision, snapshotItems, timestamp, watchTogether, withRevision } from './knowledge-support.js';
import type { AccountSyncServices } from './services.js';
import { canonicalJsonText, fileItem, jsonObjectOf, revisionOf, watchFolder } from './support.js';

const attachmentMetaSchema = z.strictObject({
  id: z.string().regex(ASSET_ID_PATTERN), filename: z.string().min(1).max(255),
  mime: z.enum(['image/png', 'image/jpeg', 'image/gif', 'image/webp', 'application/pdf']),
  size: z.number().int().min(0).max(ASSET_MAX_BYTES), sha256: z.string().regex(ASSET_SHA256_PATTERN),
  createdAt: timestamp,
});
const planSchema = z.strictObject({
  id: entryId, file: z.string().regex(PLAN_FILE_PATTERN), title: z.string().trim().min(1).max(PROJECT_PLAN_TITLE_MAX_LENGTH),
  createdAt: timestamp, pinned: z.boolean(), updatedAt: timestamp.optional(),
  attachments: z.array(attachmentMetaSchema).max(50).optional(),
}).transform(({ updatedAt, attachments, ...plan }): StoredPlan => {
  const base: StoredPlan = updatedAt === undefined ? plan : { ...plan, updatedAt };
  if (attachments?.length) {
    return { ...base, attachments: attachments.map((item) => ({ ...item, filename: sanitizeAttachmentFilename(item.filename) || item.filename })) };
  }
  return base;
});
const planAttachmentKeyOf = (scope: string, planId: string, attachmentId: string) =>
  [scope, planId, 'att', attachmentId].join('/');
const parsePlanKey = (key: string) => {
  const parts = key.split('/');
  const scope = parts[0];
  const ownerId = parts[1];
  if (!scope || !ownerId) return null;
  if (parts.length === 2) { const attachmentId: string | null = null; return { scope, planId: ownerId, attachmentId }; }
  const attachmentId = parts[3];
  if (parts.length === 4 && parts[2] === 'att' && attachmentId) return { scope, planId: ownerId, attachmentId };
  return null;
};
const markdownOf = (item: ItemBody) => Buffer.from(item.body).toString('utf8');
const planMetaJson = (plan: { id: string; file: string; title: string; createdAt: number; pinned: boolean; updatedAt?: number }) => {
  const base = {
    id: plan.id,
    file: plan.file,
    title: plan.title,
    createdAt: plan.createdAt,
    pinned: plan.pinned,
  };
  return plan.updatedAt !== undefined ? { ...base, updatedAt: plan.updatedAt } : base;
};
const attachmentJson = (entry: NonNullable<StoredPlan['attachments']>[number]) => ({
  id: entry.id,
  filename: entry.filename,
  mime: entry.mime,
  size: entry.size,
  sha256: entry.sha256,
  createdAt: entry.createdAt,
});
const itemOf = ({ plan, raw }: { plan: StoredPlan; raw: string }) => {
  const meta = planMetaJson(plan);
  if (plan.attachments?.length) {
    return fileItem(Buffer.from(raw, 'utf8'), jsonObjectOf({ ...meta, attachments: plan.attachments.map(attachmentJson) }));
  }
  return fileItem(Buffer.from(raw, 'utf8'), jsonObjectOf({ ...meta }));
};
const scopeOf = (key: string) => keyParts(key)[0] ?? '';

export const planDiff = ({ base, local, remote }: { base: ItemBody | null; local: ItemBody | null; remote: ItemBody | null }) =>
  local && remote ? diff3(base ? markdownOf(base) : null, markdownOf(local), markdownOf(remote)) : null;

const merge = (input: MergeInput): MergeResult => {
  const body = planDiff({ base: input.base, local: input.local.item, remote: input.remote.item });
  if (!body) return { type: 'take-remote' };
  if (!body.clean) return { type: 'conflict', regions: body.regions };
  const meta = mergeRecords(input, (item) => item.meta);
  return meta ? { type: 'merged', item: fileItem(Buffer.from(body.text, 'utf8'), meta) } : { type: 'take-remote' };
};

export const createPlansSyncAdapter = ({ projectContextRuntime: store, projectIdentityRuntime: identity }: Pick<AccountSyncServices, 'projectContextRuntime' | 'projectIdentityRuntime'>): SyncAdapter => {
  const titles = new Map<string, string>();
  const apply = async (op: ApplyOp) => {
    const parsedBlobKey = parsePlanKey(op.key);
    if (parsedBlobKey?.attachmentId) {
      const { scope, planId, attachmentId } = parsedBlobKey;
      if (!portableProject(scope)) return entryResult(op, 'unavailable');
      const project = projectsFor(identity, scope)[0];
      if (!project) return entryResult(op, 'unavailable');
      const entry = await store.readPersonalPlan(project, planId).catch(() => null);
      const attachment = entry?.plan.attachments?.find((item) => item.id === attachmentId);
      if (!attachment) return op.type === 'delete'
        ? entryResult(op, 'applied')
        : ({ key: op.key, result: 'deferred', reason: 'Plan attachment must sync first' } as const);
      if (op.type === 'delete') return entryResult(op, 'applied');
      if (op.item.body.length !== attachment.size) {
        return { key: op.key, result: 'deferred', reason: 'Plan attachment size has changed' } as const;
      }
      const ok = await store.importBlob(project, attachment, op.item.body);
      return ok
        ? { key: op.key, result: 'applied' as const, revision: revisionOf(op.item.body) }
        : ({ key: op.key, result: 'deferred', reason: 'Plan attachment bytes do not match the plan' } as const);
    }
    const titled = op.type === 'put' ? planSchema.safeParse(op.item.meta) : null;
    if (titled?.success) titles.set(op.key, titled.data.title);
    const [scope, id, ...extra] = keyParts(op.key);
    if (!scope || !id || extra.length) return entryResult(op, 'invalid');
    if (!portableProject(scope)) return entryResult(op, 'unavailable');
    const project = projectsFor(identity, scope)[0];
    if (!project) return entryResult(op, 'unavailable');
    let value = null;
    if (op.type === 'put') {
      const plan = planSchema.safeParse(op.item.meta);
      const raw = markdownOf(op.item);
      if (!plan.success || op.item.body.length > PLAN_FILE_MAX_BYTES) return entryResult(op, 'invalid');
      value = { plan: plan.data, raw };
      if (revision(itemOf(value)) !== revision(op.item)) return entryResult(op, 'invalid');
      const own = new Set((plan.data.attachments ?? []).map((entry) => entry.id));
      if (!assetReferencesInBody(raw).every((ref) => own.has(ref))) return entryResult(op, 'invalid');
      for (const attachment of plan.data.attachments ?? []) {
        if (!await store.hasBlob(project, attachment.sha256, attachment.mime)) {
          return { key: op.key, result: 'deferred', reason: 'Plan attachment files must sync first' } as const;
        }
      }
    }
    return entryResult(op, await store.importPersonalPlan(project, id, value,
      (existing) => (existing ? revision(itemOf(existing)) : null) === op.expectedRevision,
      () => identity.storageIdOf(project) === scope));
  };
  const adapter: SyncAdapter = {
    ...knowledgeDefaults, namespace: 'plans', upload: idleUpload, scopeOf, merge,
    titleOf: (key) => titles.get(key) ?? keyParts(key).at(-1) ?? key,
    async writeResolution(key, text, expected) {
      const [scope, id, ...extra] = keyParts(key);
      const project = scope && id && !extra.length ? projectsFor(identity, scope)[0] : undefined;
      if (!project || !id) return false;
      try {
        return await store.updatePlan(project, id, { raw: text }, { expectedRaw: expected }) !== null;
      } catch {
        return false;
      }
    },
    async list() {
      const listing: Listing = { scopes: [], items: [] };
      for (const scope of identity.identityIds()) {
        const project = projectsFor(identity, scope)[0];
        const entries = project ? await store.listPersonalPlans(project).catch(() => null) : null;
        await listedScope(listing, scope, () => Promise.resolve(entries),
          ({ plan, stamp }) => {
            titles.set(`${scope}/${plan.id}`, plan.title);
            // SAFETY: plan is a StoredPlan built from typed fields above, so its JSON text is well defined for the fingerprint.
            return stamp ? { id: plan.id, fingerprint: revisionOf(`${stamp}:${canonicalJsonText(planMetaJson(plan))}`) } : null;
          });
        for (const { plan } of entries ?? []) {
          for (const attachment of plan.attachments ?? []) {
            listing.items.push({ key: planAttachmentKeyOf(scope, plan.id, attachment.id), scope, fingerprint: attachment.sha256 });
          }
        }
      }
      return listing;
    },
    async read(key) {
      const parsed = parsePlanKey(key);
      if (parsed?.attachmentId) {
        const project = projectsFor(identity, parsed.scope)[0];
        const entry = project ? await store.readPersonalPlan(project, parsed.planId).catch(() => null) : null;
        const attachment = entry?.plan.attachments?.find((item: { id: string }) => item.id === parsed.attachmentId);
        const bytes = project && attachment ? await store.readAssetBytes(project, attachment.sha256, attachment.mime) : null;
        if (!attachment || !bytes) throw new Error('Personal plan is unavailable');
        return { item: fileItem(bytes), revision: revisionOf(bytes) };
      }
      const [scope, id] = keyParts(key);
      const project = scope && projectsFor(identity, scope)[0];
      const entry = project && id && await store.readPersonalPlan(project, id);
      if (!entry) throw new Error('Personal plan is unavailable');
      return withRevision(itemOf(entry));
    },
    apply: (ops) => applyEntries(ops, apply),
    watch: (markDirty) => watchTogether(markDirty, store.subscribe, identity.subscribe,
      (dirty) => watchFolder(store.projectsDirPath, dirty, async () => JSON.stringify((await adapter.list()).items))),
    snapshot: (dir) => snapshotItems(adapter, dir),
  };
  return adapter;
};
