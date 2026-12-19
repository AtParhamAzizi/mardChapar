import tailwindcss from "@tailwindcss/vite";
import react from "@vitejs/plugin-react";
import { defineConfig } from "vite";
import { readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";

function scriptLibraries() {
  const id = "virtual:script-libraries";
  return {
    name: "script-libraries",
    resolveId(source: string) { return source === id ? "\0" + id : undefined; },
    load(source: string) {
      if (source !== "\0" + id) return;
      const directory = dirname(createRequire(import.meta.url).resolve("typescript"));
      const files: Record<string, string> = {};
      function include(name: string) {
        const path = "/lib." + name + ".d.ts";
        if (Object.hasOwn(files, path)) return;
        const contents = readFileSync(join(directory, path.slice(1)), "utf8");
        files[path] = contents;
        for (const match of contents.matchAll(/<reference lib="([^"]+)"/g)) include(match[1]);
      }
      include("es2023");
      return "export default " + JSON.stringify(files);
    },
  };
}

export default defineConfig({
  plugins: [react(), tailwindcss(), scriptLibraries()],
  worker: { plugins: () => [scriptLibraries()] },
  clearScreen: false,
  server: { port: 1420, strictPort: true, host: "localhost" },
});
