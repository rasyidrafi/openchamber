import type { Session } from '@/lib/opencode/model';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';
import { useSessionSelector } from '@/sync/sync-context';

const selectArchived = (session: Session | undefined) => session && session.time?.archived != null;

export function useSessionArchived(sessionId: string, directory?: string): boolean {
    const live = useSessionSelector(sessionId, directory, selectArchived);
    const global = useGlobalSessionsStore((state) => state.entityById.get(sessionId)?.time?.archived != null);
    return live ?? global;
}
