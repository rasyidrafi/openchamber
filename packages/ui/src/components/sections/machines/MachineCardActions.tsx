import { Icon } from '@/components/icon/Icon';
import { KNOWLEDGE_ICON_BUTTON_CLASS } from '@/components/session/project-context/knowledgeRowStyle';
import { useDeviceInfo } from '@/lib/device';
import { useI18n } from '@/lib/i18n';
import { cn } from '@/lib/utils';

export function MachineCardActions({ name, disabled, rename, remove }: {
  name: string; disabled: boolean; rename?: () => void; remove?: () => void;
}) {
  const { t } = useI18n();
  const { isMobile } = useDeviceInfo();
  const button = cn(KNOWLEDGE_ICON_BUTTON_CLASS, 'pointer-coarse:size-9');
  return <div role="group" aria-label={name} className={cn('ms-auto flex h-7 shrink-0 items-center gap-0.5 pointer-coarse:h-9',
    !isMobile && 'opacity-0 group-[:hover]/machine:opacity-100 has-[:focus-visible]:opacity-100 pointer-coarse:opacity-100')}>
    {rename && <button type="button" disabled={disabled} onClick={rename} className={button}
      aria-label={t('settings.scope.rename')} title={t('settings.scope.rename')}>
      <Icon name="edit-2" className="size-3.5" />
    </button>}
    {remove && <button type="button" disabled={disabled} onClick={remove}
      className={cn(button, 'hover:text-destructive focus-visible:text-destructive')}
      aria-label={t('settings.machines.removeTitle', { name })} title={t('settings.machines.remove')}>
      <Icon name="delete-bin" className="size-3.5" />
    </button>}
  </div>;
}
