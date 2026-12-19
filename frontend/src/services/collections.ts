import { invoke } from "@tauri-apps/api/core";
import type { HttpInput } from "./http";

export type RequestTemplate = Pick<HttpInput, "request" | "before" | "after">;
export type Collection = { id: number; name: string; folders: string[][]; requests: { id: number; name: string; method: string; folder: string[] }[] };
export type SavedRequest = { id: number; collectionId: number; name: string; content: RequestTemplate; folder: string[] };
export type RequestLocation = { id: number; path?: string[] };
export function existingTarget({ id, path }: RequestLocation): SaveRequest["target"] {
  return path?.length ? { kind: "folder", id, path } : { kind: "existing", id };
}
export type ResponseExample = { id: number; name: string; status: number; body: string };
export type ExampleChange = ({ kind: "save" } & Omit<ResponseExample, "id">) | { kind: "delete"; id: number };
export type CollectionChange = { kind: "create"; name: string } | { kind: "rename"; id: number; name: string }
  | { kind: "describe"; id: number; description: string } | { kind: "import"; name: string; document: string }
  | { kind: "createFolder"; id: number; parent: string[]; name: string };
export type SaveRequest = {
  id: number | null;
  name: string;
  target: { kind: "existing"; id: number } | { kind: "folder"; id: number; path: string[] } | { kind: "new"; name: string };
  content: RequestTemplate;
};

export const listCollections = (workspaceId: number) => invoke<Collection[]>("list_collections", { workspaceId }).then((items) =>
  items.map((item) => ({ ...item, requests: item.requests.map((request) => ({ ...request, folder: request.folder ?? [] })) })));
export const mutateCollection = (workspaceId: number, change: CollectionChange) =>
  invoke<void>("mutate_collection", { workspaceId, change });
export const collectionDescription = (workspaceId: number, id: number) =>
  invoke<string>("collection_description", { workspaceId, id });
export const exportCollection = (workspaceId: number, id: number) =>
  invoke<string>("export_collection", { workspaceId, id });
export const loadRequest = (workspaceId: number, id: number) => invoke<SavedRequest>("load_request", { workspaceId, id });
export const saveRequest = (workspaceId: number, input: SaveRequest) =>
  invoke<SavedRequest>("save_request", { workspaceId, input });
export const listExamples = (workspaceId: number, requestId: number) =>
  invoke<ResponseExample[]>("list_examples", { workspaceId, requestId });
export const mutateExample = (workspaceId: number, requestId: number, change: ExampleChange) =>
  invoke<ResponseExample[]>("mutate_example", { workspaceId, requestId, change });
