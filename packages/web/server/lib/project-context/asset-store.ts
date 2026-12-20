import { createHash } from 'node:crypto';
import { z } from 'zod';
import { asNonEmptyString, isRecord } from '../shared/guards.js';
import { writeJsonAtomic } from '../shared/atomic-json.js';
import type { ProjectContextDependencies, StoredAttachment } from './contracts.js';
import {
  ASSET_ID_PATTERN, ASSET_MAX_BYTES, ASSET_MAX_COUNT, ASSET_MIME_EXTENSIONS, ASSET_SHA256_PATTERN,
  ASSET_UPLOAD_MAX_PER_OWNER, hasErrorCode, type AssetMime,
} from './contracts.js';
import { assetReferencesInBody, sanitizeAttachmentFilename } from './stored-inputs.js';

export type AssetOwnerKind = 'note' | 'plan';

export interface LegacyNoteAsset {
  id: string;
  noteId: string;
  filename: string;
  mime: string;
  size: number;
  createdAt: number;
}

export interface AssetStoreDependencies {
  fsPromises: ProjectContextDependencies['fsPromises'];
  path: ProjectContextDependencies['path'];
  assetsDirFor: (projectId: string) => string;
  noteAssetsDirFor: (projectId: string) => string;
  readJson: (filePath: string) => Promise<{ missing: true; value: null } | { missing: false; value: unknown }>;
  mutationError: (message: string, status: number) => Error & { status: number };
  createId: () => string;
  withWriteLock: <T>(projectId: string, run: () => Promise<T>) => Promise<T>;
  loadContext: (projectId: string) => Promise<{
    notes: { id: string; body: string; attachments?: StoredAttachment[] }[];
    plans: { id: string; file: string; shared?: boolean; attachments?: StoredAttachment[] }[];
  }>;
  readPlanRaw: (projectId: string, planId: string) => Promise<string | null>;
  writeNoteAttachments: (projectId: string, noteId: string, attachments: StoredAttachment[] | undefined) => Promise<void>;
  writePlanAttachments: (projectId: string, planId: string, attachments: StoredAttachment[] | undefined) => Promise<void>;
  notify: (projectId: string) => void;
}

export interface BlobEntry { sha256: string; mime: string; size: number }

const blobEntrySchema = z.object({ sha256: z.string(), mime: z.string(), size: z.number() });
const legacyAssetSchema = z.object({
  id: z.string(), noteId: z.string(), filename: z.string(), mime: z.string(), size: z.number(), createdAt: z.number(),
});

const assetManifestSchema = z.object({
  version: z.number().optional(),
  blobs: z.record(z.string(), z.unknown()).optional(),
}).passthrough();
const legacyManifestSchema = z.object({
  noteAssets: z.array(z.unknown()).optional(),
}).passthrough();

export const sha256Of = (bytes: Buffer | Uint8Array): string => createHash('sha256').update(bytes).digest('hex');

export const assetMimeOf = (bytes: Buffer): string | null => {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  const head = bytes.subarray(0, 12).toString('latin1');
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
  if (head.startsWith('%PDF-')) return 'application/pdf';
  return null;
};


