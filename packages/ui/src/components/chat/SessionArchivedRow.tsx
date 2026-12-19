import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { isRestorableOnItsOwn } from '@/sync/session-restore-rule';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';

const selectArchivedAt = (sessionId: string) => (state: ReturnType<typeof useGlobalSessionsStore.getState>) =>
    state.entityById.get(sessionId)?.time?.archived ?? null;

const selectRestorable = (sessionId: string) => (state: ReturnType<typeof useGlobalSessionsStore.getState>) => {
    const session = state.entityById.get(sessionId);
    if (!session?.time?.archived) return true;
    return isRestorableOnItsOwn(session, state.entityById);
};

const selectParentTitle = (sessionId: string) => (state: ReturnType<typeof useGlobalSessionsStore.getState>) => {
    const session = state.entityById.get(sessionId);
    if (!session?.time?.archived || !session.parentID || isRestorableOnItsOwn(session, state.entityById)) return null;
    return state.entityById.get(session.parentID)?.title?.trim() || null;
};

export const SessionArchivedRow: React.FC<{ sessionId: string }> = React.memo(({ sessionId }) => {
    const { t } = useI18n();
    const archivedAt = useGlobalSessionsStore(selectArchivedAt(sessionId));
    const restorable = useGlobalSessionsStore(selectRestorable(sessionId));
    const parentTitle = useGlobalSessionsStore(selectParentTitle(sessionId));
    const unarchiveSession = useSessionUIStore((state) => state.unarchiveSession);
    const [restoring, setRestoring] = React.useState(false);

    const restore = React.useCallback(() => {
        if (restoring) return;
        setRestoring(true);
        void unarchiveSession(sessionId)
            .then((success) => {
                if (success) toast.success(t('sessions.sidebar.session.restore.success'));
                else toast.error(t('sessions.sidebar.session.restore.error'));
            })
            .finally(() => setRestoring(false));
    }, [restoring, sessionId, t, unarchiveSession]);

    if (archivedAt === null) return null;

    return (
        <div role="group" className="flex oc-composer-row min-w-0 items-center gap-2 border-b border-edge ps-3 pe-1.5">
            <Icon name="inbox-unarchive" className="size-3.5 shrink-0 text-muted-foreground" aria-hidden="true" />
            <span className="min-w-0 flex-1 truncate text-sm text-muted-foreground" title={parentTitle ?? undefined}>
                {restorable
                    ? t('chat.archived.text')
                    : parentTitle
                        ? t('chat.archived.parentText', { title: parentTitle })
                        : t('chat.archived.parentUnknownText')}
            </span>
            {restorable ? (
                <span className="inline-flex shrink-0">
                    <Button
                        type="button"
                        variant="ghost"
                        size="sm"
                        disabled={restoring}
                        onClick={restore}
                        onMouseDown={(event) => event.preventDefault()}
                        className="-my-1.5 shrink-0 text-primary/80 hover:bg-transparent hover:text-primary"
                    >
                        {restoring ? <Icon name="loader-4" className="me-1 size-3 animate-spin" aria-hidden="true" /> : null}
                        {t('chat.archived.action')}
                    </Button>
                </span>
            ) : null}
        </div>
    );
});

SessionArchivedRow.displayName = 'SessionArchivedRow';
