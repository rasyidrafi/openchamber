import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react';

export function useLibraryRead<T>(read: ((signal: AbortSignal) => Promise<T>) | null) {
  const [value, setValue] = useState<T>();
  const [revision, refresh] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!read) return;
    const controller = new AbortController();
    void read(controller.signal).then((result) => {
      if (!controller.signal.aborted) setValue(result);
    });
    return () => controller.abort();
  }, [read, revision]);
  return {
    value,
    clear: () => setValue(undefined),
    reload: () => { setValue(undefined); refresh(); },
  };
}

export function useLibraryEditorLifetime(onClose?: () => void) {
  const mounted = useRef(false);
  useLayoutEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
      onClose?.();
    };
  }, [onClose]);
  return mounted;
}
