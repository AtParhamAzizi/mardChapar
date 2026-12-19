import { useRef, useState } from "react";
import type { SavedRequest } from "../../services/collections";
import { sendHttp, type HttpInput, type HttpOutput } from "../../services/http";
import { errorMessage } from "../../services/workspaces";
import { enabledEnvironmentValues, type SessionEnvironment } from "./variableValues";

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
export const maxRequestTabs = 20;

export function hasDraftEdits(tab: RequestTab) {
  const baseline = tab.saved?.content ?? emptyTab;
  return tab.request !== baseline.request || tab.before !== baseline.before || tab.after !== baseline.after;
}

export function useHttpSessions() {
  const [sessions, setSessions] = useState<Record<number, WorkspaceSession>>({});
  const running = useRef(new Map<number, object>());
  const nextTab = useRef(1);
  const nextHistory = useRef(1);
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
    setSessions((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }
  function setDraft(id: number, saved?: SavedRequest) {
    if (running.current.has(id)) return;
    const { request, before, after } = saved?.content ?? emptyTab;
    patchTab(id, selected(id).id, {
      request, before, after, saved, testFile: undefined, caFile: undefined,
      output: null, responseRequestId: undefined, error: "",
    });
  }
  function addTab(id: number, duplicate: boolean) {
    if (running.current.has(id)) return;
    const source = selected(id);
    const tabId = nextTab.current++;
    const tab = duplicate ? {
      ...emptyTab, id: tabId, request: source.request, before: source.before, after: source.after,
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
  function relocate(id: number, requestId: number, collectionId: number) {
    change(id, (state) => ({ ...state, tabs: state.tabs.map((tab) => tab.saved?.id === requestId
      ? { ...tab, saved: { ...tab.saved, collectionId } } : tab) }));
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
    send, forget, setDraft, addTab, selectTab, closeTab, relocate,
  };
}
