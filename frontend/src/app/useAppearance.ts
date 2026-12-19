import { useLayoutEffect, useState } from "react";
import { useNumericPreference, usePreference } from "./usePreference";
import type { Theme } from "../services/workspaces";

export const palettes = [
  ["dark", "Black Crimson"], ["light", "White Crimson"], ["system", "System"],
  ["midnight", "Midnight"], ["contrast", "High Contrast"],
] as const;
export type Palette = typeof palettes[number][0];

export function useAppearance(theme: Theme, setTheme: (theme: Theme) => Promise<boolean>) {
  const [mode, setMode] = usePreference("palette", "classic", ["classic", "system", "midnight", "contrast"] as const);
  const [accent, setAccent] = usePreference("accent", "crimson", ["crimson", "wine", "rose"] as const);
  const [density, setDensity] = usePreference("density", "comfortable", ["compact", "comfortable"] as const);
  const [motion, setMotion] = usePreference("motion", "system", ["system", "reduced"] as const);
  const [fontSize, setFontSize] = useNumericPreference("editorFontSize", 13, 11, 20);
  const [systemLight, setSystemLight] = useState(() => matchMedia("(prefers-color-scheme: light)").matches);
  useLayoutEffect(() => {
    const media = matchMedia("(prefers-color-scheme: light)");
    const update = () => setSystemLight(media.matches);
    media.addEventListener("change", update);
    update();
    return () => media.removeEventListener("change", update);
  }, []);
  const palette = mode === "classic" ? theme : mode;
  const resolved = palette === "system" ? (systemLight ? "light" : "dark") : palette;
  useLayoutEffect(() => {
    const root = document.documentElement;
    Object.assign(root.dataset, { theme: resolved, accent, density, motion });
    root.style.setProperty("--editor-font-size", `${fontSize}px`);
  }, [resolved, accent, density, motion, fontSize]);
  async function select(value: Palette) {
    if (value === "dark" || value === "light") {
      if (value === theme || await setTheme(value)) setMode("classic");
    } else setMode(value);
  }
  return { palette, resolved, select, accent, setAccent, density, setDensity, motion, setMotion, fontSize, setFontSize };
}

export type Appearance = ReturnType<typeof useAppearance>;
