import React from 'react';
import type { SearchScope } from '@/lib/search/omniQuery';

export function useSidebarSearchState(clearPhoneSearch?: () => void) {
  const [sessionSearchText, setSessionSearchText] = React.useState('');
  const [sessionSearchScope, setSessionSearchScope] = React.useState<SearchScope>('everything');
  const resetSessionSearch = React.useCallback(() => {
    setSessionSearchText('');
    setSessionSearchScope('everything');
    clearPhoneSearch?.();
  }, [clearPhoneSearch]);
  const applySessionSearchText = React.useCallback((text: string) => {
    setSessionSearchText(text);
    if (text === '') setSessionSearchScope('everything');
  }, []);

  return { sessionSearchText, sessionSearchScope, setSessionSearchScope, resetSessionSearch, applySessionSearchText };
}
