import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { crc32, deflateSync, inflateSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it } from 'vitest';
import { createProviderLogoStorage, PROVIDER_LOGO_MAX_BYTES } from '../appearance/provider-logo-routes.js';
import { createSettingsRuntime } from '../settings/settings-runtime.js';
import { createPresentationAdapter } from './presentation.js';
import { createCoordinator } from './coordinator.js';

const visibility = { collection: 'visibility', providerId: 'fixture' };
const logos = { collection: 'logos' };
const image = { mime: 'image/png', base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+ip1sAAAAASUVORK5CYII=' };
const write = (adapter, scope, id, fields, before = null) => adapter.write({
  scope, id, fields, before, sourceId: id, sourceMachine: 'local',
});

let root;
beforeEach(async () => { root = await fs.mkdtemp(path.join(os.tmpdir(), 'oc-presentation-')); });
afterEach(async () => { await fs.rm(root, { recursive: true, force: true }); });

function fixture(name, enterprisePolicy = { env: {}, readFile: () => { throw Object.assign(new Error(), { code: 'ENOENT' }); } }) {
  const openchamberDataDir = path.join(root, name);
  const settings = createSettingsRuntime({
    fsPromises: fs, path, crypto, SETTINGS_FILE_PATH: path.join(openchamberDataDir, 'settings.json'),
    sanitizeProjects: (projects) => Array.isArray(projects) ? projects : [],
    sanitizeSettingsUpdate: (fields) => fields,
    mergePersistedSettings: (current, changes) => ({ ...current, ...changes }),
    normalizeSettingsPaths: (value) => ({ settings: value, changed: false }),
    normalizeStringArray: (value) => Array.isArray(value) ? value : [],
    formatSettingsResponse: (value) => value,
    resolveDirectoryCandidate: (value) => value,
    normalizeManagedRemoteTunnelHostname: (value) => value,
    normalizeManagedRemoteTunnelPresets: (value) => value,
    normalizeManagedRemoteTunnelPresetTokens: (value) => value,
    syncManagedRemoteTunnelConfigWithPresets: async () => {},
    upsertManagedRemoteTunnelToken: async () => {},
  });
  const adapter = createPresentationAdapter({ settings, openchamberDataDir, enterprisePolicy });
  const storage = createProviderLogoStorage({ fsPromises: fs, path, crypto, openchamberDataDir, persistResolvedSettings: settings.persistResolvedSettings });
  return { adapter, settings, storage, openchamberDataDir };
}

it('hides and shows a namespaced model without changing other providers or accepting stale writes', async () => {
  const { adapter, settings } = fixture('destination');
  const other = { providerID: 'another', modelID: 'vendor/model' };
  await settings.persistSettings({ hiddenModels: [other] });
  expect(await adapter.read(visibility)).toEqual([]);
  const hidden = await write(adapter, visibility, 'vendor/model', { hidden: true });
  expect(await adapter.read(visibility)).toEqual([hidden]);
  await expect(write(adapter, visibility, 'vendor/model', { hidden: false })).rejects.toMatchObject({ code: 'conflict' });
  await write(adapter, visibility, 'vendor/model', { hidden: false }, hidden);
  expect(await adapter.read(visibility)).toEqual([]);
  expect((await settings.readSettingsFromDisk()).hiddenModels).toEqual([other]);
});

it('copies a local logo and icon to real destination storage without exporting its path or version', async () => {
  const source = fixture('source');
  const destination = fixture('destination');
  await source.storage.write('fixture', { mime: image.mime, bytes: Buffer.from(image.base64, 'base64') });
  await source.settings.persistSettings({ customProviderIcons: { fixture: 'cloud' } });
  const [record] = await source.adapter.read(logos);
  expect(record).toEqual({ id: 'fixture', fields: { icon: 'cloud', image: { mime: image.mime, digest: expect.any(String) } } });
  const coordinator = createCoordinator(machine => machine === 'local' ? destination.adapter : source.adapter);
  const plan = await coordinator.preview({ scope: logos, source: 'aaaaaaaaaaaa', destinations: ['local'] });
  expect(JSON.stringify(plan)).not.toContain(image.base64);
  expect((await coordinator.apply({ token: plan.token })).results[0].status).toBe('applied');
  expect(await destination.adapter.read(logos)).toEqual([record]);
  const { customProviderLogos, customProviderIcons } = await destination.settings.readSettingsFromDisk();
  expect(customProviderIcons).toEqual({ fixture: 'cloud' });
  expect(await destination.storage.read(record.id, customProviderLogos.fixture)).toEqual(Buffer.from(image.base64, 'base64'));
});

it('blocks active, invalid and linked logo files without hiding a valid sibling', async () => {
  const { adapter, storage, openchamberDataDir } = fixture('source');
  await storage.write('svg', { mime: 'image/svg+xml', bytes: Buffer.from('<svg/>') });
  await storage.write('invalid', { mime: 'image/png', bytes: Buffer.from('fixture text') });
  await storage.write('ok', { mime: image.mime, bytes: Buffer.from(image.base64, 'base64') });
  const { updatedAt } = await storage.write('linked', { mime: image.mime, bytes: Buffer.from(image.base64, 'base64') });
  const hash = crypto.createHash('sha1').update('linked').digest('hex');
  const file = path.join(openchamberDataDir, 'provider-logos', `provider-${hash}-${updatedAt}.png`);
  const elsewhere = path.join(root, 'elsewhere.png');
  await fs.rename(file, elsewhere);
  await fs.symlink(elsewhere, file);
  expect(await adapter.read(logos)).toEqual([
    { id: 'svg', fields: {}, blocked: 'unsupported' },
    { id: 'invalid', fields: {}, blocked: 'unsupported' },
    { id: 'ok', fields: { image: { mime: image.mime, digest: expect.any(String) } } },
    { id: 'linked', fields: {}, blocked: 'unavailable' },
  ]);
});

it('rejects unvalidated or oversized payloads before publishing files', async () => {
  const { adapter, openchamberDataDir } = fixture('destination');
  for (const fields of [
    { icon: 'cloud', url: 'https://example.invalid/logo.png' },
    { image: { ...image, mime: 'image/jpeg' } },
    { image: { ...image, base64: Buffer.alloc(PROVIDER_LOGO_MAX_BYTES + 1).toString('base64') } },
    { image: { ...image, base64: `${image.base64}\n` } },
  ]) await expect(write(adapter, logos, 'fixture', fields)).rejects.toMatchObject({ code: 'invalid' });
  await expect(fs.readdir(path.join(openchamberDataDir, 'provider-logos'))).rejects.toMatchObject({ code: 'ENOENT' });
});

it('keeps a valid destination logo when the incoming PNG has an invalid image stream', async () => {
  const { adapter, openchamberDataDir } = fixture('destination');
  const before = await write(adapter, logos, 'fixture', { image });
  const broken = Buffer.from(image.base64, 'base64');
  const chunk = broken.indexOf('IDAT');
  const end = chunk + 4 + broken.readUInt32BE(chunk - 4);
  broken.fill(0, chunk + 4, end);
  broken.writeUInt32BE(crc32(broken.subarray(chunk, end)), end);
  expect(() => inflateSync(broken.subarray(chunk + 4, end))).toThrow(expect.objectContaining({ code: 'Z_DATA_ERROR' }));
  const tooManyScanlineBytes = deflateSync(Buffer.alloc(1024));
  const chunkHeader = Buffer.alloc(8);
  chunkHeader.writeUInt32BE(tooManyScanlineBytes.length);
  chunkHeader.write('IDAT', 4);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([chunkHeader.subarray(4), tooManyScanlineBytes])));
  const oversized = Buffer.concat([broken.subarray(0, chunk - 4), chunkHeader, tooManyScanlineBytes, crc, broken.subarray(end + 4)]);
  for (const bytes of [broken, oversized]) {
    await expect(write(adapter, logos, 'fixture', { image: { ...image, base64: bytes.toString('base64') } }, before)).rejects.toMatchObject({ code: 'invalid' });
  }
  expect(await adapter.read(logos)).toEqual([before]);
  expect(await fs.readdir(path.join(openchamberDataDir, 'provider-logos'))).toHaveLength(1);
});

