import crypto from 'node:crypto';
import { constants } from 'node:fs';
import fs from 'node:fs/promises';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { crc32, inflateSync } from 'node:zlib';
import { z } from 'zod';
import { isRecord } from '../shared/guards.js';
import { createProviderLogoStorage, PROVIDER_LOGO_MAX_BYTES } from '../appearance/provider-logo-routes.js';
import { sniffImageType } from '../appearance/theme-assets.js';
import { areRemoteMachinesBlocked, type EnterprisePolicyOptions } from '../enterprise-mode.js';
import { hiddenModelRefs } from '../settings/model-visibility.js';
import { customProviderIcon, customProviderIconsSchema, customProviderLogosSchema, CUSTOM_PROVIDER_ICONS_MAX } from '../settings/provider-appearance-settings.js';
import { HIDDEN_MODELS_MAX, type SettingsDocument } from '../settings/settings-helpers.js';
import type { createSettingsRuntime } from '../settings/settings-runtime.js';
import { SyncError, type Adapter, type Item, type Write } from './contract.js';

type Options = {
  settings: Pick<ReturnType<typeof createSettingsRuntime>, 'readSettingsFromDisk' | 'persistResolvedSettings'>;
  openchamberDataDir: string;
  enterprisePolicy?: EnterprisePolicyOptions;
};

const providerId = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,127}$/);
const modelId = z.string().max(256).regex(/^[A-Za-z0-9][A-Za-z0-9._:+@-]*(?:\/[A-Za-z0-9][A-Za-z0-9._:+@-]*)*$/);
export const visibilityFields = z.strictObject({ hidden: z.boolean() });
const rasterMime = z.enum(['image/png', 'image/jpeg', 'image/webp']);
export const logoSummary = z.strictObject({
  icon: customProviderIcon.optional(),
  image: z.strictObject({ mime: rasterMime, digest: z.string().regex(/^[a-f0-9]{64}$/) }).optional(),
});
export const logoFields = z.strictObject({
  icon: customProviderIcon.optional(),
  image: z.strictObject({
    mime: rasterMime,
    base64: z.string().min(4).max(Math.ceil(PROVIDER_LOGO_MAX_BYTES / 3) * 4),
  }).refine(({ mime, base64 }) => {
    const bytes = Buffer.from(base64, 'base64');
    return bytes.toString('base64') === base64 && rasterMatches(mime, bytes);
  }).optional(),
});

const readAppearance = (settings: SettingsDocument) => ({
  icons: new Map(Object.entries(customProviderIconsSchema.parse(settings.customProviderIcons ?? {}))),
  logos: new Map(Object.entries(customProviderLogosSchema.parse(settings.customProviderLogos ?? {}))),
});

const visibilityItem = (id: string, hidden: boolean): Item => ({ id, fields: { hidden } });

function assertBefore(current: Item | null, before: Item | null) {
  if (!isDeepStrictEqual(current, before)) throw new SyncError('conflict');
}

const pngColorFormats = new Map([
  [0, { channels: 1, depths: [1, 2, 4, 8, 16] }], [2, { channels: 3, depths: [8, 16] }],
  [3, { channels: 1, depths: [1, 2, 4, 8] }], [4, { channels: 2, depths: [8, 16] }],
  [6, { channels: 4, depths: [8, 16] }],
]);
const adam7 = [[0, 0, 8, 8], [4, 0, 8, 8], [0, 4, 4, 8], [2, 0, 4, 4], [0, 2, 2, 4], [1, 0, 2, 2], [0, 1, 1, 2]] as const;
const MAX_PNG_SCANLINE_BYTES = 16 * 1024 * 1024;

