import React from 'react';

import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { toast } from '@/components/ui';
import { useI18n } from '@/lib/i18n';
import type { Session } from '@/lib/opencode/model';
import { useSessionUIStore } from '@/sync/session-ui-store';
import { useSessionSelector } from '@/sync/sync-context';
import { useGlobalSessionsStore } from '@/stores/useGlobalSessionsStore';

type LiveSessionFields = {
    hasRecord: boolean;
    archivedAt: number | null;
    parentID: string | null;
};

const selectLiveSessionFields = (session: Session | undefined): LiveSessionFields => ({
    hasRecord: session !== undefined,
    archivedAt: session?.time?.archived ?? null,
    parentID: session?.parentID ?? null,
});

const liveSessionFieldsEqual = (left: LiveSessionFields, right: LiveSessionFields): boolean =>
    left.hasRecord === right.hasRecord
    && left.archivedAt === right.archivedAt
    && left.parentID === right.parentID;

export const SessionArchivedRow: React.FC<{ sessionId: string; directory?: string }> = React.memo(({ sessionId, directory }) => {
    const { t } = useI18n();
    const globalArchivedAt = useGlobalSessionsStore(
        (state) => state.entityById.get(sessionId)?.time?.archived ?? null,
    );
    const globalParentID = useGlobalSessionsStore(
        (state) => state.entityById.get(sessionId)?.parentID ?? null,
    );
    const live = useSessionSelector(sessionId, directory, selectLiveSessionFields, liveSessionFieldsEqual);

    const archivedAt = live.hasRecord ? live.archivedAt : globalArchivedAt;
    const parentID = live.hasRecord ? live.parentID : globalParentID;
    const restorable = useGlobalSessionsStore((state) => {
        if (!parentID) return true;
        const parent = state.entityById.get(parentID);
        return Boolean(parent && !parent.time?.archived);
    });
    const parentTitleValue = useGlobalSessionsStore((state) => (
        parentID ? state.entityById.get(parentID)?.title?.trim() || null : null
    ));
    const parentTitle = restorable ? null : parentTitleValue;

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
