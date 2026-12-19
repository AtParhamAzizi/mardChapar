import { invoke } from "@tauri-apps/api/core";
import type { Variables } from "./http";

export type Theme = "dark" | "light";
export type Workspace = { id: number; name: string; createdAt: string };
export type Snapshot = {
  activeWorkspaceId: number;
  workspaces: Workspace[];
  theme: Theme;
  maxConcurrentRequests: number;
  databasePath: string;
};
export type Change =
  | { kind: "create"; name: string }
  | { kind: "rename"; id: number; name: string }
  | { kind: "select" | "delete"; id: number }
  | { kind: "setTheme"; theme: Theme }
  | { kind: "setConcurrency"; limit: number };

export const loadWorkspaces = () => invoke<Snapshot>("workspace_state");
export const changeWorkspace = (change: Change) =>
  invoke<Snapshot>("mutate_workspace", { change });
export const loadWorkspaceVariables = (workspaceId: number) =>
  invoke<Variables>("workspace_variables", { workspaceId });
export const saveWorkspaceVariables = (workspaceId: number, variables: Variables) =>
  invoke<void>("save_workspace_variables", { workspaceId, variables });

export function errorMessage(error: unknown): string {
  if (error && typeof error === "object" && "message" in error && typeof error.message === "string") {
    return error.message;
  }
  if (typeof error === "string") return error;
  return "The desktop operation failed. Try again.";
}
