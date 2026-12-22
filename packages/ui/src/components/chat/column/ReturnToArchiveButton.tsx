import { Icon } from '@/components/icon/Icon';
import { Button } from '@/components/ui/button';
import { useI18n } from '@/lib/i18n';
import { useSessionArchived } from '../useSessionArchived';

export function ReturnToArchiveButton({ sessionId, directory, onClick }: {
    sessionId: string;
    directory?: string;
    onClick: () => void;
}) {
    const { t } = useI18n();
    const archived = useSessionArchived(sessionId, directory);
    if (!archived) return null;

    return (
        <Button variant="outline" size="xs" onClick={onClick} className="!font-normal bg-[var(--surface-background)]/95">
            <Icon name="arrow-left" className="h-4 w-4" />
            {t('sessions.archivePage.title')}
        </Button>
    );
}
