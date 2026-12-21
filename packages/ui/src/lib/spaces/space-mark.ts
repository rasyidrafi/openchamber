
import { useI18n } from '@/lib/i18n';
import { useHubName } from '@/hooks/useHub';
import { spaceIdOfDirectory } from './space-route';
import { useSpacesStore } from './spaces-store';

export const useSpaceNameOf = (directory: string | null | undefined): string | null => {
  const spaceId = spaceIdOfDirectory(directory);
  return useSpacesStore((state) => (spaceId ? state.journey?.get(spaceId)?.name ?? null : null));
};

export const useSpaceMarkLabel = (directory: string | null | undefined): string | null => {
  const { t } = useI18n();
  const hub = useHubName();
  const spaceId = spaceIdOfDirectory(directory);
  const entry = useSpacesStore((state) => (spaceId ? state.journey?.get(spaceId) : undefined));
  if (spaceId === null) return null;
  if (!entry) return t('contextPanel.browser.spaceAddress');
  const place = entry.machine ?? (entry.placeId === 'docker' ? hub : entry.placeId);
  return `${entry.name} · ${place}`;
};
