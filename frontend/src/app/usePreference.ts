import { useEffect, useState } from "react";

export function usePreference<T extends string>(key: string, fallback: T, values: readonly T[]) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem("mardchapar." + key);
      return values.find((candidate) => candidate === stored) ?? fallback;
    } catch {
      return fallback;
    }
  });
  useEffect(() => {
    try { localStorage.setItem("mardchapar." + key, value); } catch { return; }
  }, [key, value]);
  return [value, setValue] as const;
}
