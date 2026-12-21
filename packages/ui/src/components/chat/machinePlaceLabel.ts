import type { useI18n } from '@/lib/i18n';
import { currentHubName } from '@/hooks/useHub';

export function machinePlaceLabel(t: ReturnType<typeof useI18n>['t'], machine: string | undefined, chosenByAuto?: true): string | undefined {
  if (chosenByAuto) {
    return t('chat.dispatchedSession.autoChoseMachine', { machine: machine ?? currentHubName() });
  }
  return machine ? t('chat.dispatchedSession.onMachine', { machine }) : undefined;
}
