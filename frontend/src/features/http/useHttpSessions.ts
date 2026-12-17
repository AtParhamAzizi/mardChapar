import { useRef, useState } from "react";
import { sendHttp, type HttpInput, type HttpOutput } from "../../services/http";
import { errorMessage } from "../../services/workspaces";

export type HttpSession = HttpInput & {
  sending: boolean;
  output: HttpOutput | null;
  error: string;
};

const empty: HttpSession = {
  request: { method: "GET", url: "", query: [], headers: [], body: "", bodyMode: "none", timeoutMs: 30_000 },
  before: "",
  after: "",
  variables: {},
  sending: false,
  output: null,
  error: "",
};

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

  const send = async (id: number) => {
    if (running.current.has(id)) return;
    const { request, before, after, variables } = sessions[id] ?? empty;
    running.current.add(id);
    update(id, { sending: true, error: "", output: null });
    try {
      const output = await sendHttp({ request, before, after, variables });
      if (running.current.has(id)) {
        update(id, { output, variables: output.variables, error: output.error ?? "" });
      }
    } catch (cause) {
      if (running.current.has(id)) update(id, { error: errorMessage(cause) });
    } finally {
      if (running.current.delete(id)) update(id, { sending: false });
    }
  };

  return { session: (id: number) => sessions[id] ?? empty, update, send, forget };
}
