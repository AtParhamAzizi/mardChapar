import { invoke } from "@tauri-apps/api/core";
import type { HttpInput } from "./http";

export type RequestTemplate = Pick<HttpInput, "request" | "before" | "after">;
export type Collection = { id: number; name: string; requests: { id: number; name: string; method: string }[] };
export type SavedRequest = { id: number; collectionId: number; name: string; content: RequestTemplate };
export type CollectionChange = { kind: "create"; name: string } | { kind: "rename"; id: number; name: string };
export type SaveRequest = {
  id: number | null;
  name: string;
  target: { kind: "existing"; id: number } | { kind: "new"; name: string };
  content: RequestTemplate;
};

export const listCollections = (workspaceId: number) => invoke<Collection[]>("list_collections", { workspaceId });
export const mutateCollection = (workspaceId: number, change: CollectionChange) =>
  invoke<void>("mutate_collection", { workspaceId, change });
export const loadRequest = (workspaceId: number, id: number) => invoke<SavedRequest>("load_request", { workspaceId, id });
export const saveRequest = (workspaceId: number, input: SaveRequest) =>
  invoke<SavedRequest>("save_request", { workspaceId, input });
