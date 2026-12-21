import { SettingsChipGroup } from '@/components/sections/shared/SettingsSection';
import { isVSCodeRuntime } from '@/lib/desktop';
import { useI18n } from '@/lib/i18n';
import { formatShortcutForDisplay, getEffectiveShortcutCombo } from '@/lib/shortcuts';
import { cn } from '@/lib/utils';
import { useUIStore } from '@/stores/useUIStore';
import { setDraftLead } from '@/sync/session-lead';
import { useSessionUIStore } from '@/sync/session-ui-store';

export function DraftKindToggle({ compact = false }: { compact?: boolean }) {
    const { t } = useI18n();
    const lead = useSessionUIStore((state) => state.newSessionDraft.lead === true);
    const shortcutOverrides = useUIStore((state) => state.shortcutOverrides);
    if (isVSCodeRuntime()) return null;

    const shortcut = formatShortcutForDisplay(getEffectiveShortcutCombo('new_lead', shortcutOverrides), '');
    const description = t('chat.draftKind.leadTooltip');

    return (
        <SettingsChipGroup
            size={compact ? 'sm' : 'xs'}
            aria-label={t('chat.draftKind.label')}
            className={cn('shrink-0 flex-nowrap', compact && '[&_button]:typography-micro [&_button]:px-1.5 [&_button]:min-h-9')}
            value={lead ? 'lead' : 'session'}
            onChange={(kind) => setDraftLead(kind === 'lead')}
            options={[
                { value: 'session', label: t('chat.draftKind.session') },
                {
                    value: 'lead',
                    label: t('chat.draftKind.lead'),
                    'aria-description': description,
                    tooltip: <>
                        <span className="block">{description}</span>
                        {shortcut ? <span className="mt-1 block text-muted-foreground">{shortcut}</span> : null}
                    </>,
                },
            ]}
        />
    );
}
