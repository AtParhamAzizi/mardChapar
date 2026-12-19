import type { LanguageQuery, LanguageResult } from "./protocol";

let worker: Worker | undefined;
let nextId = 0;
const pending = new Map<number, (result: LanguageResult) => void>();

export function requestLanguage(query: LanguageQuery, apply: (result: LanguageResult) => void) {
  try {
    if (!worker) {
      worker = new Worker(new URL("./language.worker.ts", import.meta.url), { type: "module" });
      worker.onmessage = ({ data }: MessageEvent<{ id: number; result: LanguageResult }>) => {
        const callback = pending.get(data.id);
        pending.delete(data.id);
        callback?.(data.result);
      };
      worker.onerror = () => {
        worker?.terminate();
        worker = undefined;
        pending.clear();
      };
    }
    const id = ++nextId;
    pending.set(id, apply);
    worker.postMessage({ id, query });
    return () => { pending.delete(id); };
  } catch {
    return () => {};
  }
}
