import { useEffect, useState } from "react";

export function usePreference<T extends string>(key: string, fallback: T, values: readonly T[]) {
  return useStoredPreference(key, fallback, (stored) => values.find((candidate) => candidate === stored));
}

export function useNumericPreference(key: string, fallback: number, min: number, max: number) {
  return useStoredPreference(key, fallback, (stored) => {
    if (!stored || !/^\d+$/u.test(stored)) return;
    const candidate = Number(stored);
    if (candidate >= min && candidate <= max) return candidate;
  });
}

function useStoredPreference<T extends string | number>(key: string, fallback: T, decode: (stored: string | null) => T | undefined) {
  const [value, setValue] = useState<T>(() => {
    try {
      const stored = localStorage.getItem("mardchapar." + key);
      return decode(stored) ?? fallback;
    } catch {
      return fallback;
    }
  });
  useEffect(() => {
    try { localStorage.setItem("mardchapar." + key, String(value)); } catch { return; }
  }, [key, value]);
  return [value, setValue] as const;
}
