import { useCallback, useEffect, useRef, useState } from "react";
import { loadRequest, type RequestLocation, type SavedRequest } from "../../services/collections";
import { cancelHttp, sendHttp, type HttpInput, type HttpOutput, type Variables } from "../../services/http";
import { cancelledOutput, mergeVariableChanges, RequestFlights, type Flight, type RequestExecution } from "./requestExecution";
import { enabledEnvironmentValues, type SessionEnvironment } from "./variableValues";
import { maxRequestTabs, persistRequestSession, readRequestSession } from "./requestSessionStorage";
import { moveTab } from "./tabOrder";
import { loadWorkspaceVariables, saveWorkspaceVariables } from "../../services/workspaces";
export { maxRequestTabs } from "./requestSessionStorage";

export type RequestTab = Pick<HttpInput, "request" | "before" | "after"> & {
  id: number;
  sending: boolean;
  execution?: RequestExecution;
  lastAttempt?: HttpOutput;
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
export type HistoryItem = { id: number; method: string; label: string; time: number; status?: number; elapsed?: number; outcome?: "cancelled" | "timedOut" };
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
  const running = useRef(new RequestFlights());
  const nextTab = useRef(1);
  const nextHistory = useRef(1);
  const restored = useRef(new Set<number>());
  const savedVariables = useRef(new Map<number, Variables>());
  const savingVariables = useRef(new Set<number>());
  const [variableLoadErrors, setVariableLoadErrors] = useState<Record<number, boolean>>({});
  const [variableSaveErrors, setVariableSaveErrors] = useState<Record<number, boolean>>({});
  const [persistError, setPersistError] = useState(false);
  const restore = useCallback(async (id: number) => {
    if (restored.current.has(id)) return;
    const cached = readRequestSession(id, restoreDrafts);
    restored.current.add(id);
    const stored = await loadWorkspaceVariables(id).catch(() => undefined);
    if (!restored.current.has(id)) return;
    if (!stored) {
      restored.current.delete(id);
      setVariableLoadErrors((errors) => ({ ...errors, [id]: true }));
      return;
    }
    const candidates = await Promise.all((cached?.tabs ?? []).map(async ({ id: tabId, savedId, draft }) => {
      const saved = savedId === undefined ? undefined : await loadRequest(id, savedId).catch(() => undefined);
      if (savedId !== undefined && !saved && !draft) return undefined;
      return { ...emptyTab, ...(draft ?? saved?.content), id: tabId, saved };
    }));
    const tabs = candidates.filter((tab): tab is NonNullable<typeof tab> => !!tab);
    nextTab.current = Math.max(nextTab.current, ...tabs.map(({ id: tabId }) => tabId + 1));
    if (!restored.current.has(id)) return;
    savedVariables.current.set(id, stored);
    const active = cached?.active;
    setSessions((previous) => ({ ...previous, [id]: {
      ...emptyWorkspace, variables: stored, ...(tabs.length ? {
        tabs, active: active !== undefined && tabs.some(({ id: tabId }) => tabId === active) ? active : tabs[0].id,
      } : {}),
    } }));
  }, [restoreDrafts]);
  useEffect(() => {
    for (const [key, { variables }] of Object.entries(sessions)) {
      const id = Number(key);
      if (savedVariables.current.get(id) === variables || savingVariables.current.has(id) || variableSaveErrors[id]) continue;
      savingVariables.current.add(id);
      const settle = (failed: boolean) => {
        savingVariables.current.delete(id);
        if (!savedVariables.current.has(id)) return;
        if (!failed) savedVariables.current.set(id, variables);
        setVariableSaveErrors((errors) => ({ ...errors, [id]: failed }));
      };
      void saveWorkspaceVariables(id, variables).then(() => settle(false), () => settle(true));
    }
  }, [sessions, variableSaveErrors]);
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
    for (const { tab, flight } of running.current.inWorkspace(id)) {
      flight.cancelRequested = true;
      deliverCancellation(id, tab, flight);
      running.current.finish(id, tab, flight);
    }
    restored.current.delete(id);
    savedVariables.current.delete(id);
    persistRequestSession(id);
    setSessions((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
  }
  function setDraft(id: number, saved?: SavedRequest, preferredCollection?: RequestLocation) {
    const tabId = nextTab.current++;
    change(id, (state) => {
      const existing = saved && state.tabs.find((tab) => tab.saved?.id === saved.id);
      if (existing) return { ...state, active: existing.id };
      const current = state.tabs.find((tab) => tab.id === state.active);
      const reusable = current && !current.sending && !current.saved && !current.output && !current.testFile && !current.caFile && !hasDraftEdits(current);
      const tab = { ...emptyTab, ...(saved?.content ?? {}), id: tabId, saved, preferredCollection };
      if (reusable) return { ...state, active: tabId, tabs: state.tabs.map((item) => item === current ? tab : item) };
      return state.tabs.length >= maxRequestTabs ? state : { ...state, tabs: [...state.tabs, tab], active: tabId };
    });
  }
  function addTab(id: number, duplicate: boolean) {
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
    change(id, (state) => state.tabs.some((tab) => tab.id === tabId)
      ? { ...state, active: tabId } : state);
  }
  function closeTab(id: number, tabId: number) {
    const flight = running.current.get(id, tabId);
    if (flight) {
      requestCancellation(id, tabId, flight);
      running.current.finish(id, tabId, flight);
    }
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
  function deliverCancellation(id: number, tabId: number, flight: Flight) {
    if (!flight.registered || !flight.cancelRequested || flight.cancelSent) return;
    flight.cancelSent = true;
    void cancelHttp({ workspaceId: id, tabId, executionId: flight.id }).catch(() => {
      flight.cancelSent = false;
      flight.cancelRequested = false;
      if (running.current.get(id, tabId) === flight) {
        patchTab(id, tabId, { execution: { state: "running", startedAt: performance.now() },
          error: "Could not reach the request worker to cancel. Try again." });
      }
    });
  }
  function requestCancellation(id: number, tabId: number, flight: Flight) {
    if (flight.cancelRequested) return;
    flight.cancelRequested = true;
    patchTab(id, tabId, { execution: { state: "cancelling" } });
    deliverCancellation(id, tabId, flight);
  }
  function cancel(id: number) {
    const { id: tabId } = selected(id);
    const flight = running.current.get(id, tabId);
    if (flight) requestCancellation(id, tabId, flight);
  }
  async function send(id: number) {
    const tab = selected(id);
    const flight = running.current.begin(id, tab.id, crypto.randomUUID());
    if (!flight) return;
    const { request, before, after, testFile, caFile, useSessionCookies } = tab;
    const { variables, environments, activeEnvironment } = workspace(id);
    const environmentVariables = enabledEnvironmentValues(environments.find(({ name }) => name === activeEnvironment));
    const item: HistoryItem = {
      id: nextHistory.current++, method: request.method, label: tab.saved?.name ?? "Unsaved request", time: Date.now(),
    };
    const settle = (output: HttpOutput) => {
      if (!running.current.finish(id, tab.id, flight)) return;
      const code = output.failure?.code;
      const cancelled = code === "REQUEST_CANCELLED";
      const outcome: HistoryItem["outcome"] = cancelled ? "cancelled" : code === "REQUEST_TIMEOUT" || code === "CONNECTION_TIMEOUT" ? "timedOut" : undefined;
      const response = output.response;
      change(id, (state) => ({
        ...state,
        variables: cancelled || !Object.keys(output.variables).length && output.phase === "prepare" && !!output.failure
          ? state.variables : mergeVariableChanges(state.variables, variables, output.variables),
        history: [{ ...item, outcome, status: response?.status, elapsed: response?.elapsedMs }, ...state.history].slice(0, 100),
        tabs: state.tabs.map((current) => current.id !== tab.id ? current : {
          ...current, sending: false, execution: undefined, error: "", lastAttempt: output.failure ? output : undefined,
          output: cancelled ? current.output : output,
          responseRequestId: cancelled ? current.responseRequestId : response && !hasDraftEdits(tab) ? tab.saved?.id : undefined,
        }),
      }));
    };
    patchTab(id, tab.id, { sending: true, execution: { state: "preparing" }, error: "", lastAttempt: undefined });
    try {
      const identity = { executionId: flight.id, workspaceId: id, tabId: tab.id };
      const output = await sendHttp(identity, { request, before, after, variables, environmentVariables },
        { testFile, caFile, useSessionCookies }, (update) => {
          if (update.executionId !== flight.id || update.workspaceId !== id || update.tabId !== tab.id) return;
          flight.registered = true;
          deliverCancellation(id, tab.id, flight);
          if (running.current.get(id, tab.id) === flight && !flight.cancelRequested) {
            patchTab(id, tab.id, { execution: { state: update.state, startedAt: update.state === "running" ? performance.now() : undefined } });
          }
        }, () => flight.cancelRequested);
      settle(output ?? cancelledOutput());
    } catch (cause) {
      if (flight.cancelRequested && !flight.registered) { settle(cancelledOutput()); return; }
      if (!running.current.finish(id, tab.id, flight)) return;
      const error = cause instanceof Error && ["Test files must be 1 MiB or smaller.", "CA files must be 256 KiB or smaller.",
        "Could not read the test file. Choose it again and retry.", "Could not read the CA file. Choose it again and retry."].includes(cause.message)
        ? cause.message : "The desktop request worker could not complete the operation. Try again.";
      patchTab(id, tab.id, { sending: false, execution: undefined, error });
    }
  }
  return {
    session: (id: number): HttpSession => {
      const { variables, environments, activeEnvironment } = workspace(id);
      return { ...selected(id), variables, environments, activeEnvironment };
    },
    tabs: (id: number) => workspace(id).tabs,
    history: (id: number) => workspace(id).history,
    variableLoadStatus: (id: number) => sessions[id] ? "ready" : variableLoadErrors[id] ? "failed" : "loading",
    variableSaveStatus: (id: number) => variableSaveErrors[id] ? "failed" :
      sessions[id] && sessions[id].variables !== savedVariables.current.get(id) ? "saving" : "saved",
    reloadVariables: (id: number) => {
      setVariableLoadErrors((errors) => ({ ...errors, [id]: false }));
      void restore(id);
    },
    retrySaveVariables: (id: number) => setVariableSaveErrors((errors) => ({ ...errors, [id]: false })),
    clearHistory: (id: number) => change(id, (state) => ({ ...state, history: [] })),
    update: (id: number, patch: Partial<HttpSession>) => patchTab(id, selected(id).id, patch),
    reorderTab: (id: number, tab: number, target: number) => change(id, (state) => {
      const tabs = moveTab(state.tabs, tab, target);
      return tabs === state.tabs ? state : { ...state, tabs };
    }),
    send, cancel, forget, setDraft, addTab, selectTab, closeTab, relocate, restore, persistError,
  };
}
