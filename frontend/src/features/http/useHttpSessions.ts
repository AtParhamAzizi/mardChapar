import { useCallback, useEffect, useRef, useState } from "react";
import { loadRequest, type RequestLocation, type SavedRequest } from "../../services/collections";
import { sendHttp, type HttpInput, type HttpOutput } from "../../services/http";
import { errorMessage } from "../../services/workspaces";
import { enabledEnvironmentValues, type SessionEnvironment } from "./variableValues";
import { maxRequestTabs, persistRequestSession, readRequestSession } from "./requestSessionStorage";
export { maxRequestTabs } from "./requestSessionStorage";

export type RequestTab = Pick<HttpInput, "request" | "before" | "after"> & {
  id: number;
  sending: boolean;
  output: HttpOutput | null;
  responseRequestId?: number;
  error: string;
  testFile?: File;
  caFile?: File;
  useSessionCookies?: boolean;
  saved?: SavedRequest;
  preferredCollection?: RequestLocation;
};

type Shared = Pick<HttpInput, "variables"> & {
  environments: SessionEnvironment[];
  activeEnvironment: string;
};
export type HttpSession = RequestTab & Shared;
export type HistoryItem = { id: number; method: string; label: string; time: number; status?: number; elapsed?: number };
type WorkspaceSession = Shared & { tabs: RequestTab[]; active: number; history: HistoryItem[] };

const emptyTab: RequestTab = {
  id: 0,
  request: { method: "GET", url: "", path: [], query: [], headers: [], body: "", bodyMode: "none", timeoutMs: 30_000, httpVersion: "auto", authorization: { kind: "none" } },
  before: "", after: "", sending: false, output: null, error: "",
};
const emptyWorkspace: WorkspaceSession = {
  tabs: [emptyTab], active: 0, variables: {}, environments: [], activeEnvironment: "", history: [],
};

export function hasDraftEdits(tab: RequestTab) {
  const baseline = tab.saved?.content ?? emptyTab;
  return tab.request !== baseline.request || tab.before !== baseline.before || tab.after !== baseline.after;
}