export const createAssetStore = (deps: AssetStoreDependencies) => {
  const { fsPromises, path, assetsDirFor, noteAssetsDirFor, readJson, mutationError, createId, withWriteLock, loadContext, readPlanRaw, writeNoteAttachments, writePlanAttachments, notify } = deps;
  const blobPathFor = (projectId: string, entry: Pick<BlobEntry, 'sha256' | 'mime'>) => {
    // SAFETY: mime is validated against ASSET_MIME_EXTENSIONS before any BlobEntry is stored; an unknown mime yields undefined here and null below.
    const extension = ASSET_MIME_EXTENSIONS[entry.mime as AssetMime];
    return extension ? path.join(assetsDirFor(projectId), `${entry.sha256}.${extension}`) : null;
  };

  const parseBlobEntry = (value: z.input<typeof blobEntrySchema>): BlobEntry | null => {
    const parsed = blobEntrySchema.safeParse(value);
    if (!parsed.success) return null;
    const { sha256, mime, size } = parsed.data;
    if (!ASSET_SHA256_PATTERN.test(sha256) || !(mime in ASSET_MIME_EXTENSIONS)) return null;
    if (!Number.isFinite(size) || size < 0) return null;
    return { sha256: sha256.toLowerCase(), mime, size: Math.trunc(size) };
  };

  const manifestPathForDir = (dir: string) => path.join(dir, 'assets.json');
  const readManifestForDir = async (dir: string): Promise<Map<string, BlobEntry>> => {
    const stored = await readJson(manifestPathForDir(dir));
    const blobs = new Map<string, BlobEntry>();
    if (stored.missing || !stored.value) return blobs;
    const manifest = assetManifestSchema.safeParse(stored.value).data ?? null;
    if (!manifest) return blobs;
    for (const [key, entry] of Object.entries(manifest.blobs ?? {})) {
      // SAFETY: manifest entries come from the on-disk assets.json parsed by assetManifestSchema above; parseBlobEntry re-validates every field with blobEntrySchema before use.
      const parsed = parseBlobEntry(entry as z.input<typeof blobEntrySchema>);
      if (parsed && parsed.sha256 === key.toLowerCase()) blobs.set(parsed.sha256, parsed);
    }
    return blobs;
  };
  const writeManifestForDir = async (dir: string, blobs: Map<string, BlobEntry>) => {
    await fsPromises.mkdir(dir, { recursive: true });
    const record: Record<string, BlobEntry> = {};
    for (const [sha256, entry] of [...blobs.entries()].sort(([a], [b]) => a.localeCompare(b))) record[sha256] = entry;
    await writeJsonAtomic(fsPromises, manifestPathForDir(dir), JSON.stringify({ version: 2, blobs: record }, null, 2));
  };
  const readManifest = (projectId: string): Promise<Map<string, BlobEntry>> => readManifestForDir(assetsDirFor(projectId));
  const writeManifest = (projectId: string, blobs: Map<string, BlobEntry>): Promise<void> => writeManifestForDir(assetsDirFor(projectId), blobs);

  const readLegacyAssets = async (projectId: string): Promise<LegacyNoteAsset[]> => {
    const stored = await readJson(path.join(noteAssetsDirFor(projectId), 'assets.json'));
    if (stored.missing || !stored.value) return [];
    const legacyManifest = legacyManifestSchema.safeParse(stored.value).data;
    const entries = legacyManifest?.noteAssets ?? [];
    const result: LegacyNoteAsset[] = [];
    const seen = new Set<string>();
    for (const entry of entries) {
      if (!isRecord(entry)) continue;
      const parsed = legacyAssetSchema.safeParse(entry);
      if (!parsed.success) continue;
      const asset = parsed.data;
      if (!ASSET_ID_PATTERN.test(asset.id) || seen.has(asset.id)) continue;
      const filename = sanitizeAttachmentFilename(asset.filename);
      if (!filename || !(asset.mime in ASSET_MIME_EXTENSIONS)) continue;
      seen.add(asset.id);
      result.push({ ...asset, filename });
    }
    return result;
  };

  const legacyFilePathFor = (projectId: string, asset: LegacyNoteAsset) => {
    // SAFETY: legacy assets are filtered against ASSET_MIME_EXTENSIONS in readLegacyAssets before this path is built.
    const extension = ASSET_MIME_EXTENSIONS[asset.mime as AssetMime];
    return extension ? path.join(noteAssetsDirFor(projectId), `${asset.id}.${extension}`) : null;
  };

  const referencedSets = async (projectId: string) => {
    const context = await loadContext(projectId);
    const referenced = new Set<string>();
    const missingOwners = new Set<string>();
    for (const note of context.notes) {
      const own = new Set((note.attachments ?? []).map((entry) => entry.id));
      for (const attachment of note.attachments ?? []) referenced.add(attachment.sha256);
      for (const id of assetReferencesInBody(note.body)) {
        if (!own.has(id)) missingOwners.add(`note:${note.id}:${id}`);
      }
    }
    for (const plan of context.plans) {
      if (plan.shared) continue;
      const own = new Set((plan.attachments ?? []).map((entry) => entry.id));
      for (const attachment of plan.attachments ?? []) referenced.add(attachment.sha256);
      const raw = await readPlanRaw(projectId, plan.id).catch(() => null);
      if (raw !== null) {
        for (const id of assetReferencesInBody(raw)) {
          if (!own.has(id)) missingOwners.add(`plan:${plan.id}:${id}`);
        }
      }
    }
    return { referenced, missingOwners, context };
  };

  const collectGarbageLocked = async (projectId: string) => {
    const { referenced } = await referencedSets(projectId);
    const dir = assetsDirFor(projectId);
    const manifest = await readManifest(projectId);
    const kept = new Map<string, BlobEntry>();
    for (const sha256 of referenced) {
      const entry = manifest.get(sha256);
      if (entry) kept.set(sha256, entry);
    }
    let names: string[] = [];
    try {
      names = await fsPromises.readdir(dir);
    } catch (error) {
      if (!(hasErrorCode(error) && error.code === 'ENOENT')) throw error;
    }
    for (const name of names) {
      const dot = name.lastIndexOf('.');
      if (dot <= 0) continue;
      const stem = name.slice(0, dot).toLowerCase();
      if (!ASSET_SHA256_PATTERN.test(stem) || referenced.has(stem)) continue;
      await fsPromises.rm(path.join(dir, name), { force: true }).catch(() => undefined);
    }
    await writeManifest(projectId, kept);
    return kept;
  };

  const sweepOrphans = async (projectId: string) => withWriteLock(projectId, () => collectGarbageLocked(projectId));

  const backfillLegacyLocked = async (projectId: string) => {
    const legacy = await readLegacyAssets(projectId);
    if (legacy.length === 0) return;
    const context = await loadContext(projectId);
    const noteIds = new Set(context.notes.map((note) => note.id));
    const manifest = await readManifest(projectId);
    const byNote = new Map<string, StoredAttachment[]>();
    const fileTasks: { from: string; to: string; entry: BlobEntry }[] = [];
    for (const asset of legacy) {
      if (!noteIds.has(asset.noteId)) continue;
      const note = context.notes.find((entry) => entry.id === asset.noteId);
      const inBody = note ? assetReferencesInBody(note.body).includes(asset.id) : false;
      const existing = note?.attachments?.find((entry) => entry.id === asset.id);
      if (!inBody && !existing) continue;
      const from = legacyFilePathFor(projectId, asset);
      if (!from) continue;
      let bytes: Buffer;
      try {
        bytes = await fsPromises.readFile(from);
      } catch (error) {
        if (hasErrorCode(error) && error.code === 'ENOENT') continue;
        throw error;
      }
      const sha256 = sha256Of(bytes);
      const entry: BlobEntry = { sha256, mime: asset.mime, size: bytes.length };
      const to = blobPathFor(projectId, entry);
      if (!to) continue;
      fileTasks.push({ from, to, entry });
      manifest.set(sha256, entry);
      const list = byNote.get(asset.noteId) ?? [...(note?.attachments ?? [])];
      if (!list.some((item) => item.id === asset.id)) {
        list.push({ id: asset.id, filename: asset.filename, mime: asset.mime, size: bytes.length, sha256, createdAt: asset.createdAt });
      }
      byNote.set(asset.noteId, list);
    }
    if (fileTasks.length === 0) return;
    const dir = assetsDirFor(projectId);
    await fsPromises.mkdir(dir, { recursive: true });
    for (const task of fileTasks) {
      const exists = await fsPromises.access(task.to).then(() => true, () => false);
      if (!exists) {
        const tmp = `${task.to}.tmp-${createId().replace(/[^A-Za-z0-9_-]/g, '-')}`;
        try {
          await fsPromises.copyFile(task.from, tmp);
          await fsPromises.rename(tmp, task.to);
        } catch (error) {
          await fsPromises.rm(tmp, { force: true }).catch(() => undefined);
          if (!(hasErrorCode(error) && error.code === 'ENOENT')) throw error;
        }
      }
    }
    await writeManifest(projectId, manifest);
    for (const [noteId, attachments] of byNote) {
      await writeNoteAttachments(projectId, noteId, attachments.length ? attachments : undefined);
    }
  };

  const migrateLegacyAssets = async (projectId: string) => withWriteLock(projectId, async () => {
    await backfillLegacyLocked(projectId);
    await collectGarbageLocked(projectId);
  });

  const ownerOf = async (projectId: string, kind: AssetOwnerKind, ownerId: string) => {
    const context = await loadContext(projectId);
    if (kind === 'note') return context.notes.find((note) => note.id === ownerId) ?? null;
    const plan = context.plans.find((entry) => entry.id === ownerId) ?? null;
    if (!plan || plan.shared) return null;
    return plan;
  };

  const saveAsset = async (
    projectId: string,
    kind: AssetOwnerKind,
    ownerId: string,
    value: { filename?: string; mimeType?: string; bytes?: Buffer | Uint8Array; dataUrl?: string },
  ) => withWriteLock(projectId, async () => {
    const idValue = asNonEmptyString(ownerId);
    if (!idValue) throw mutationError('owner id is required', 400);
    const filename = value.filename ? sanitizeAttachmentFilename(value.filename) : '';
    if (!filename) throw mutationError('filename is required', 400);
    const declaredMime = value.mimeType ? value.mimeType.toLowerCase().split(';', 1)[0]?.trim() ?? '' : '';
    let bytes: Buffer;
    if (value.bytes) {
      bytes = Buffer.isBuffer(value.bytes) ? value.bytes : Buffer.from(value.bytes);
    } else {
      const dataUrl = value.dataUrl ?? '';
      const match = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(dataUrl);
      if (!match?.[2]) throw mutationError('dataUrl must be a base64 data URL', 400);
      bytes = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    }
    if (bytes.length === 0) throw mutationError('File is empty', 400);
    if (bytes.length > ASSET_MAX_BYTES) throw mutationError(`File exceeds the ${ASSET_MAX_BYTES / 1024 / 1024} MB limit`, 413);
    const mime = assetMimeOf(bytes);
    if (!mime) throw mutationError('Only PNG, JPEG, GIF, WebP images and PDF files can be attached', 400);
    if (declaredMime && declaredMime !== mime && !(declaredMime === 'image/jpg' && mime === 'image/jpeg')) {
      throw mutationError('File contents do not match the declared type', 400);
    }
    const owner = await ownerOf(projectId, kind, idValue);
    if (!owner) throw mutationError(kind === 'note' ? 'Note not found' : 'Plan not found', 404);
    const currentAttachments = owner.attachments ?? [];
    if (currentAttachments.length >= ASSET_UPLOAD_MAX_PER_OWNER) {
      throw mutationError(`An ${kind} can hold at most ${ASSET_UPLOAD_MAX_PER_OWNER} attachments`, 400);
    }
    const all = await referencedSets(projectId);
    const totalBlobs = new Set<string>([...all.referenced]);
    const sha256 = sha256Of(bytes);
    if (!totalBlobs.has(sha256) && totalBlobs.size >= ASSET_MAX_COUNT) {
      throw mutationError(`A project can hold at most ${ASSET_MAX_COUNT} attachments`, 400);
    }
    let id = createId().replace(/[^A-Za-z0-9_-]/g, '-');
    while (!ASSET_ID_PATTERN.test(id) || [...all.context.notes, ...all.context.plans].some((entry) => (entry.attachments ?? []).some((item) => item.id === id))) {
      id = createId().replace(/[^A-Za-z0-9_-]/g, '-');
    }
    const attachment: StoredAttachment = { id, filename, mime, size: bytes.length, sha256, createdAt: Date.now() };
    const entry: BlobEntry = { sha256, mime, size: bytes.length };
    const dir = assetsDirFor(projectId);
    await fsPromises.mkdir(dir, { recursive: true });
    const blobPath = blobPathFor(projectId, entry);
    if (!blobPath) throw mutationError('Only PNG, JPEG, GIF, WebP images and PDF files can be attached', 400);
    const exists = await fsPromises.access(blobPath).then(() => true, () => false);
    let wroteBlob = false;
    if (!exists) {
      const tmp = `${blobPath}.tmp-${id}`;
      try {
        await fsPromises.writeFile(tmp, bytes, { flag: 'wx' });
        await fsPromises.rename(tmp, blobPath);
        wroteBlob = true;
      } catch (error) {
        await fsPromises.rm(tmp, { force: true }).catch(() => undefined);
        throw error;
      }
    }
    const manifest = await readManifest(projectId);
    const hadEntry = manifest.has(sha256);
    manifest.set(sha256, entry);
    try {
      await writeManifest(projectId, manifest);
      const next = [...currentAttachments, attachment];
      if (kind === 'note') await writeNoteAttachments(projectId, idValue, next);
      else await writePlanAttachments(projectId, idValue, next);
    } catch (error) {
      if (wroteBlob && !hadEntry) {
        const stillReferenced = (await referencedSets(projectId).catch(() => null))?.referenced.has(sha256) ?? false;
        if (!stillReferenced) await fsPromises.rm(blobPath, { force: true }).catch(() => undefined);
      }
      throw error;
    }
    notify(projectId);
    return attachment;
  });

  const resolveAttachment = async (projectId: string, attachmentId: string) => {
    const id = asNonEmptyString(attachmentId);
    if (!id || !ASSET_ID_PATTERN.test(id)) return null;
    const context = await loadContext(projectId);
    const owners: { kind: AssetOwnerKind; ownerId: string; attachment: StoredAttachment }[] = [];
    for (const note of context.notes) {
      const found = (note.attachments ?? []).find((entry) => entry.id === id);
      if (found) owners.push({ kind: 'note', ownerId: note.id, attachment: found });
    }
    for (const plan of context.plans) {
      if (plan.shared) continue;
      const found = (plan.attachments ?? []).find((entry) => entry.id === id);
      if (found) owners.push({ kind: 'plan', ownerId: plan.id, attachment: found });
    }
    if (owners.length === 0) return null;
    const first = owners[0];
    return first ?? null;
  };

  const readAsset = async (projectId: string, attachmentId: string) => {
    const resolved = await resolveAttachment(projectId, attachmentId);
    if (!resolved) return null;
    const blobPath = blobPathFor(projectId, resolved.attachment);
    if (!blobPath) return null;
    try {
      const data = await fsPromises.readFile(blobPath);
      return { ...resolved.attachment, data, kind: resolved.kind, ownerId: resolved.ownerId };
    } catch (error) {
      if (hasErrorCode(error) && error.code === 'ENOENT') return null;
      throw error;
    }
  };

  const readAssetBytes = async (projectId: string, sha256: string, mime: string) => {
    const blobPath = blobPathFor(projectId, { sha256: sha256.toLowerCase(), mime });
    if (!blobPath) return null;
    try {
      return await fsPromises.readFile(blobPath);
    } catch (error) {
      if (hasErrorCode(error) && error.code === 'ENOENT') return null;
      throw error;
    }
  };

  const hasBlob = async (projectId: string, sha256: string, mime: string) => {
    const blobPath = blobPathFor(projectId, { sha256: sha256.toLowerCase(), mime });
    if (!blobPath) return false;
    return fsPromises.access(blobPath).then(() => true, () => false);
  };

  const importBlob = async (projectId: string, attachment: StoredAttachment, bytes: Uint8Array) => withWriteLock(projectId, async () => {
    const mime = attachment.mime;
    if (!(mime in ASSET_MIME_EXTENSIONS)) return false;
    const sha256 = sha256Of(Buffer.from(bytes));
    if (sha256 !== attachment.sha256.toLowerCase()) return false;
    if (bytes.length !== attachment.size) return false;
    const dir = assetsDirFor(projectId);
    await fsPromises.mkdir(dir, { recursive: true });
    const entry: BlobEntry = { sha256, mime, size: bytes.length };
    const blobPath = blobPathFor(projectId, entry);
    if (!blobPath) return false;
    const exists = await fsPromises.access(blobPath).then(() => true, () => false);
    if (!exists) {
      const tmp = `${blobPath}.tmp-${createId().replace(/[^A-Za-z0-9_-]/g, '-')}`;
      try {
        await fsPromises.writeFile(tmp, Buffer.from(bytes), { flag: 'wx' });
        await fsPromises.rename(tmp, blobPath);
      } catch (error) {
        await fsPromises.rm(tmp, { force: true }).catch(() => undefined);
        throw error;
      }
    }
    const manifest = await readManifest(projectId);
    manifest.set(sha256, entry);
    await writeManifest(projectId, manifest);
    return true;
  });

  const collectGarbage = async (projectId: string) => withWriteLock(projectId, () => collectGarbageLocked(projectId));

  const copyAssetDirs = async (fromDir: string, toDir: string) => {
    for (const folder of ['assets', 'note-assets']) {
      const source = path.join(fromDir, folder);
      const target = path.join(toDir, folder);
      let names: string[] = [];
      try {
        names = await fsPromises.readdir(source);
      } catch (error) {
        if (hasErrorCode(error) && error.code === 'ENOENT') continue;
        throw error;
      }
      if (names.length === 0) continue;
      await fsPromises.mkdir(target, { recursive: true });
      for (const name of names) {
        if (folder === 'assets' && name === 'assets.json') continue;
        const to = path.join(target, name);
        try {
          await fsPromises.access(to);
        } catch {
          try {
            await fsPromises.copyFile(path.join(source, name), to);
          } catch (copyError) {
            if (!(hasErrorCode(copyError) && copyError.code === 'ENOENT')) throw copyError;
          }
        }
      }
      if (folder === 'assets') {
        const sourceManifest = await readManifestForDir(source);
        if (sourceManifest.size > 0) {
          const targetManifest = await readManifestForDir(target);
          for (const [sha256, entry] of sourceManifest) {
            if (!targetManifest.has(sha256)) targetManifest.set(sha256, entry);
          }
          await writeManifestForDir(target, targetManifest);
        }
      }
    }
  };

  return {
    saveAsset,
    readAsset,
    readAssetBytes,
    hasBlob,
    importBlob,
    resolveAttachment,
    sweepOrphans,
    collectGarbage,
    migrateLegacyAssets,
    referencedSets,
    collectGarbageLocked,
    backfillLegacyLocked,
    copyAssetDirs,
    blobPathFor,
  };
};

export type AssetStore = ReturnType<typeof createAssetStore>;
