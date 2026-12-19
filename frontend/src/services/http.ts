import { invoke } from "@tauri-apps/api/core";

export type Field = { name: string; value: string };
export type RequestHeader = Field & { disabled?: boolean };
export type BodyMode = "none" | "text" | "json" | "xml" | "html" | "javascript" | "form" | "binary";
export type HttpVersion = "auto" | "http1";
export type Authorization = { kind: "none" } | { kind: "basic"; usernameVariable: string; passwordVariable: string }
  | { kind: "digest"; usernameVariable: string; passwordVariable: string }
  | { kind: "bearer"; tokenVariable: string }
  | { kind: "apiKey"; name: string; valueVariable: string; location: "header" | "query" }
  | { kind: "hawk"; idVariable: string; keyVariable: string; includePayloadHash: boolean }
  | { kind: "awsSigV4"; accessKeyVariable: string; secretKeyVariable: string; sessionTokenVariable: string; region: string; service: string }
  | { kind: "edgeGrid"; accessTokenVariable: string; clientTokenVariable: string; clientSecretVariable: string }
  | { kind: "atlassianAsap"; issuer: string; audience: string; keyId: string; subject: string; privateKeyVariable: string }
  | { kind: "oauth1"; consumerKeyVariable: string; consumerSecretVariable: string; tokenVariable: string; tokenSecretVariable: string }
  | { kind: "oauth2"; tokenUrl: string; clientIdVariable: string; clientSecretVariable: string; scope: string; clientAuthentication: "basic" | "body" };
export const MAX_TEST_FILE_BYTES = 1024 * 1024;
export const MAX_CA_FILE_BYTES = 256 * 1024;
export type Json = string | number | boolean | null | Json[] | { [name: string]: Json };
export type Variables = Record<string, Json>;

export type RequestDraft = {
  method: string;
  url: string;
  path: Field[];
  query: Field[];
  headers: RequestHeader[];
  body: string;
  bodyMode: BodyMode;
  timeoutMs: number;
  httpVersion: HttpVersion;
  authorization: Authorization;
};

export type HttpInput = { request: RequestDraft; before: string; after: string; variables: Variables; environmentVariables?: Variables };
export type SnippetFormat = "curl" | "python" | "node";
export type Snippet = { text: string; needsTestFile: boolean };

export type ResponsePreview = {
  status: number;
  reason: string;
  httpVersion: string;
  headers: Field[];
  body: string;
  truncated: boolean;
  binary: boolean;
  previewBytes: number;
  elapsedMs: number;
  headersMs: number;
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
  phase: "prepare" | "beforeScript" | "exchange" | "afterScript" | "complete";
};

function readTestFile(file: File) {
  return new Promise<string>((resolve, reject) => {
    if (file.size > MAX_TEST_FILE_BYTES) {
      reject(new Error("Test files must be 1 MiB or smaller."));
      return;
    }
    const reader = new FileReader();
    const fail = () => reject(new Error("Could not read the test file. Choose it again and retry."));
    reader.onerror = reader.onabort = fail;
    reader.onload = () => {
      const result = reader.result;
      const separator = typeof result === "string" ? result.indexOf(",") : -1;
      if (typeof result === "string" && separator >= 0) resolve(result.slice(separator + 1));
      else fail();
    };
    reader.readAsDataURL(file);
  });
}

export async function sendHttp(workspaceId: number, input: HttpInput, { testFile, caFile, useSessionCookies }: {
  testFile?: File; caFile?: File; useSessionCookies?: boolean;
}) {
  if (caFile && caFile.size > MAX_CA_FILE_BYTES) throw new Error("CA files must be 256 KiB or smaller.");
  const [fileData, caPem] = await Promise.all([
    input.request.bodyMode === "binary" && testFile ? readTestFile(testFile) : undefined,
    caFile?.text().catch(() => { throw new Error("Could not read the CA file. Choose it again and retry."); }),
  ]);
  return invoke<HttpOutput>("send_http", { workspaceId, input: { ...input, fileData, caPem, useSessionCookies } });
}

export const clearSessionCookies = (workspaceId: number) => invoke<void>("clear_session_cookies", { workspaceId });

export const codeSnippet = (input: HttpInput, format: SnippetFormat) => invoke<Snippet>("code_snippet", { input, format });
