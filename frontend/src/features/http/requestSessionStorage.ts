import type { RequestTemplate } from "../../services/collections";

export type TabSnapshot = { id: number; savedId?: number; draft?: RequestTemplate };
export type WorkspaceSnapshot = { active: number; tabs: TabSnapshot[] };
export const maxRequestTabs = 20;
const prefix = "mardchapar.request-session.v1.";

export function readRequestSession(workspace: number, restoreDrafts: boolean): WorkspaceSnapshot | undefined {
  try {
    const cached = JSON.parse(localStorage.getItem(prefix + workspace) ?? "null") as WorkspaceSnapshot | null;
    if (!cached || !Array.isArray(cached.tabs)) return;
    const ids = new Set<number>();
    const tabs = cached.tabs.slice(0, maxRequestTabs).filter((tab) => {
      if (!tab || !Number.isSafeInteger(tab.id) || tab.id < 0 || ids.has(tab.id)) return false;
      ids.add(tab.id);
      return true;
    }).map(({ id, savedId, draft }) => ({
      id,
      savedId: Number.isSafeInteger(savedId) && savedId! > 0 ? savedId : undefined,
      draft: restoreDrafts && typeof draft?.request?.url === "string" &&
        Array.isArray(draft.request.query) && Array.isArray(draft.request.headers) && Array.isArray(draft.request.path) &&
        typeof draft.before === "string" && typeof draft.after === "string" ? draft : undefined,
    }));
    return tabs.length ? { active: cached.active, tabs } : undefined;
  } catch { return undefined; }
}

export function persistRequestSession(workspace: number, snapshot?: WorkspaceSnapshot) {
  try {
    if (snapshot) localStorage.setItem(prefix + workspace, JSON.stringify(snapshot));
    else localStorage.removeItem(prefix + workspace);
    return true;
  } catch { return false; }
}

export function clearRestoredDrafts() {
  for (const key of Object.keys(localStorage)) {
    if (!key.startsWith(prefix)) continue;
    const workspace = Number(key.slice(prefix.length));
    const snapshot = readRequestSession(workspace, false);
    if (!persistRequestSession(workspace, snapshot)) return false;
  }
  return true;
}
