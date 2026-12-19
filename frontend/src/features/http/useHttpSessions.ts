import { useRef, useState } from "react";
import type { SavedRequest } from "../../services/collections";
import { sendHttp, type HttpInput, type HttpOutput } from "../../services/http";
import { errorMessage } from "../../services/workspaces";
import { enabledEnvironmentValues, type SessionEnvironment } from "./variableValues";

export type HttpSession = Omit<HttpInput, "environmentVariables"> & {
  sending: boolean;
  output: HttpOutput | null;
  responseRequestId?: number;
  error: string;
  testFile?: File;
  caFile?: File;
  useSessionCookies?: boolean;
  saved?: SavedRequest;
  environments: SessionEnvironment[];
  activeEnvironment: string;
};

const empty: HttpSession = {
  request: { method: "GET", url: "", path: [], query: [], headers: [], body: "", bodyMode: "none", timeoutMs: 30_000, httpVersion: "auto", authorization: { kind: "none" } },
  before: "",
  after: "",
  variables: {},
  environments: [],
  activeEnvironment: "",
  sending: false,
  output: null,
  error: "",
};

export function hasDraftEdits(session: HttpSession) {
  const baseline = session.saved?.content ?? empty;
  return session.request !== baseline.request || session.before !== baseline.before || session.after !== baseline.after;
}

export function useHttpSessions() {
  const [sessions, setSessions] = useState<Record<number, HttpSession>>({});
  const running = useRef(new Set<number>());

  const update = (id: number, patch: Partial<HttpSession>) => {
    setSessions((previous) => ({ ...previous, [id]: { ...(previous[id] ?? empty), ...patch } }));
  };

  const forget = (id: number) => {
    running.current.delete(id);
    setSessions((previous) => {
      const next = { ...previous };
      delete next[id];
      return next;
    });
  };

  const setDraft = (id: number, saved?: SavedRequest) => {
    if (running.current.has(id)) return;
    const { request, before, after } = saved?.content ?? empty;
    update(id, { request, before, after, saved, testFile: undefined, caFile: undefined, output: null, responseRequestId: undefined, error: "" });
  };

  const send = async (id: number) => {
    if (running.current.has(id)) return;
    const session = sessions[id] ?? empty;
    const { request, before, after, variables, testFile, caFile, useSessionCookies } = session;
    const environmentVariables = enabledEnvironmentValues(session.environments.find(({ name }) => name === session.activeEnvironment));
    running.current.add(id);
    update(id, { sending: true, error: "", output: null, responseRequestId: undefined });
    try {
      const output = await sendHttp(id, { request, before, after, variables, environmentVariables }, { testFile, caFile, useSessionCookies });
      if (running.current.has(id)) {
        update(id, { output, variables: output.variables, error: output.error ?? "",
          responseRequestId: output.response && !hasDraftEdits(session) ? session.saved?.id : undefined });
      }
    } catch (cause) {
      if (running.current.has(id)) update(id, { error: errorMessage(cause) });
    } finally {
      if (running.current.delete(id)) update(id, { sending: false });
    }
  };

  return { session: (id: number) => sessions[id] ?? empty, update, send, forget, setDraft };
}
