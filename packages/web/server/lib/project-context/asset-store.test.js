import { afterEach, beforeEach, describe, expect, test } from 'bun:test';
import fsPromises from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';

import { createProjectContextRuntime } from './runtime.js';

const PROJECT_ID = 'path_dGVzdA';

let projectsDirPath;
let runtime;
let idCounter;

const storageDir = () => path.join(projectsDirPath, PROJECT_ID);
const assetsDir = () => path.join(storageDir(), 'assets');
const contextPath = () => path.join(storageDir(), 'context.json');

const PNG = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a, 1, 2, 3]);

beforeEach(async () => {
  projectsDirPath = await fsPromises.mkdtemp(path.join(os.tmpdir(), 'oc-asset-store-'));
  idCounter = 0;
  runtime = createProjectContextRuntime({
    fsPromises, path, projectsDirPath,
    createId: () => `id-${++idCounter}`,
  });
});

afterEach(async () => {
  await fsPromises.rm(projectsDirPath, { recursive: true, force: true });
});

describe('structured note attachments', () => {
  test('keeps a filename with spaces and parentheses readable after re-read', async () => {
    const { note } = await runtime.createNote(PROJECT_ID, { body: 'Shot' });
    const saved = await runtime.saveAsset(PROJECT_ID, 'note', note.id, {
      filename: 'Foto Liburan (1).png', mimeType: 'image/png', bytes: PNG,
    });
    expect(saved.filename).toBe('Foto Liburan (1).png');
    const read = await runtime.readAsset(PROJECT_ID, saved.id);
    expect(read?.data).toEqual(PNG);
    expect(read?.filename).toBe('Foto Liburan (1).png');
    const context = await runtime.readContext(PROJECT_ID);
    expect(context.notes[0].attachments).toEqual([expect.objectContaining({ id: saved.id, filename: 'Foto Liburan (1).png' })]);
  });

  test('same bytes uploaded twice share one content-addressed blob', async () => {
    const { note } = await runtime.createNote(PROJECT_ID, { body: 'Shot' });
    const first = await runtime.saveAsset(PROJECT_ID, 'note', note.id, { filename: 'a.png', bytes: PNG });
    const second = await runtime.saveAsset(PROJECT_ID, 'note', note.id, { filename: 'b.png', bytes: PNG });
    expect(second.sha256).toBe(first.sha256);
    const files = (await fsPromises.readdir(assetsDir())).filter((name) => name.endsWith('.png'));
    expect(files).toEqual([`${first.sha256}.png`]);
    const manifest = JSON.parse(await fsPromises.readFile(path.join(assetsDir(), 'assets.json'), 'utf8'));
    expect(Object.keys(manifest.blobs)).toEqual([first.sha256]);
  });

  test('one corrupt manifest entry does not erase the other attachments', async () => {
    const { note } = await runtime.createNote(PROJECT_ID, { body: 'Shot' });
    const saved = await runtime.saveAsset(PROJECT_ID, 'note', note.id, { filename: 'ok.png', bytes: PNG });
    const manifestPath = path.join(assetsDir(), 'assets.json');
    const manifest = JSON.parse(await fsPromises.readFile(manifestPath, 'utf8'));
    manifest.blobs['deadbeef'.repeat(8)] = { sha256: 'not hex', mime: 'image/png', size: 'big' };
    await fsPromises.writeFile(manifestPath, JSON.stringify(manifest));
    const read = await runtime.readAsset(PROJECT_ID, saved.id);
    expect(read?.data).toEqual(PNG);
    const second = await runtime.saveAsset(PROJECT_ID, 'note', note.id, { filename: 'two.png', bytes: PNG });
    const context = await runtime.readContext(PROJECT_ID);
    expect(context.notes[0].attachments.map((entry) => entry.id)).toEqual(expect.arrayContaining([saved.id, second.id]));
  });

  test('deleting a note through the runtime removes its unreferenced blobs', async () => {
    const { note } = await runtime.createNote(PROJECT_ID, { body: 'Shot' });
    const saved = await runtime.saveAsset(PROJECT_ID, 'note', note.id, { filename: 'ok.png', bytes: PNG });
    await runtime.updateNote(PROJECT_ID, note.id, { body: `Shot ![ok.png](oc-asset://${saved.id})` });
    await runtime.deleteNote(PROJECT_ID, note.id);
    const names = await fsPromises.readdir(assetsDir()).catch(() => []);
    expect(names.filter((name) => name.endsWith('.png'))).toEqual([]);
    expect(await runtime.readAsset(PROJECT_ID, saved.id)).toBeNull();
  });

  test('removing the reference from the body lets GC reclaim the blob', async () => {
    const { note } = await runtime.createNote(PROJECT_ID, { body: 'Shot' });
    const saved = await runtime.saveAsset(PROJECT_ID, 'note', note.id, { filename: 'ok.png', bytes: PNG });
    await runtime.updateNote(PROJECT_ID, note.id, { body: `Shot ![ok.png](oc-asset://${saved.id})` });
    expect(await runtime.hasBlob(PROJECT_ID, saved.sha256, 'image/png')).toBe(true);
    await runtime.updateNote(PROJECT_ID, note.id, { body: 'Shot, no image anymore' });
    // Removing the reference prunes the structured attachment and GC reclaims the blob.
    const pruned = await runtime.readContext(PROJECT_ID);
    expect(pruned.notes[0].attachments).toBeUndefined();
    expect(await runtime.hasBlob(PROJECT_ID, saved.sha256, 'image/png')).toBe(false);
  });

  test('rejects a body that references an attachment the note does not own', async () => {
    const { note } = await runtime.createNote(PROJECT_ID, { body: 'Shot' });
    await expect(runtime.updateNote(PROJECT_ID, note.id, { body: '![x](oc-asset://nope)' }))
      .rejects.toMatchObject({ status: 400 });
    const context = await runtime.readContext(PROJECT_ID);
    expect(context.notes[0].body).toBe('Shot');
  });

  test('backfills legacy note-assets into structured attachments', async () => {
    const note = { id: 'note-legacy', body: 'Shot ![lama.png](oc-note-asset://legacy1)', createdAt: 5, updatedAt: 5, source: 'manual', pinned: false };
    await fsPromises.mkdir(storageDir(), { recursive: true });
    await fsPromises.writeFile(contextPath(), JSON.stringify({ version: 2, notes: [note], todos: [], plans: [], planSessions: {} }, null, 2));
    const legacyDir = path.join(storageDir(), 'note-assets');
    await fsPromises.mkdir(legacyDir, { recursive: true });
    await fsPromises.writeFile(path.join(legacyDir, 'legacy1.png'), PNG);
    await fsPromises.writeFile(path.join(legacyDir, 'assets.json'), JSON.stringify({
      version: 1,
      noteAssets: [{ id: 'legacy1', noteId: note.id, filename: 'lama.png', mime: 'image/png', size: PNG.length, createdAt: 7 }],
    }));
    const fresh = createProjectContextRuntime({ fsPromises, path, projectsDirPath, createId: () => `id-${++idCounter}` });
    const context = await fresh.readContext(PROJECT_ID);
    expect(context.notes[0].attachments).toEqual([expect.objectContaining({ id: 'legacy1', filename: 'lama.png' })]);
    const read = await fresh.readAsset(PROJECT_ID, 'legacy1');
    expect(read?.data).toEqual(PNG);
    const stored = JSON.parse(await fsPromises.readFile(contextPath(), 'utf8'));
    expect(stored.notes[0].attachments[0].sha256).toMatch(/^[0-9a-f]{64}$/);
  });

  test('personal plan attachments save, resolve, and are refused on shared plans', async () => {
    const created = await runtime.createPlan(PROJECT_ID, { title: 'Plan', body: 'Steps' });
    const planId = created.plan.id;
    const saved = await runtime.saveAsset(PROJECT_ID, 'plan', planId, { filename: 'diagram.png', bytes: PNG });
    const plan = await runtime.readPlan(PROJECT_ID, planId);
    expect(plan.attachments).toEqual([expect.objectContaining({ id: saved.id, path: expect.stringContaining(saved.sha256) })]);
    await runtime.updatePlan(PROJECT_ID, planId, { raw: `# Plan\n\n![diagram.png](oc-asset://${saved.id})\n` });
    await expect(runtime.updatePlan(PROJECT_ID, planId, { raw: '# Plan\n\n![x](oc-asset://missing)\n' }))
      .rejects.toMatchObject({ status: 400 });
    await expect(runtime.saveAsset(PROJECT_ID, 'plan', 'shared:plan.md', { filename: 'x.png', bytes: PNG }))
      .rejects.toMatchObject({ status: 404 });
    await expect(runtime.assertSharedPlanHasNoAttachments(PROJECT_ID, 'shared:plan.md'))
      .rejects.toMatchObject({ status: 400 });
    await runtime.deletePlan(PROJECT_ID, planId);
    expect(await runtime.hasBlob(PROJECT_ID, saved.sha256, 'image/png')).toBe(false);
  });

  test('adoptProjectContext copies blobs so merged notes resolve', async () => {
    const { note } = await runtime.createNote(PROJECT_ID, { body: 'Shot' });
    const saved = await runtime.saveAsset(PROJECT_ID, 'note', note.id, { filename: 'ok.png', bytes: PNG });
    await runtime.updateNote(PROJECT_ID, note.id, { body: `Shot ![ok.png](oc-asset://${saved.id})` });
    const targetRuntime = createProjectContextRuntime({
      fsPromises, path, projectsDirPath,
      createId: () => `id-${++idCounter}`,
      storageIdOf: (id) => (id === 'target-project' ? 'target-identity' : id),
    });
    await targetRuntime.adoptProjectContext(PROJECT_ID, 'target-identity', 'target-project');
    const adopted = createProjectContextRuntime({
      fsPromises, path, projectsDirPath,
      createId: () => `id-${++idCounter}`,
      storageIdOf: () => 'target-identity',
    });
    const context = await adopted.readContext('target-project');
    expect(context.notes.some((entry) => entry.id === note.id)).toBe(true);
    const read = await adopted.readAsset('target-project', saved.id);
    expect(read?.data).toEqual(PNG);
  });
});