it('requires a valid palette before the first indexed PNG scanline without replacing the old logo', async () => {
  const { adapter } = fixture('destination');
  const before = await write(adapter, logos, 'fixture', { image });
  const png = Buffer.from(image.base64, 'base64');
  const chunk = (name, bytes) => {
    const result = Buffer.alloc(bytes.length + 12);
    result.writeUInt32BE(bytes.length);
    result.write(name, 4);
    bytes.copy(result, 8);
    result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
    return result;
  };
  const header = png.subarray(16, 29);
  header[8] = 1;
  header[9] = 3;
  const palette = chunk('PLTE', Buffer.from([30, 60, 90]));
  const data = chunk('IDAT', deflateSync(Buffer.from([0, 0])));
  const indexed = (...chunks) => ({ image: { mime: image.mime, base64: Buffer.concat([
    png.subarray(0, 8), chunk('IHDR', header), ...chunks, png.subarray(-12),
  ]).toString('base64') } });
  for (const fields of [indexed(data), indexed(data, palette), indexed(palette, palette, data),
    indexed(chunk('PLTE', Buffer.alloc(4)), data), indexed(chunk('PLTE', Buffer.alloc(9)), data)]) {
    await expect(write(adapter, logos, 'fixture', fields, before)).rejects.toMatchObject({ code: 'invalid' });
    expect(await adapter.read(logos)).toEqual([before]);
  }
  const valid = indexed(palette, data);
  await write(adapter, logos, 'fixture', valid, before);
  expect(await adapter.read(logos, 'fixture')).toEqual([{ id: 'fixture', fields: valid }]);
});