export function useHttpSessions(restoreDrafts: boolean) {
  const [sessions, setSessions] = useState<Record<number, WorkspaceSession>>({});
  const running = useRef(new Map<number, object>());
  const nextTab = useRef(1);
  const nextHistory = useRef(1);
  const restored = useRef(new Set<number>());
  const [persistError, setPersistError] = useState(false);
  const restore = useCallback(async (id: number) => {
    if (restored.current.has(id)) return;
    const cached = readRequestSession(id, restoreDrafts);
    restored.current.add(id);
    if (!cached) return;
    const candidates = await Promise.all(cached.tabs.map(async ({ id: tabId, savedId, draft }) => {
      const saved = savedId === undefined ? undefined : await loadRequest(id, savedId).catch(() => undefined);
      if (savedId !== undefined && !saved && !draft) return undefined;
      return { ...emptyTab, ...(draft ?? saved?.content), id: tabId, saved };
    }));
    const tabs = candidates.filter((tab): tab is NonNullable<typeof tab> => !!tab);
    nextTab.current = Math.max(nextTab.current, ...tabs.map(({ id: tabId }) => tabId + 1));
    if (!restored.current.has(id)) return;
    if (tabs.length) setSessions((previous) => previous[id] ? previous : { ...previous, [id]: {
      ...emptyWorkspace, tabs, active: tabs.some(({ id: tabId }) => tabId === cached.active) ? cached.active : tabs[0].id,
    } });
  }, [restoreDrafts]);
  useEffect(() => {
    function persist() {
      let failed = false;
      for (const [id, state] of Object.entries(sessions)) {
        const tabs = state.tabs.map((tab) => ({
          id: tab.id, savedId: tab.saved?.id,
          draft: restoreDrafts && hasDraftEdits(tab) ? { request: tab.request, before: tab.before, after: tab.after } : undefined,
        })).filter((tab) => tab.savedId !== undefined || tab.draft !== undefined);
        failed = !persistRequestSession(Number(id), tabs.length ? { active: state.active, tabs } : undefined) || failed;
      }
      setPersistError(failed);
    }
    const timer = window.setTimeout(persist, 200);
    window.addEventListener("pagehide", persist);
    return () => { window.clearTimeout(timer); window.removeEventListener("pagehide", persist); };
  }, [sessions, restoreDrafts]);
  const workspace = (id: number) => sessions[id] ?? emptyWorkspace;
  const selected = (id: number) => workspace(id).tabs.find((tab) => tab.id === workspace(id).active) ?? emptyTab;
  function change(id: number, map: (previous: WorkspaceSession) => WorkspaceSession) {
    setSessions((previous) => ({ ...previous, [id]: map(previous[id] ?? emptyWorkspace) }));
  }
  function patchTab(id: number, tabId: number, patch: Partial<HttpSession>) {
    const { variables, environments, activeEnvironment, ...draft } = patch;
    change(id, (state) => ({
      ...state, variables: variables ?? state.variables, environments: environments ?? state.environments,
      activeEnvironment: activeEnvironment ?? state.activeEnvironment,
      tabs: state.tabs.map((tab) => tab.id === tabId ? { ...tab, ...draft } : tab),
    }));
  }
  function forget(id: number) {
    running.current.delete(id);
    restored.current.delete(id);
    persistRequestSession(id);
    setSessions((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }
  function setDraft(id: number, saved?: SavedRequest, preferredCollection?: RequestLocation) {
    if (running.current.has(id)) return;
    const tabId = nextTab.current++;
    change(id, (state) => {
      const existing = saved && state.tabs.find((tab) => tab.saved?.id === saved.id);
      if (existing) return { ...state, active: existing.id };
      const current = state.tabs.find((tab) => tab.id === state.active);
      const reusable = current && !current.saved && !current.output && !current.testFile && !current.caFile && !hasDraftEdits(current);
      const tab = { ...emptyTab, ...(saved?.content ?? {}), id: tabId, saved, preferredCollection };
      if (reusable) return { ...state, active: tabId, tabs: state.tabs.map((item) => item === current ? tab : item) };
      return state.tabs.length >= maxRequestTabs ? state : { ...state, tabs: [...state.tabs, tab], active: tabId };
    });
  }
  function addTab(id: number, duplicate: boolean) {
    if (running.current.has(id)) return;
    const source = selected(id);
    const tabId = nextTab.current++;
    const tab = duplicate ? {
      ...emptyTab, id: tabId, request: source.request, before: source.before, after: source.after,
      preferredCollection: source.saved ? { id: source.saved.collectionId, path: source.saved.folder } : source.preferredCollection,
      testFile: source.testFile, caFile: source.caFile, useSessionCookies: source.useSessionCookies,
    } : { ...emptyTab, id: tabId };
    change(id, (state) => state.tabs.length >= maxRequestTabs ? state :
      { ...state, tabs: [...state.tabs, tab], active: tabId });
  }
  function selectTab(id: number, tabId: number) {
    if (!running.current.has(id)) change(id, (state) => state.tabs.some((tab) => tab.id === tabId)
      ? { ...state, active: tabId } : state);
  }
  function closeTab(id: number, tabId: number) {
    if (running.current.has(id)) return;
    const replacement = nextTab.current++;
    change(id, (state) => {
      const index = state.tabs.findIndex((tab) => tab.id === tabId);
      if (index < 0) return state;
      const tabs = state.tabs.filter((tab) => tab.id !== tabId);
      if (!tabs.length) return { ...state, tabs: [{ ...emptyTab, id: replacement }], active: replacement };
      return { ...state, tabs, active: state.active === tabId ? tabs[Math.max(0, index - 1)].id : state.active };
    });
  }
  function relocate(id: number, requestId: number, collectionId: number, folder: string[]) {
    change(id, (state) => ({ ...state, tabs: state.tabs.map((tab) => tab.saved?.id === requestId
      ? { ...tab, saved: { ...tab.saved, collectionId, folder } } : tab) }));
  }
  async function send(id: number) {
    if (running.current.has(id)) return;
    const tab = selected(id);
    const { request, before, after, testFile, caFile, useSessionCookies } = tab;
    const { variables, environments, activeEnvironment } = workspace(id);
    const environmentVariables = enabledEnvironmentValues(environments.find(({ name }) => name === activeEnvironment));
    const flight = {};
    const item: HistoryItem = {
      id: nextHistory.current++, method: request.method, label: tab.saved?.name ?? "Unsaved request", time: Date.now(),
    };
    function record(response?: HttpOutput["response"]) {
      change(id, (state) => ({ ...state, history: [{
        ...item, status: response?.status, elapsed: response?.elapsedMs,
      }, ...state.history].slice(0, 100) }));
    }
    running.current.set(id, flight);
    patchTab(id, tab.id, { sending: true, error: "", output: null, responseRequestId: undefined });
    try {
      const output = await sendHttp(id, { request, before, after, variables, environmentVariables }, { testFile, caFile, useSessionCookies });
      if (running.current.get(id) === flight) {
        record(output.response);
        patchTab(id, tab.id, {
          output, variables: output.variables, error: output.error ?? "",
          responseRequestId: output.response && !hasDraftEdits(tab) ? tab.saved?.id : undefined,
        });
      }
    } catch (cause) {
      if (running.current.get(id) === flight) {
        record();
        patchTab(id, tab.id, { error: errorMessage(cause) });
      }
    } finally {
      if (running.current.get(id) === flight) {
        running.current.delete(id);
        patchTab(id, tab.id, { sending: false });
      }
    }
  }
  return {
    session: (id: number): HttpSession => {
      const { variables, environments, activeEnvironment } = workspace(id);
      return { ...selected(id), variables, environments, activeEnvironment };
    },
    tabs: (id: number) => workspace(id).tabs,
    history: (id: number) => workspace(id).history,
    clearHistory: (id: number) => change(id, (state) => ({ ...state, history: [] })),
    update: (id: number, patch: Partial<HttpSession>) => patchTab(id, selected(id).id, patch),
    send, forget, setDraft, addTab, selectTab, closeTab, relocate, restore, persistError,
  };
}
