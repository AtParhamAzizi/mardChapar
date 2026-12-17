import { invoke } from "@tauri-apps/api/core";

export type LocalApiEndpoint = { baseUrl: string; apiKey: string };

export async function localApi(action: "status" | "start" | "stop") {
  const { endpoint } = await invoke<{ endpoint: LocalApiEndpoint | null }>("local_api", { action });
  return endpoint;
}
