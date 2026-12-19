import type { HttpOutput, Variables } from "../../services/http";

export type ExecutionState = "preparing" | "queued" | "running" | "cancelling";
export type RequestExecution = { state: ExecutionState; startedAt?: number };

export type Flight = { id: string; registered: boolean; cancelRequested: boolean; cancelSent: boolean };

export class RequestFlights {
  private readonly active = new Map<string, Flight>();

  begin(workspace: number, tab: number, id: string) {
    const key = this.key(workspace, tab);
    if (this.active.has(key)) return;
    const flight: Flight = { id, registered: false, cancelRequested: false, cancelSent: false };
    this.active.set(key, flight);
    return flight;
  }

  get(workspace: number, tab: number) {
    return this.active.get(this.key(workspace, tab));
  }

  finish(workspace: number, tab: number, flight: Flight) {
    if (this.get(workspace, tab) !== flight) return false;
    this.active.delete(this.key(workspace, tab));
    return true;
  }

  *inWorkspace(workspace: number) {
    const prefix = `${workspace}:`;
    for (const [key, flight] of this.active) {
      if (key.startsWith(prefix)) yield { tab: Number(key.slice(prefix.length)), flight };
    }
  }

  private key(workspace: number, tab: number) {
    return `${workspace}:${tab}`;
  }
}

export function cancelledOutput(): HttpOutput {
  const message = "The request was cancelled before completion.";
  return {
    response: null, reports: [], variables: {}, error: message,
    failure: { code: "REQUEST_CANCELLED", category: "execution", message, stage: "validation", retryable: false },
    analyticsWarning: null, phase: "prepare",
  };
}

export function mergeVariableChanges(current: Variables, initial: Variables, result: Variables): Variables {
  const keys = new Set([...Object.keys(initial), ...Object.keys(result)]);
  let next: Map<string, Variables[string]> | undefined;
  for (const key of keys) {
    if (JSON.stringify(Object.hasOwn(initial, key) ? initial[key] : undefined) ===
        JSON.stringify(Object.hasOwn(result, key) ? result[key] : undefined)) continue;
    next ??= new Map(Object.entries(current));
    if (Object.hasOwn(result, key)) next.set(key, result[key]);
    else next.delete(key);
  }
  return next ? Object.fromEntries(next) : current;
}

export function canCancelWithEscape(key: string, prevented: boolean, blocked: boolean) {
  return key === "Escape" && !prevented && !blocked;
}
