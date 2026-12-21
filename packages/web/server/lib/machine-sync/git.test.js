import crypto from 'node:crypto';
import fs from 'node:fs/promises';
import path from 'node:path';
import { afterEach, expect, it } from 'vitest';
import { createGitIdentityStore } from '../git/identity-storage.js';
import { createSettingsRuntime } from '../settings/settings-runtime.js';
import { createGitAdapter } from './git.js';

const paths = [];
const portable = { name: 'Work', userName: 'Fixture Author', userEmail: 'work@example.test', color: '#336699', icon: 'branch' };
const identities = { collection: 'gitIdentities' };
const defaults = { collection: 'gitDefault' };
const system = { collection: 'gitSystem' };
const change = (scope, id, fields, before = null) => ({ scope, id, fields, before, sourceId: 'remote-fixture-id', sourceMachine: 'fixture-peer' });

afterEach(async () => {
  await Promise.all(paths.splice(0).map((root) => fs.rm(root, { recursive: true, force: true })));
});

async function fixture(runGit) {
  const home = await fs.mkdtemp('/tmp/opencode/machine-sync-git-');
  paths.push(home);
  const dataDir = path.join(home, 'destination');
  const settingsFile = path.join(dataDir, 'settings.json');
  const store = createGitIdentityStore({ dataDir });
  const settings = createSettingsRuntime({
    fsPromises: fs, path, crypto, SETTINGS_FILE_PATH: settingsFile,
    sanitizeProjects: (projects) => projects,
    sanitizeSettingsUpdate: (settings) => settings,
    mergePersistedSettings: (current, changes) => ({ ...current, ...changes }),
    normalizeSettingsPaths: (settings) => ({ settings, changed: false }),
    normalizeStringArray: (values) => Array.isArray(values) ? values : [],
    formatSettingsResponse: (settings) => settings,
    resolveDirectoryCandidate: (value) => value,
    normalizeManagedRemoteTunnelHostname: (value) => value,
    normalizeManagedRemoteTunnelPresets: (value) => value,
    normalizeManagedRemoteTunnelPresetTokens: (value) => value,
    syncManagedRemoteTunnelConfigWithPresets: async () => {},
    upsertManagedRemoteTunnelToken: async () => {},
  });
  return { store, settings, settingsFile, adapter: createGitAdapter({ settings, store, home, runGit }) };
}

it('copies only portable fields and preserves every stored destination binding', async () => {
  const { store, adapter } = await fixture();
  const bindings = {
    account: { provider: 'github', instance: 'github.com', accountId: 'fixture-local-account' },
    transport: 'ssh', sshCredentialId: 'fixture-local-ssh', sshKey: 'fixture-legacy-path', signingKey: 'fixture-local-signing',
    signCommits: true, localFutureField: { value: 'fixture-local-only' },
  };
  store.saveProfiles({ profiles: [{ id: 'local-work', ...portable, ...bindings }, { id: 'unrelated', ...portable }] });
  const [before] = await adapter.read(identities);
  expect(before).toEqual({ id: 'local-work', fields: portable, blocked: 'needsSetup' });
  const fields = { ...portable, userEmail: 'updated@example.test' };
  expect(await adapter.write(change(identities, 'local-work', fields, before))).toEqual({ ...before, fields });
  expect(store.getProfiles()).toEqual([{ id: 'local-work', ...fields, ...bindings }, { id: 'unrelated', ...portable }]);
  await expect(adapter.write(change(identities, 'local-work', fields, before))).rejects.toMatchObject({ code: 'conflict' });
  await expect(adapter.write(change(identities, 'another', { ...fields, signCommits: false }))).rejects.toMatchObject({ code: 'invalid' });
  await expect(adapter.write(change(identities, 'generated-local-id', fields))).resolves.toEqual({ id: 'generated-local-id', fields });
  expect(store.getProfile('generated-local-id')).toEqual({ id: 'generated-local-id', ...fields, transport: 'system', account: null });
});

it('can select, clear or use the system default and rejects missing local profiles', async () => {
  const { store, settings, settingsFile, adapter } = await fixture();
  store.saveProfiles({ profiles: [{ id: 'local-work', ...portable }] });
  await settings.persistResolvedSettings(() => ({ gitmojiEnabled: true }));
  const [unset] = await adapter.read(defaults);
  expect(unset).toEqual({ id: 'default', fields: { profileId: null } });
  await expect(adapter.write(change(defaults, 'default', { profileId: 'wrong-machine' }, unset))).rejects.toMatchObject({ code: 'needsSetup' });
  const selected = await adapter.write(change(defaults, 'default', { profileId: 'local-work' }, unset));
  const global = await adapter.write(change(defaults, 'default', { profileId: 'global' }, selected));
  expect(global).toEqual({ id: 'default', fields: { profileId: 'global' } });
  await expect(adapter.write(change(defaults, 'default', unset.fields, selected))).rejects.toMatchObject({ code: 'conflict' });
  expect(await adapter.write(change(defaults, 'default', unset.fields, global))).toEqual(unset);
  expect((await settings.readAuthoritativeSettings()).gitmojiEnabled).toBe(true);
  await fs.writeFile(settingsFile, '{unreadable');
  await expect(adapter.read(defaults)).rejects.toMatchObject({ code: 'unavailable' });
});

it('requires separate confirmation and rolls back a partial global author update', async () => {
  const state = new Map([['user.name', 'Previous Author'], ['user.signingkey', 'fixture-local-signing'], ['core.sshcommand', 'fixture-local-ssh']]);
  let failEmail = true;
  let included = false;
  const result = (exitCode, stdout = '', stderr = '') => ({ success: exitCode === 0, exitCode, stdout, stderr });
  const runGit = async (_cwd, [command, scope, action, ...args]) => {
    expect([command, scope]).toEqual(['config', '--global']);
    if (action === '--includes' || action === '--no-includes') {
      const [, , key] = args;
      if (included && action === '--includes' && key === 'user.name') return result(0, 'Included Author\0');
      return state.has(key) ? result(0, `${state.get(key)}\0`) : result(1);
    }
    if (action === '--unset-all') { state.delete(args[0]); return result(0); }
    expect(action).toBe('--replace-all');
    const [separator, key, value] = args;
    expect(separator).toBe('--');
    if (key === 'user.email' && failEmail) return result(4, '', 'fixture-private-path');
    state.set(key, value);
    return result(0);
  };
  const { adapter } = await fixture(runGit);
  const fields = { userName: portable.userName, userEmail: portable.userEmail };
  const [before] = await adapter.read(system);
  expect(before.fields).toEqual({ userName: 'Previous Author', userEmail: null });
  const copy = change(system, 'system', fields, before);
  await expect(adapter.write(copy)).rejects.toMatchObject({ code: 'forbidden' });
  await expect(adapter.write({ ...copy, confirmedSystem: true })).rejects.toMatchObject({ code: 'unavailable' });
  expect(await adapter.read(system)).toEqual([before]);
  failEmail = false;
  expect(await adapter.write({ ...copy, confirmedSystem: true })).toEqual({ id: 'system', fields });
  expect(Object.fromEntries(state)).toEqual({ 'user.name': fields.userName, 'user.email': fields.userEmail, 'user.signingkey': 'fixture-local-signing', 'core.sshcommand': 'fixture-local-ssh' });
  included = true;
  const [includedBefore] = await adapter.read(system);
  await expect(adapter.write({ ...copy, before: includedBefore, confirmedSystem: true })).rejects.toMatchObject({ code: 'unsupported' });
});
