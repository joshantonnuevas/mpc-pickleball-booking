import { useCallback, useEffect, useRef, useState } from 'react';

/** Load data for the current inputs; exposes loading/error/reload. Ignores stale responses. */
export function useLoader(load, deps) {
  const [state, setState] = useState({ data: null, error: null, loading: true });
  const seq = useRef(0);
  const run = useCallback(() => {
    const id = ++seq.current;
    setState((s) => ({ ...s, loading: true, error: null }));
    return load().then(
      (data) => { if (id === seq.current) setState({ data, error: null, loading: false }); return data; },
      (error) => { if (id === seq.current) setState((s) => ({ ...s, error, loading: false })); },
    );
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, deps);
  useEffect(() => { run(); }, [run]);
  return { ...state, reload: run, setData: (data) => setState((s) => ({ ...s, data })) };
}

/** Toast-style transient message. */
export function useFlash(timeout = 4000) {
  const [flash, setFlash] = useState(null);
  useEffect(() => {
    if (!flash) return undefined;
    const t = setTimeout(() => setFlash(null), timeout);
    return () => clearTimeout(t);
  }, [flash, timeout]);
  return [flash, setFlash];
}
