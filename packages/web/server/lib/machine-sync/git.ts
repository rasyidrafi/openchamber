import os from 'node:os';
import { z } from 'zod';
import { isString } from '../shared/guards.js';
import { isDeepStrictEqual } from 'node:util';
import { getGitIdentityStore, type StoredGitIdentityProfile } from '../git/identity-storage.js';
import type { runGitCommand } from '../git/service.js';
import type { createSettingsRuntime } from '../settings/settings-runtime.js';
import type { SettingsDocument } from '../settings/settings-helpers.js';
import { SyncError, type Adapter, type Item, type Scope, type Write } from './contract.js';

type Settings = Pick<ReturnType<typeof createSettingsRuntime>, 'readAuthoritativeSettings' | 'persistResolvedSettings'>;
type GitStore = Pick<ReturnType<typeof getGitIdentityStore>, 'getProfiles' | 'getProfile' | 'patchPortableProfile'>;
type Options = { settings: Settings; store?: GitStore; runGit?: typeof runGitCommand; home?: string };

const safeId = (id: unknown): id is string => typeof id === 'string' && /^[A-Za-z0-9][A-Za-z0-9._-]{0,199}$/.test(id);
const profileId = (id: unknown): id is string => safeId(id) && id !== 'global';
const textField = z.string().max(512).regex(/^[^\p{Cc}]+$/u).trim().min(1).catch('');
const decorationField = z.string().max(512).trim().nullable().catch(null);
const defaultItem = ({ defaultGitIdentityId: value }: SettingsDocument): Item => {
  const id = isString(value) ? value.trim() : value;
  if (id != null && id !== '' && !safeId(id)) throw new SyncError('unavailable');
  return { id: 'default', fields: { profileId: id || null } };
};

const profileItem = (profile: StoredGitIdentityProfile): Item => {
  if (!profileId(profile.id)) throw new SyncError('unavailable');
  const { signCommits, signingKey, account, sshCredentialId, sshKey, transport } = profile;
  const needsSetup = Boolean(signCommits || signingKey || account || sshCredentialId || sshKey || (transport && transport !== 'system'));
  const userName = textField.parse(profile.userName) || null;
  const userEmail = textField.parse(profile.userEmail) || null;
  return {
    id: profile.id,
    fields: { name: textField.parse(profile.name) || userName, userName, userEmail, color: decorationField.parse(profile.color), icon: decorationField.parse(profile.icon) },
    ...(!userName || !userEmail ? { blocked: 'invalid' } : needsSetup ? { blocked: 'needsSetup' } : {}),
  };
};

function assertBefore(current: Item | null, before: Item | null) {
  if (current?.id !== before?.id || !isDeepStrictEqual(current?.fields, before?.fields)) throw new SyncError('conflict');
}

function exactKeys(fields: Write['fields'], keys: string[]) {
  if (Object.keys(fields).length !== keys.length || keys.some((key) => !Object.hasOwn(fields, key))) throw new SyncError('invalid');
}

const systemKeys = ['user.name', 'user.email'] as const;
type AuthorKey = typeof systemKeys[number];
type Author = Record<AuthorKey, string | null>;
const authorItem = (author: Author): Item => ({ id: 'system', fields: { userName: textField.parse(author['user.name']) || null, userEmail: textField.parse(author['user.email']) || null } });

