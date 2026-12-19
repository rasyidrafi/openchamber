import { z } from 'zod';
import { asNonEmptyString, isRecord } from '../shared/guards.js';
import { writeJsonAtomic } from '../shared/atomic-json.js';
import type { NoteAsset, ProjectContextDependencies } from './contracts.js';
import { hasErrorCode, isText, NOTE_ASSET_FILE_PATTERN, NOTE_ASSET_ID_PATTERN, NOTE_ASSET_MAX_BYTES, NOTE_ASSET_MAX_COUNT } from './contracts.js';

const noteAssetSchema = z.array(z.object({
  id: z.string(),
  noteId: z.string(),
  filename: z.string(),
  mime: z.string(),
  size: z.number(),
  createdAt: z.number(),
}));

export interface NoteAssetStoreDependencies {
  fsPromises: ProjectContextDependencies['fsPromises'];
  path: ProjectContextDependencies['path'];
  noteAssetsDirFor: (projectId: string) => string;
  readJson: (filePath: string) => Promise<{ missing: true; value: null } | { missing: false; value: unknown }>;
  mutationError: (message: string, status: number) => Error & { status: number };
  createId: () => string;
  withWriteLock: <T>(projectId: string, run: () => Promise<T>) => Promise<T>;
  noteExists: (projectId: string, noteId: string) => Promise<boolean>;
  notify: (projectId: string) => void;
}

const noteAssetsFileSchema = z.object({ noteAssets: z.array(z.unknown()) });

const noteAssetMimeOf = (bytes: Buffer): string | null => {
  if (bytes[0] === 0x89 && bytes[1] === 0x50 && bytes[2] === 0x4e && bytes[3] === 0x47) return 'image/png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'image/jpeg';
  const head = bytes.subarray(0, 12).toString('latin1');
  if (head.startsWith('GIF87a') || head.startsWith('GIF89a')) return 'image/gif';
  if (head.startsWith('RIFF') && head.slice(8, 12) === 'WEBP') return 'image/webp';
  if (head.startsWith('%PDF-')) return 'application/pdf';
  return null;
};

const noteAssetExtensionOf = (mime: string): string | null => (
  mime === 'image/png' ? 'png' : mime === 'image/jpeg' ? 'jpg' : mime === 'image/gif' ? 'gif' : mime === 'image/webp' ? 'webp' : mime === 'application/pdf' ? 'pdf' : null
);

