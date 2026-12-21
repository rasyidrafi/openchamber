import { create } from 'zustand';
import { devtools } from 'zustand/middleware';
import { z } from 'zod';
import * as gitApi from '@/lib/gitApi';
import type { GitIdentityProfile } from '@/lib/api/types';
import {
  gitIdentityProfileIdSchema,
  gitIdentityProfileSchema,
  gitIdentityProfilesSchema,
  gitIdentitySummarySchema,
} from '@/lib/api/git-identity';
import { loadDesktopSettings, reportSettingsSaveState, updateDesktopSettings } from '@/lib/persistence';
import { captureRuntimeInstance, getRuntimeKey } from '@/lib/runtime-switch';
import * as gitHttp from '@/lib/gitApiHttp';
import { runtimeFetch } from '@/lib/runtime-fetch';
import { nodeIdOfLocation } from '@/lib/locations/location';

export type { GitIdentityProfile } from '@/lib/api/types';

interface GitIdentitiesStore {
  selectedProfileId: string | null;
  defaultGitIdentityId: string | null;
  profiles: GitIdentityProfile[];
  globalIdentity: GitIdentityProfile | null;
  isLoading: boolean;

  setSelectedProfile: (id: string | null) => void;
  loadProfiles: () => Promise<boolean>;
  loadGlobalIdentity: () => Promise<boolean>;
  loadDefaultGitIdentityId: () => Promise<boolean>;
  setDefaultGitIdentityId: (id: string | null) => Promise<boolean>;
  createProfile: (profile: Omit<GitIdentityProfile, 'id'> & { id?: string }) => Promise<boolean>;
  updateProfile: (id: string, updates: Partial<GitIdentityProfile>) => Promise<boolean>;
  deleteProfile: (id: string) => Promise<boolean>;
  getProfileById: (id: string) => GitIdentityProfile | undefined;
  resetForRuntimeSwitch: (runtimeKey: string) => void;
}

type RuntimeToken = {
  runtimeKey: string;
  generation: number;
};

const defaultIdentityIdSchema = z.union([gitIdentityProfileIdSchema, z.literal('')])
  .nullable()
  .transform((value) => value || null);

const sameJson = (left: unknown, right: unknown): boolean => JSON.stringify(left) === JSON.stringify(right);

async function machineDefault(directory: string, id?: string | null) {
  const target = { directory, isCurrentVisit: captureRuntimeInstance() };
  const response = await runtimeFetch('/api/git/default-identity', id === undefined ? target : {
    ...target, method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ defaultGitIdentityId: id }),
  });
  if (!response.ok) throw new Error('Machine Git default unavailable');
  const result = z.strictObject({ defaultGitIdentityId: defaultIdentityIdSchema }).parse(await response.json());
  if (id !== undefined && result.defaultGitIdentityId !== id) throw new Error('Machine Git default was not saved');
  return result;
}

