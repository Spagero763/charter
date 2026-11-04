import { useCallback, useEffect, useRef, useState } from "react";
import { getFund, getLog, type Entry, type Fund } from "../lib/chain";

export function useFund(pollMs = 8000) {
  const [fund, setFund] = useState<Fund | null>(null);
  const [log, setLog] = useState<Entry[]>([]);
  const [error, setError] = useState<string | null>(null);
  const timer = useRef<number | undefined>(undefined);

  const refresh = useCallback(async () => {
    try {
      const [f, l] = await Promise.all([getFund(), getLog(80)]);
      setFund(f);
      setLog(l);
      setError(null);
    } catch (e) {
      setError((e as Error).message);
    }
  }, []);

  useEffect(() => {
    refresh();
    timer.current = window.setInterval(refresh, pollMs);
    return () => window.clearInterval(timer.current);
  }, [refresh, pollMs]);

  return { fund, log, error, refresh };
}

// Waits until the guardian finishes a run and the log grows past `entriesBefore`.
export async function waitForRun(entriesBefore: number, onTick?: (f: Fund) => void): Promise<Entry[]> {
  for (let i = 0; i < 50; i++) {
    await new Promise((r) => setTimeout(r, 4000));
    const f = await getFund();
    onTick?.(f);
    if (!f.run && f.entries > entriesBefore) {
      return getLog(f.entries - entriesBefore);
    }
  }
  return [];
}