export const createNoteAssetStore = (deps: NoteAssetStoreDependencies) => {
  const { fsPromises, path, noteAssetsDirFor, readJson, mutationError, createId, withWriteLock, noteExists, notify } = deps;
  const writeJson = (filePath: string, value: { version: number; noteAssets: NoteAsset[] }) => writeJsonAtomic(fsPromises, filePath, JSON.stringify(value, null, 2));

  const assetPathFor = (projectId: string, asset: Pick<NoteAsset, 'id' | 'mime'>) => {
    const extension = noteAssetExtensionOf(asset.mime);
    return extension ? path.join(noteAssetsDirFor(projectId), `${asset.id}.${extension}`) : null;
  };

  const readAssets = async (projectId: string) => {
    const stored = await readJson(path.join(noteAssetsDirFor(projectId), 'assets.json'));
    if (stored.missing || !stored.value || !isRecord(stored.value)) return [];
    const parsedFile = noteAssetsFileSchema.safeParse(stored.value);
    const entries: unknown[] = parsedFile.success ? parsedFile.data.noteAssets : [];
    const parsed = noteAssetSchema.safeParse(entries);
    if (!parsed.success) return [];
    return parsed.data.filter((asset) => NOTE_ASSET_ID_PATTERN.test(asset.id) && NOTE_ASSET_FILE_PATTERN.test(asset.filename) && noteAssetExtensionOf(asset.mime) !== null);
  };

  const writeAssets = async (projectId: string, assets: NoteAsset[]) => {
    const dir = noteAssetsDirFor(projectId);
    await fsPromises.mkdir(dir, { recursive: true });
    await writeJson(path.join(dir, 'assets.json'), { version: 1, noteAssets: assets });
  };

  const removeAssetFiles = async (projectId: string, assets: NoteAsset[]) => {
    for (const asset of assets) {
      const filePath = assetPathFor(projectId, asset);
      if (!filePath) continue;
      await fsPromises.rm(filePath, { force: true }).catch(() => undefined);
    }
  };

  const saveNoteAsset = async (projectId: string, noteId: string, value: { filename?: unknown; mimeType?: unknown; dataUrl?: unknown }) => {
    const noteIdValue = asNonEmptyString(noteId);
    if (!noteIdValue) throw mutationError('noteId is required', 400);
    const filename = asNonEmptyString(value?.filename);
    if (!filename) throw mutationError('filename is required', 400);
    const declaredMime = asNonEmptyString(value?.mimeType)?.toLowerCase().split(';', 1)[0]?.trim() ?? '';
    const dataUrl = isText(value?.dataUrl) ? value.dataUrl : '';
    const match = /^data:([^;,]+);base64,([\s\S]*)$/i.exec(dataUrl);
    if (!match?.[2]) throw mutationError('dataUrl must be a base64 data URL', 400);
    const bytes = Buffer.from(match[2].replace(/\s+/g, ''), 'base64');
    if (bytes.length === 0) throw mutationError('File is empty', 400);
    if (bytes.length > NOTE_ASSET_MAX_BYTES) throw mutationError(`File exceeds the ${NOTE_ASSET_MAX_BYTES / 1024 / 1024} MB limit`, 413);
    const mime = noteAssetMimeOf(bytes);
    if (!mime) throw mutationError('Only PNG, JPEG, GIF, WebP images and PDF files can be attached', 400);
    if (declaredMime && declaredMime !== mime && !(declaredMime === 'image/jpg' && mime === 'image/jpeg')) {
      throw mutationError('File contents do not match the declared type', 400);
    }
    const extension = noteAssetExtensionOf(mime);
    if (!extension) throw mutationError('Only PNG, JPEG, GIF, WebP images and PDF files can be attached', 400);

    return withWriteLock(projectId, async () => {
      if (!await noteExists(projectId, noteIdValue)) throw mutationError('Note not found', 404);
      const assets = await readAssets(projectId);
      if (assets.length >= NOTE_ASSET_MAX_COUNT) {
        throw mutationError(`A project can hold at most ${NOTE_ASSET_MAX_COUNT} note attachments`, 400);
      }
      let id = createId().replace(/[^A-Za-z0-9_-]/g, '-');
      while (!NOTE_ASSET_ID_PATTERN.test(id) || assets.some((asset) => asset.id === id)) {
        id = createId().replace(/[^A-Za-z0-9_-]/g, '-');
      }
      const asset: NoteAsset = { id, noteId: noteIdValue, filename: filename.slice(0, 1024), mime, size: bytes.length, createdAt: Date.now() };
      const dir = noteAssetsDirFor(projectId);
      await fsPromises.mkdir(dir, { recursive: true });
      await fsPromises.writeFile(path.join(dir, `${id}.${extension}`), bytes);
      try {
        await writeAssets(projectId, [...assets, asset]);
      } catch (error) {
        await fsPromises.rm(path.join(dir, `${id}.${extension}`), { force: true }).catch(() => undefined);
        throw error;
      }
      notify(projectId);
      return asset;
    });
  };

  const readNoteAsset = async (projectId: string, assetId: string) => {
    const id = asNonEmptyString(assetId);
    if (!id || !NOTE_ASSET_ID_PATTERN.test(id)) return null;
    const assets = await readAssets(projectId);
    const asset = assets.find((entry) => entry.id === id);
    if (!asset) return null;
    const filePath = assetPathFor(projectId, asset);
    if (!filePath) return null;
    try {
      const data = await fsPromises.readFile(filePath);
      return { ...asset, data };
    } catch (error) {
      if (hasErrorCode(error) && error.code === 'ENOENT') return null;
      throw error;
    }
  };

  const removeAssetsForNote = async (projectId: string, noteId: string) => {
    const assets = await readAssets(projectId);
    const removed = assets.filter((asset) => asset.noteId === noteId);
    if (removed.length === 0) return;
    await writeAssets(projectId, assets.filter((asset) => asset.noteId !== noteId));
    await removeAssetFiles(projectId, removed);
  };

  return { saveNoteAsset, readNoteAsset, removeAssetsForNote };
};
