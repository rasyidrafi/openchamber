import { Icon } from '@/components/icon/Icon';
import { ButtonTooltip } from '@/components/ui/action-toolbar';
import { Button } from '@/components/ui/button';
import { DropdownMenuTrigger } from '@/components/ui/dropdown-menu';
import { useI18n } from '@/lib/i18n';

export function DiffViewOptionsTrigger() {
  const { t } = useI18n();
  const label = t('diffView.actions.viewOptions');
  return (
    <ButtonTooltip label={label} side="bottom" className="shrink-0">
      <DropdownMenuTrigger asChild>
        <Button variant="ghost" size="sm" className="size-7 p-0" aria-label={label}>
          <Icon name="equalizer-2" className="size-4" />
        </Button>
      </DropdownMenuTrigger>
    </ButtonTooltip>
  );
}
