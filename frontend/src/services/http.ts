import { invoke } from "@tauri-apps/api/core";

export type Field = { name: string; value: string };
export type BodyMode = "none" | "text" | "json" | "xml" | "html" | "javascript" | "form";
export type Json = string | number | boolean | null | Json[] | { [name: string]: Json };
export type Variables = Record<string, Json>;

export type RequestDraft = {
  method: string;
  url: string;
  path: Field[];
  query: Field[];
  headers: Field[];
  body: string;
  bodyMode: BodyMode;
  timeoutMs: number;
};

export type HttpInput = { request: RequestDraft; before: string; after: string; variables: Variables };

export type ResponsePreview = {
  status: number;
  reason: string;
  headers: Field[];
  body: string;
  truncated: boolean;
  binary: boolean;
  previewBytes: number;
  elapsedMs: number;
};

export type ScriptReport = {
  stage: string;
  logs: string[];
  tests: { name: string; passed: boolean; message: string | null }[];
};

export type HttpOutput = {
  response: ResponsePreview | null;
  reports: ScriptReport[];
  variables: Variables;
  error: string | null;
  analyticsWarning: string | null;
};

export const sendHttp = (workspaceId: number, input: HttpInput) => invoke<HttpOutput>("send_http", { workspaceId, input });
export const curlSnippet = (input: HttpInput) => invoke<string>("curl_snippet", { input });