function validPng(bytes: Buffer) {
  if (bytes.length < 57 || bytes.readUInt32BE(8) !== 13 || bytes.toString('ascii', 12, 16) !== 'IHDR') return false;
  const width = bytes.readUInt32BE(16);
  const height = bytes.readUInt32BE(20);
  const depth = bytes.readUInt8(24);
  const colorType = bytes.readUInt8(25);
  const format = pngColorFormats.get(colorType);
  const interlace = bytes.readUInt8(28);
  if (!width || !height || !format?.depths.includes(depth) || bytes.readUInt8(26) || bytes.readUInt8(27) || interlace > 1) return false;
  const passes = (interlace ? adam7 : [[0, 0, 1, 1]] as const).map(([x, y, dx, dy]) => {
    const columns = Math.ceil((width - x) / dx);
    const rows = Math.ceil((height - y) / dy);
    return columns > 0 && rows > 0 ? { rows, stride: 1 + Math.ceil(columns * format.channels * depth / 8) } : { rows: 0, stride: 0 };
  });
  const expected = passes.reduce((total, { rows, stride }) => total + rows * stride, 0);
  if (expected > MAX_PNG_SCANLINE_BYTES) return false;

  const data: Buffer[] = [];
  let seenPalette = false;
  let seenData = false;
  let closedData = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const end = offset + 8 + bytes.readUInt32BE(offset);
    if (end + 4 > bytes.length || crc32(bytes.subarray(offset + 4, end)) !== bytes.readUInt32BE(end)) return false;
    const type = bytes.toString('latin1', offset + 4, offset + 8);
    if (type === 'PLTE') {
      const entries = (end - offset - 8) / 3;
      if (seenPalette || seenData || colorType === 0 || colorType === 4) return false;
      if (!Number.isInteger(entries) || entries < 1 || entries > (colorType === 3 ? 2 ** depth : 256)) return false;
      seenPalette = true;
    } else if (type === 'IDAT') {
      if (closedData || (colorType === 3 && !seenPalette)) return false;
      seenData = true;
      if (end > offset + 8) data.push(bytes.subarray(offset + 8, end));
    } else if (type === 'IEND') {
      if (end !== offset + 8 || end + 4 !== bytes.length || !data.length) return false;
      try {
        const compressed = Buffer.concat(data);
        const result: unknown = inflateSync(compressed, { info: true, maxOutputLength: expected });
        if (!isRecord(result)) return false;
        const { buffer, engine } = result;
        if (!Buffer.isBuffer(buffer) || buffer.length !== expected || !isRecord(engine) || engine.bytesWritten !== compressed.length) return false;
        let line = 0;
        for (const { rows, stride } of passes) {
          for (let row = 0; row < rows; row++, line += stride) if (buffer.readUInt8(line) > 4) return false;
        }
        return true;
      } catch { return false; }
    } else {
      if (type === 'IHDR' ? offset !== 8 : !/^[a-z][A-Za-z]{3}$/.test(type)) return false;
      closedData ||= seenData;
    }
    offset = end + 4;
  }
  return false;
}

function rasterMatches(mime: string, bytes: Buffer) {
  if (bytes.length > PROVIDER_LOGO_MAX_BYTES || sniffImageType(bytes) !== mime) return false;
  if (mime === 'image/png') return validPng(bytes);
  if (mime === 'image/jpeg') return bytes.length > 4 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9;
  return mime === 'image/webp' && bytes.length >= 20 && bytes.readUInt32LE(4) === bytes.length - 8
    && ['VP8 ', 'VP8L', 'VP8X'].includes(bytes.toString('ascii', 12, 16));
}

async function readBoundedLogo(filePath: string): Promise<Buffer> {
  const entry = await fs.lstat(filePath);
  if (!entry.isFile()) throw new SyncError('unavailable');
  const handle = await fs.open(filePath, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK);
  try {
    const stat = await handle.stat();
    if (stat.dev !== entry.dev || stat.ino !== entry.ino) throw new SyncError('unavailable');
    if (!stat.isFile() || stat.size > PROVIDER_LOGO_MAX_BYTES) throw new SyncError('unsupported');
    const buffer = Buffer.alloc(stat.size + 1);
    let offset = 0;
    while (offset < buffer.length) {
      const { bytesRead } = await handle.read(buffer, offset, buffer.length - offset, offset);
      if (!bytesRead) break;
      offset += bytesRead;
    }
    if (offset !== stat.size) throw new SyncError('unavailable');
    return buffer.subarray(0, offset);
  } finally {
    await handle.close();
  }
}

