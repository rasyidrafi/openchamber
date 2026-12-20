import { z } from 'zod';
import { isRecord } from '../shared/object-guards.js';

const blobEntrySchema = z.object({ sha256: z.string(), mime: z.string(), size: z.number() });
const assetManifestSchema = z.object({ blobs: z.record(z.string(), blobEntrySchema).optional() }).passthrough();

export type AssetManifestBlobs = z.infer<typeof assetManifestSchema>['blobs'];

export const blobsOfManifest = (value: z.infer<typeof assetManifestSchema> | null): Map<string, z.infer<typeof blobEntrySchema>> => {
  const out = new Map<string, z.infer<typeof blobEntrySchema>>();
  for (const [key, entry] of Object.entries(value?.blobs ?? {})) {
    const parsed = blobEntrySchema.safeParse(entry);
    if (parsed.success && parsed.data.sha256.toLowerCase() === key.toLowerCase()) out.set(parsed.data.sha256.toLowerCase(), parsed.data);
  }
  return out;
};

export const manifestBlobsRecord = (blobs: Map<string, z.infer<typeof blobEntrySchema>>) => {
  const record: Record<string, z.infer<typeof blobEntrySchema>> = {};
  for (const [sha256, entry] of [...blobs.entries()].sort(([a], [b]) => a.localeCompare(b))) record[sha256] = entry;
  return record;
};

type FsSurface = {
  readdir(dir: string): Promise<string[]>;
  mkdir(dir: string, options: { recursive: true }): Promise<string | undefined>;
  access(file: string): Promise<void>;
  copyFile(from: string, to: string): Promise<void>;
  readFile(file: string, encoding: 'utf8'): Promise<string>;
  writeFile(file: string, data: string, encoding: 'utf8'): Promise<void>;
};

const hasErrorCode = (error: unknown): error is { code?: unknown } => isRecord(error);

export const mergeProjectAssetFiles = async (input: {
  fsPromises: FsSurface;
  path: { join: (...parts: string[]) => string };
  oldStorageDir: string;
  newStorageDir: string;
}): Promise<void> => {
  const { fsPromises, path, oldStorageDir, newStorageDir } = input;
  for (const folder of ['assets', 'note-assets']) {
    const oldDir = path.join(oldStorageDir, folder);
    const newDir = path.join(newStorageDir, folder);
    let names: string[] = [];
    try {
      names = await fsPromises.readdir(oldDir);
    } catch (error) {
      if (hasErrorCode(error) && error.code === 'ENOENT') continue;
      throw error;
    }
    if (names.length === 0) continue;
    await fsPromises.mkdir(newDir, { recursive: true });
    for (const name of names) {
      const to = path.join(newDir, name);
      try {
        await fsPromises.access(to);
      } catch {
        await fsPromises.copyFile(path.join(oldDir, name), to).catch(() => undefined);
      }
    }
    if (folder === 'assets') {
      const readBlobs = async (dir: string): Promise<Map<string, z.infer<typeof blobEntrySchema>>> => {
        try {
          const parsed = assetManifestSchema.safeParse(JSON.parse(await fsPromises.readFile(path.join(dir, 'assets.json'), 'utf8')));
          return parsed.success ? blobsOfManifest(parsed.data) : new Map();
        } catch {
          return new Map();
        }
      };
      const merged = new Map<string, z.infer<typeof blobEntrySchema>>([
        ...await readBlobs(oldDir),
        ...await readBlobs(newDir),
      ]);
      if (merged.size > 0) {
        await fsPromises.writeFile(path.join(newDir, 'assets.json'), JSON.stringify({ version: 2, blobs: manifestBlobsRecord(merged) }, null, 2), 'utf8');
      }
    }
  }
};