it('preserves a logo uploaded locally after preview and removes any staged sync file', async () => {
  const { adapter, storage, openchamberDataDir } = fixture('destination');
  const before = await write(adapter, logos, 'fixture', { icon: 'cloud' });
  const local = storage.write('fixture', { mime: image.mime, bytes: Buffer.from(image.base64, 'base64') });
  await expect(write(adapter, logos, 'fixture', { icon: 'server', image }, before)).rejects.toMatchObject({ code: 'conflict' });
  await local;
  expect(await adapter.read(logos, 'fixture')).toEqual([{ id: 'fixture', fields: { icon: 'cloud', image } }]);
  expect(await fs.readdir(path.join(openchamberDataDir, 'provider-logos'))).toHaveLength(1);
});

it('reports profile failure instead of reusing a previously loaded snapshot', async () => {
  const { adapter, openchamberDataDir } = fixture('destination');
  const before = await write(adapter, visibility, 'vendor/model', { hidden: true });
  const preferences = path.join(openchamberDataDir, 'preferences.json');
  await fs.writeFile(preferences, 'malformed');
  await expect(adapter.read(visibility)).rejects.toMatchObject({ code: 'unavailable' });
  await expect(write(adapter, visibility, before.id, { hidden: false }, before)).rejects.toMatchObject({ code: 'unavailable' });
  expect(await fs.readFile(preferences, 'utf8')).toBe('malformed');
});

it('enforces live administrator remote-machine policy on reads and writes', async () => {
  let remoteMachines = true;
  const { adapter } = fixture('destination', {
    env: {}, platform: 'linux', readFile: () => JSON.stringify({ enterpriseMode: true, remoteMachines }),
  });
  const before = await write(adapter, logos, 'fixture', { icon: 'cloud' });
  remoteMachines = false;
  await expect(adapter.read(logos)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(write(adapter, logos, 'fixture', { icon: 'server' }, before)).rejects.toMatchObject({ code: 'forbidden' });
  remoteMachines = true;
  expect(await adapter.read(logos)).toEqual([before]);
});