export function createPresentationAdapter({ settings, openchamberDataDir, enterprisePolicy }: Options): Adapter {
  const strict = { strictProfile: true };
  const storage = createProviderLogoStorage({ fsPromises: fs, path, crypto, openchamberDataDir, persistResolvedSettings: settings.persistResolvedSettings });
  const checkPolicy = () => {
    if (areRemoteMachinesBlocked(enterprisePolicy)) throw new SyncError('forbidden');
  };
  const load = () => settings.readSettingsFromDisk(strict);

  async function logoItem(id: string, appearance: ReturnType<typeof readAppearance>, includeBytes = false): Promise<Item | null> {
    const icon = appearance.icons.get(id);
    const logo = appearance.logos.get(id);
    if (!icon && !logo) return null;
    const fields: Item['fields'] = icon ? { icon } : {};
    if (!logo) return { id, fields };
    if (logo.mime === 'image/svg+xml') return { id, fields, blocked: 'unsupported' };
    try {
      const bytes = await storage.read(id, logo, readBoundedLogo);
      if (!rasterMatches(logo.mime, bytes)) return { id, fields, blocked: 'unsupported' };
      const data = includeBytes ? { base64: bytes.toString('base64') } : { digest: crypto.createHash('sha256').update(bytes).digest('hex') };
      return { id, fields: { ...fields, image: { mime: logo.mime, ...data } } };
    } catch (error) {
      if (error instanceof SyncError && error.code === 'unsupported') return { id, fields, blocked: 'unsupported' };
      return { id, fields, blocked: 'unavailable' };
    }
  }

  async function writeLogo({ id, before, fields }: Write): Promise<Item> {
    const parsed = logoFields.safeParse(fields);
    if (!providerId.safeParse(id).success || !parsed.success) throw new SyncError('invalid');
    const { icon, image } = parsed.data;
    if (!icon && !image) throw new SyncError('invalid');
    const bytes = image ? Buffer.from(image.base64, 'base64') : null;
    const appearance = readAppearance(await load());
    const current = await logoItem(id, appearance);
    assertBefore(current, before);
    if (current?.blocked) throw new SyncError('conflict');

    const update = (document: SettingsDocument) => {
      checkPolicy();
      const next = readAppearance(document);
      if (next.icons.get(id) !== appearance.icons.get(id) || !isDeepStrictEqual(next.logos.get(id), appearance.logos.get(id))) throw new SyncError('conflict');
      if (image && !next.logos.has(id) && next.logos.size >= CUSTOM_PROVIDER_ICONS_MAX) throw new SyncError('invalid');
      if (!icon) return {};
      next.icons.set(id, icon);
      if (next.icons.size > CUSTOM_PROVIDER_ICONS_MAX) throw new SyncError('invalid');
      return { customProviderIcons: Object.fromEntries(next.icons) };
    };
    const summary = image && bytes ? { mime: image.mime, digest: crypto.createHash('sha256').update(bytes).digest('hex') } : null;
    if (image && bytes && !isDeepStrictEqual(current?.fields.image, summary)) await storage.write(id, { mime: image.mime, bytes }, update);
    else await settings.persistResolvedSettings(update, strict);
    const saved = await logoItem(id, readAppearance(await load()));
    if (!saved || saved.blocked || (icon && saved.fields.icon !== icon) || (image && !isDeepStrictEqual(saved.fields.image, summary))) throw new SyncError('unavailable');
    return saved;
  }

  async function withPolicy<T>(operation: () => Promise<T>): Promise<T> {
    checkPolicy();
    try { return await operation(); }
    catch (error) { throw error instanceof SyncError ? error : new SyncError('unavailable'); }
  }

  return {
    read: (scope, logoId) => withPolicy(async () => {
      if (scope.collection === 'visibility') {
        const provider = providerId.safeParse(scope.providerId);
        if (!provider.success) throw new SyncError('invalid');
        const ids = new Set(hiddenModelRefs.parse((await load()).hiddenModels).filter((entry) => entry.providerID === provider.data).map((entry) => entry.modelID));
        checkPolicy();
        return [...ids].map((id) => {
          if (!modelId.safeParse(id).success) throw new SyncError('unavailable');
          return visibilityItem(id, true);
        });
      }
      if (scope.collection !== 'logos') throw new SyncError('unsupported');
      const appearance = readAppearance(await load());
      const items: Item[] = [];
      const ids = logoId === undefined ? new Set([...appearance.icons.keys(), ...appearance.logos.keys()]) : [logoId];
      for (const id of ids) {
        if (!providerId.safeParse(id).success) throw new SyncError('unavailable');
        const item = await logoItem(id, appearance, logoId !== undefined);
        if (item) items.push(item);
      }
      checkPolicy();
      return items;
    }),
    write: (change) => withPolicy(async () => {
      if (change.scope.collection === 'logos') return writeLogo(change);
      if (change.scope.collection !== 'visibility') throw new SyncError('unsupported');
      const { id, before } = change;
      const provider = providerId.safeParse(change.scope.providerId);
      const update = visibilityFields.safeParse(change.fields);
      if (!provider.success || !modelId.safeParse(id).success || !update.success) throw new SyncError('invalid');
      const { hidden } = update.data;
      const matches = (entry: z.infer<typeof hiddenModelRefs>[number]) => entry.providerID === provider.data && entry.modelID === id;
      const saved = await settings.persistResolvedSettings((current) => {
        checkPolicy();
        const currentRefs = hiddenModelRefs.parse(current.hiddenModels);
        assertBefore(currentRefs.some(matches) ? visibilityItem(id, true) : null, before);
        const next = currentRefs.filter((entry) => !matches(entry));
        if (hidden) next.push({ providerID: provider.data, modelID: id });
        if (next.length > HIDDEN_MODELS_MAX) throw new SyncError('invalid');
        return { hiddenModels: next };
      }, strict);
      if (hiddenModelRefs.parse(saved.hiddenModels).some(matches) !== hidden) throw new SyncError('unavailable');
      return visibilityItem(id, hidden);
    }),
  };
}
