import type { createHttpsCredentialReference as makeHttpsCredentialReference } from '../git/credential-resolver.js';
import type { StoredGitIdentityProfile } from '../git/identity-storage.js';
import type { ProviderAccount } from '../git/network-plan-contracts.js';
import type { Application } from '../shared/http-contracts.js';
import { isRecord, isString } from '../shared/guards.js';
import type { JsonValue } from '../shared/json-values.js';
import type { CatalogGitIdentity } from '../skills-catalog/git.js';
import type { parseSkillRepoSource as parseSource } from '../skills-catalog/source.js';

type ReadProfiles = () => StoredGitIdentityProfile[];

interface TransportAccount {
  credentialId: string;
  status: string;
  credentialRevision: number;
  providerUserId: string;
}

type CatalogIdentity = { ok: true; identity: CatalogGitIdentity | null } | {
  ok: false; error: { kind: 'authRequired'; message: string };
};

export interface CatalogIdentityDependencies {
  getProfiles: ReadProfiles;
  getProfile: (id: JsonValue) => StoredGitIdentityProfile | null;
  parseSkillRepoSource: typeof parseSource;
  createHttpsCredentialReference?: typeof makeHttpsCredentialReference;
  resolveSourceControlAccount?: (account: ProviderAccount) => Promise<TransportAccount | null>;
}

const isProviderAccount = (value: unknown): value is ProviderAccount => isRecord(value)
  && isString(value.provider) && isString(value.instance) && isString(value.accountId);

export function createCatalogIdentityResolver({ getProfile, parseSkillRepoSource, resolveSourceControlAccount, createHttpsCredentialReference }: CatalogIdentityDependencies) {
  const unavailable = (): CatalogIdentity => ({ ok: false, error: { kind: 'authRequired', message: 'Selected Git identity is unavailable' } });
  return async (identityId: JsonValue | undefined, source: JsonValue | undefined): Promise<CatalogIdentity> => {
    if (!identityId || identityId === 'global') return { ok: true, identity: null };

    const profile = getProfile(identityId);
    if (!profile) return unavailable();

    const transport = profile.transport ?? 'system';
    if (transport === 'system') return { ok: true, identity: null };
    if (transport === 'anonymous') return { ok: true, identity: { anonymous: true, transport } };

    const parsed = parseSkillRepoSource(source);
    if (!parsed.ok) return { ok: true, identity: null };

    if (transport === 'ssh') {
      if (profile.sshCredentialId !== undefined && !isString(profile.sshCredentialId)) return unavailable();
      return { ok: true, identity: { transport, credentialId: profile.sshCredentialId, endpoint: parsed.cloneUrlSsh } };
    }

    const profileAccount = isProviderAccount(profile.account) ? profile.account : null;
    if (transport !== 'account' || !profileAccount || !resolveSourceControlAccount || !createHttpsCredentialReference) return unavailable();
    const account = await resolveSourceControlAccount(profileAccount);
    if (!account || account.credentialId !== profileAccount.accountId || account.status !== 'valid'
      || !Number.isSafeInteger(account.credentialRevision) || account.credentialRevision < 1) return unavailable();

    try {
      const credentialId = createHttpsCredentialReference({
        provider: profileAccount.provider,
        instance: profileAccount.instance,
        credentialId: account.credentialId,
        credentialRevision: account.credentialRevision,
        providerUserId: account.providerUserId,
      });
      return { ok: true, identity: { transport: 'https', credentialId, endpoint: parsed.cloneUrlHttps } };
    } catch {
      return unavailable();
    }
  };
}

export const listGitIdentitiesForResponse = (getProfiles: ReadProfiles) => {
  try {
    const profiles = getProfiles();
    return profiles.map((p) => ({ id: p.id, name: p.name }));
  } catch {
    return [];
  }
};

export function registerCatalogIdentityRoute(app: Application, getProfiles: ReadProfiles) {
  app.get('/api/config/skills/catalog/identities', (_req, res) => {
    try {
      const profiles = getProfiles().filter((profile) => (profile.transport === 'account' && profile.account)
        || (profile.transport === 'ssh' && profile.sshCredentialId));
      return res.json(profiles.map(({ id, name, transport }) => ({ id, name: isString(name) ? name : id, transport })));
    } catch {
      return res.sendStatus(500);
    }
  });
}
