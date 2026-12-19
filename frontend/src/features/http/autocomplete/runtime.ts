import type { Stage } from "./protocol.ts";

const declarations = `
type McJson = import("./http").Json;
type McDraft = import("./http").RequestDraft;
type McResponse = Readonly<import("./http").ResponsePreview> & {
  /** Parse the response body. Throws for invalid JSON, binary, or truncated previews. */
  json(): McJson;
  /** Read the first matching header by case-insensitive name. */
  header(name: string): string | undefined;
};
interface McApi {
  /** Write a JSON value to the workspace session variables. */
  setvariable(name: string, value: McJson): void;
  /** Read a session variable, falling back to the active environment. */
  getvariable(name: string): McJson | undefined;
  /** Remove a session variable. An environment variable of the same name can still resolve. */
  unsetvariable(name: string): void;
  /** Stop the script if the condition is falsy. */
  assert(condition: unknown, message?: string): void;
  /** Record the result of a synchronous callback. Returning false or throwing fails the test. */
  test(name: string, check: () => unknown): void;
}
declare const console: {
  /** Write values to the script report. */
  log(...values: unknown[]): void;
  /** Write values to the script report. */
  warn(...values: unknown[]): void;
  /** Write values to the script report. */
  error(...values: unknown[]): void;
};
`;

const before = `
declare const mc: McApi & {
  /** The outgoing request. Changes here apply to the request. */
  readonly request: McDraft;
  /** A response is not available before sending. */
  readonly response: null;
  /** Replace a request header by case-insensitive name. Names and values are converted to strings. */
  setHeader(name: string, value: string): void;
};
`;

const after = `
declare const mc: McApi & {
  /** The sent request. Changes here do not affect the completed exchange. */
  readonly request: McDraft;
  /** A bounded preview of the received HTTP response. */
  readonly response: McResponse;
};
`;

export function runtimeDeclarations(stage: Stage) {
  return stage === "body" ? "" : declarations + (stage === "before" ? before : after);
}
