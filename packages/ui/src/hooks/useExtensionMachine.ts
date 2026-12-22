import React from 'react';
import { useGuestInstallRequestStore } from '@/lib/guests/install-request';
import { loadMachineGuestIcon } from '@/lib/guests/machine-client';
import { getGitIdentities, getGlobalGitIdentity } from '@/lib/gitApi';
import * as gitHttp from '@/lib/gitApiHttp';
import type { GitIdentityProfile } from '@/stores/useGitIdentitiesStore';
import { useI18n } from '@/lib/i18n';

export function useExtensionMachine() {
  const [destination] = React.useState(() => useGuestInstallRequestStore.getState().destination);
  const selection = React.useState(() => destination?.() ?? 'local');
  React.useEffect(() => {
    if (destination && useGuestInstallRequestStore.getState().destination === destination) {
      useGuestInstallRequestStore.setState({ destination: null });
    }
  }, [destination]);
  return selection;
}

export function useMachineIcon(machine: string, id?: string, name?: string, revision?: number) {
  const [icon, setIcon] = React.useState<{ key: string; src?: string }>();
  const key = JSON.stringify([machine, id, name, revision]);
  React.useEffect(() => {
    if (machine === 'local' || !id || !name) return;
    let current = true;
    void loadMachineGuestIcon(machine, id, name).then(src => { if (current) setIcon({ key, src }); });
    return () => { current = false; };
  }, [machine, id, name, key]);
  return icon?.key === key ? icon.src : undefined;
}

export function useExtensionIdentities(directory: string | undefined, unsupported: boolean) {
  const { t } = useI18n();
  const [identityData, setIdentityData] = React.useState<{
    profiles: GitIdentityProfile[];
    global: Awaited<ReturnType<typeof getGlobalGitIdentity>>;
  } | null>(null);
  const [identityLoadFailed, setIdentityLoadFailed] = React.useState(false);
  const [selectedGitIdentityId, setSelectedGitIdentityId] = React.useState('global');
  React.useEffect(() => {
    if (unsupported) return;
    let cancelled = false;
    void Promise.all([
      directory ? gitHttp.getGitIdentities(directory) : getGitIdentities(),
      directory ? gitHttp.getGlobalGitIdentity(directory) : getGlobalGitIdentity(),
    ]).then(([profiles, global]) => {
      if (!cancelled) setIdentityData({ profiles, global });
    }).catch(() => {
      if (!cancelled) setIdentityLoadFailed(true);
    });
    return () => { cancelled = true; };
  }, [unsupported, directory]);
  const identities = React.useMemo<GitIdentityProfile[]>(() => [{
    id: 'global', name: t('settings.gitIdentities.editor.title.globalIdentity'),
    userName: identityData?.global?.userName ?? '', userEmail: identityData?.global?.userEmail ?? '',
    icon: 'fingerprint', color: 'info',
  }, ...(identityData?.profiles.filter(profile => profile.id !== 'global') ?? [])], [identityData, t]);
  const selectedGitIdentity = identities.find(profile => profile.id === selectedGitIdentityId) ?? identities[0];
  return { identities, identityData, identityLoadFailed, selectedGitIdentity, setSelectedGitIdentityId };
}