export function createGitIdentitiesStore(directory?: string) {
  if (directory !== undefined && !nodeIdOfLocation(directory)) throw new Error('Expected a paired machine');
  const active = directory ? captureRuntimeInstance() : () => true;
  const api = directory ? gitHttp : gitApi;
  let identityRuntimeGeneration = 0;
  let activeIdentityRuntimeKey = getRuntimeKey();
  let profilesLoadGeneration = 0;
  let profilesMutationRevision = 0;
  let globalIdentityLoadGeneration = 0;
  let defaultIdentityLoadGeneration = 0;
  let defaultIdentityMutationGeneration = 0;
  const profileMutationGenerations = new Map<string, number>();

  const captureRuntime = (): RuntimeToken => ({ runtimeKey: getRuntimeKey(), generation: identityRuntimeGeneration });
  const isRuntimeCurrent = (token: RuntimeToken): boolean => active() && token.runtimeKey === getRuntimeKey()
    && token.runtimeKey === activeIdentityRuntimeKey && token.generation === identityRuntimeGeneration;

  const startProfileMutation = (id: string): RuntimeToken & { mutationGeneration: number } => {
    const mutationGeneration = (profileMutationGenerations.get(id) ?? 0) + 1;
    profileMutationGenerations.set(id, mutationGeneration);
    profilesMutationRevision += 1;
    return { ...captureRuntime(), mutationGeneration };
  };

  const isProfileMutationCurrent = (
    token: RuntimeToken & { mutationGeneration: number },
    id: string,
  ): boolean => isRuntimeCurrent(token) && profileMutationGenerations.get(id) === token.mutationGeneration;

  return create<GitIdentitiesStore>()(devtools(
    (set, get) => ({
      selectedProfileId: null,
      defaultGitIdentityId: null,
      profiles: [],
      globalIdentity: null,
      isLoading: false,

      setSelectedProfile: (id) => set({ selectedProfileId: id }),

      loadProfiles: async () => {
        if (!active()) return false;
        const runtime = captureRuntime();
        const loadGeneration = ++profilesLoadGeneration;
        const mutationRevision = profilesMutationRevision;
        set({ isLoading: true });
        try {
          const profiles = gitIdentityProfilesSchema.parse(await api.getGitIdentities(directory));
          if (!isRuntimeCurrent(runtime) || loadGeneration !== profilesLoadGeneration) return false;
          if (mutationRevision === profilesMutationRevision) {
            set((state) => (sameJson(state.profiles, profiles) ? { isLoading: false } : { profiles, isLoading: false }));
          }
          else set({ isLoading: false });
          return true;
        } catch (error) {
          if (!isRuntimeCurrent(runtime) || loadGeneration !== profilesLoadGeneration) return false;
          console.error('Failed to load git identity profiles:', error);
          set({ isLoading: false });
          return false;
        }
      },

      loadGlobalIdentity: async () => {
        if (!active()) return false;
        const runtime = captureRuntime();
        const loadGeneration = ++globalIdentityLoadGeneration;
        try {
          const raw = await api.getGlobalGitIdentity(directory);
          const data = raw === null ? null : gitIdentitySummarySchema.parse(raw);
          if (!isRuntimeCurrent(runtime) || loadGeneration !== globalIdentityLoadGeneration) return false;
          const globalIdentity: GitIdentityProfile = {
            id: 'global',
            name: data?.userName ?? '',
            userName: data?.userName ?? '',
            userEmail: data?.userEmail ?? '',
            color: 'info',
            icon: 'fingerprint',
          };
          set((state) => (sameJson(state.globalIdentity, globalIdentity) ? {} : { globalIdentity }));
          return true;
        } catch (error) {
          if (!isRuntimeCurrent(runtime) || loadGeneration !== globalIdentityLoadGeneration) return false;
          console.error('Failed to load global git identity:', error);
          return false;
        }
      },

      loadDefaultGitIdentityId: async () => {
        if (!active()) return false;
        const runtime = captureRuntime();
        const loadGeneration = ++defaultIdentityLoadGeneration;
        const mutationGeneration = defaultIdentityMutationGeneration;
        try {
          const settings = await (directory ? machineDefault(directory) : loadDesktopSettings());
          if (!isRuntimeCurrent(runtime)) return false;
          const defaultId = defaultIdentityIdSchema.parse(settings?.defaultGitIdentityId ?? null);
          if (loadGeneration !== defaultIdentityLoadGeneration
            || mutationGeneration !== defaultIdentityMutationGeneration) return false;
          set({ defaultGitIdentityId: defaultId });
          return true;
        } catch (error) {
          if (!isRuntimeCurrent(runtime) || loadGeneration !== defaultIdentityLoadGeneration) return false;
          console.error('Failed to load default git identity setting:', error);
          return false;
        }
      },

      setDefaultGitIdentityId: async (id) => {
        if (!active()) return false;
        const runtime = captureRuntime();
        const mutationGeneration = ++defaultIdentityMutationGeneration;
        const value = defaultIdentityIdSchema.parse(id);
        try {
          const committed = value;
          if (directory) await machineDefault(directory, value);
          else await updateDesktopSettings({ defaultGitIdentityId: value ?? '' });
          if (!isRuntimeCurrent(runtime) || mutationGeneration !== defaultIdentityMutationGeneration) return false;
          set({ defaultGitIdentityId: committed });
          return true;
        } catch (error) {
          if (!isRuntimeCurrent(runtime) || mutationGeneration !== defaultIdentityMutationGeneration) return false;
          console.error('Failed to save default git identity setting:', error);
          return false;
        }
      },

      createProfile: async (profileData) => {
        if (!active()) return false;
        const profile: GitIdentityProfile = {
          ...profileData,
          id: profileData.id || `profile-${Date.now()}-${Math.random().toString(36).substring(2, 9)}`,
          color: profileData.color || 'keyword',
          icon: profileData.icon || 'branch',
        };
        const token = startProfileMutation(profile.id);
        try {
          reportSettingsSaveState('saving');
          const created = gitIdentityProfileSchema.parse(await api.createGitIdentity(profile, directory));
          if (created.id !== profile.id) throw new Error('Created Git identity profile ID does not match the request');
          if (!isProfileMutationCurrent(token, profile.id)) return false;
          set((state) => ({ profiles: [...state.profiles.filter((entry) => entry.id !== created.id), created] }));
          reportSettingsSaveState('saved');
          return true;
        } catch (error) {
          if (!isProfileMutationCurrent(token, profile.id)) return false;
          reportSettingsSaveState('error');
          console.error('Failed to create git identity profile:', error);
          return false;
        }
      },

      updateProfile: async (id, updates) => {
        if (!active()) return false;
        const existing = get().profiles.find((profile) => profile.id === id);
        if (!existing) return false;
        const token = startProfileMutation(id);
        try {
          reportSettingsSaveState('saving');
          const profile = { ...existing, ...updates, id };
          const updated = gitIdentityProfileSchema.parse(await api.updateGitIdentity(id, profile, directory));
          if (updated.id !== id) throw new Error('Updated Git identity profile ID does not match the request');
          if (!isProfileMutationCurrent(token, id)) return false;
          set((state) => ({ profiles: state.profiles.map((profile) => profile.id === id ? updated : profile) }));
          reportSettingsSaveState('saved');
          return true;
        } catch (error) {
          if (!isProfileMutationCurrent(token, id)) return false;
          reportSettingsSaveState('error');
          console.error('Failed to update git identity profile:', error);
          return false;
        }
      },

      deleteProfile: async (id) => {
        if (!active()) return false;
        const token = startProfileMutation(id);
        try {
          reportSettingsSaveState('saving');
          await api.deleteGitIdentity(id, directory);
          if (!isProfileMutationCurrent(token, id)) return false;
          set((state) => ({
            profiles: state.profiles.filter((profile) => profile.id !== id),
            selectedProfileId: state.selectedProfileId === id ? null : state.selectedProfileId,
            defaultGitIdentityId: state.defaultGitIdentityId === id ? null : state.defaultGitIdentityId,
          }));
          reportSettingsSaveState('saved');
          return true;
        } catch (error) {
          if (!isProfileMutationCurrent(token, id)) return false;
          reportSettingsSaveState('error');
          console.error('Failed to delete git identity profile:', error);
          return false;
        }
      },

      getProfileById: (id) => id === 'global'
        ? get().globalIdentity || undefined
        : get().profiles.find((profile) => profile.id === id),

      resetForRuntimeSwitch: (runtimeKey) => {
        identityRuntimeGeneration += 1;
        activeIdentityRuntimeKey = runtimeKey;
        profilesLoadGeneration += 1;
        globalIdentityLoadGeneration += 1;
        defaultIdentityLoadGeneration += 1;
        defaultIdentityMutationGeneration += 1;
        profilesMutationRevision += 1;
        profileMutationGenerations.clear();
        reportSettingsSaveState('saved');
        set({
          selectedProfileId: null,
          defaultGitIdentityId: null,
          profiles: [],
          globalIdentity: null,
          isLoading: false,
        });
      },
    }),
    { name: 'git-identities-store', enabled: directory ? false : undefined },
  ));
}

export const useGitIdentitiesStore = createGitIdentitiesStore();