export function createGitAdapter({ settings, store = getGitIdentityStore(), runGit, home = os.homedir() }: Options): Adapter {
  const config = async (args: string[]) => {
    const run = runGit ?? (await import('../git/service.js')).runGitCommand;
    return run(home, ['config', '--global', ...args], { local: true, timeoutMs: 5_000 });
  };
  const readAuthorKey = async (key: AuthorKey, includes: boolean) => {
    const result = await config([includes ? '--includes' : '--no-includes', '--null', '--get-all', key]);
    if (!result.success && result.exitCode === 1 && !result.stderr && !result.stdout) return null;
    if (!result.success || !result.stdout.endsWith('\0')) throw new SyncError('unavailable');
    const value = result.stdout.slice(0, -1);
    if (value.includes('\0')) throw new SyncError('unsupported');
    return value;
  };
  const readAuthor = async (includes: boolean): Promise<Author> => {
    const [name, email] = await Promise.all([readAuthorKey('user.name', includes), readAuthorKey('user.email', includes)]);
    return { 'user.name': name, 'user.email': email };
  };
  const setAuthorKey = async (key: AuthorKey, value: string | null) => {
    const result = await config(value === null ? ['--unset-all', key] : ['--replace-all', '--', key, value]);
    if (!result.success) throw new SyncError('unavailable');
  };
  let authorWrites = Promise.resolve();
  const writeSystem = async (change: Write) => {
    if (change.confirmedSystem !== true) throw new SyncError('forbidden');
    if (change.id !== 'system') throw new SyncError('invalid');
    exactKeys(change.fields, ['userName', 'userEmail']);
    const name = textField.parse(change.fields.userName);
    const email = textField.parse(change.fields.userEmail);
    if (!name || !email) throw new SyncError('invalid');
    const next = { 'user.name': name, 'user.email': email };
    const write = authorWrites.then(async () => {
      const current = await readAuthor(true);
      assertBefore(authorItem(current), change.before);
      if (!isDeepStrictEqual(current, await readAuthor(false))) throw new SyncError('unsupported');
      const written: AuthorKey[] = [];
      try {
        for (const key of systemKeys) {
          if (current[key] === next[key]) continue;
          await setAuthorKey(key, next[key]);
          written.push(key);
        }
        const actual = await readAuthor(true);
        if (!isDeepStrictEqual(actual, next)) throw new SyncError('conflict');
        return authorItem(actual);
      } catch (error) {
        for (const key of written.reverse()) {
          if (await readAuthorKey(key, false) !== next[key]) throw new SyncError('conflict');
          await setAuthorKey(key, current[key]);
        }
        throw error;
      }
    });
    authorWrites = write.then(() => undefined, () => undefined);
    return write;
  };

  const read = async (scope: Scope): Promise<Item[]> => {
    if (scope.providerId !== undefined) throw new SyncError('invalid');
    switch (scope.collection) {
      case 'gitIdentities': return store.getProfiles().map(profileItem);
      case 'gitDefault': return [defaultItem(await settings.readAuthoritativeSettings())];
      case 'gitSystem': {
        await authorWrites;
        return [authorItem(await readAuthor(true))];
      }
      default: throw new SyncError('unsupported');
    }
  };

  const write = async (change: Write): Promise<Item> => {
    if (change.scope.providerId !== undefined) throw new SyncError('invalid');
    switch (change.scope.collection) {
      case 'gitIdentities': {
        if (!profileId(change.id)) throw new SyncError('invalid');
        exactKeys(change.fields, ['name', 'userName', 'userEmail', 'color', 'icon']);
        const { fields } = change;
        const name = textField.parse(fields.name);
        const userName = textField.parse(fields.userName);
        const userEmail = textField.parse(fields.userEmail);
        const color = decorationField.parse(fields.color);
        const icon = decorationField.parse(fields.icon);
        if (!name || !userName || !userEmail || (fields.color !== null && color === null) || (fields.icon !== null && icon === null)) throw new SyncError('invalid');
        return profileItem(store.patchPortableProfile(change.id, (current) => {
          assertBefore(current ? profileItem(current) : null, change.before);
          return { name, userName, userEmail, color, icon };
        }));
      }
      case 'gitDefault': {
        if (change.id !== 'default') throw new SyncError('invalid');
        exactKeys(change.fields, ['profileId']);
        const id = change.fields.profileId;
        if (id !== null && !safeId(id)) throw new SyncError('invalid');
        assertBefore(defaultItem(await settings.readAuthoritativeSettings()), change.before);
        const saved = await settings.persistResolvedSettings((current) => {
          assertBefore(defaultItem(current), change.before);
          if (id !== null && id !== 'global' && !store.getProfile(id)) throw new SyncError('needsSetup');
          return { defaultGitIdentityId: id ?? '' };
        });
        return defaultItem(saved);
      }
      case 'gitSystem': return writeSystem(change);
      default: throw new SyncError('unsupported');
    }
  };

  const safe = async <T>(operation: () => Promise<T>): Promise<T> => {
    try { return await operation(); }
    catch (error) { throw error instanceof SyncError ? error : new SyncError('unavailable'); }
  };
  return { read: (scope) => safe(() => read(scope)), write: (change) => safe(() => write(change)) };
}
