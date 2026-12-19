import assert from "node:assert/strict";
import { test } from "node:test";
import type { RequestDraft } from "../src/services/http.ts";
import { inspectRequestVariables } from "../src/features/http/requestVariables.ts";
import { environmentNameError, readSharedEnvironment, shareEnvironment } from "../src/features/http/variableValues.ts";

test("the request inspector reports scope and empty values without exposing values", () => {
  const draft: RequestDraft = {
    method: "POST", url: "{{host}}/:id/{{missing}}", timeoutMs: 1000, httpVersion: "auto",
    path: [{ name: "id", value: "{{id}}" }], query: [{ name: "{{key}}", value: "{{id}}" }],
    headers: [{ name: "X-Request", value: "{{$guid}}" }, { name: "X-Disabled", value: "{{unused}}", disabled: true }],
    body: "{{id}} {{constructor}}", bodyMode: "text", authorization: { kind: "bearer", tokenVariable: "token" },
  };
  const references = inspectRequestVariables(draft, { id: "", token: 123 }, { host: "localhost", id: "local", key: "q" });
  assert.deepEqual(references.map(({ name, source, issue }) => [name, source, issue]), [
    ["host", "Active environment", ""], ["missing", "Missing", ""],
    ["key", "Active environment", ""], ["id", "Session", "Empty value"],
    ["$guid", "Dynamic", ""], ["constructor", "Missing", ""],
    ["token", "Session", "Authorization needs text"],
  ]);
  assert.deepEqual(references.find(({ name }) => name === "id")?.fields, ["Query", "Path", "Body"]);
  assert.equal(references.find(({ name }) => name === "id")?.overrides, true);
  assert.ok(!JSON.stringify(references).includes("localhost"));
});

test("shared environments carry only selected own properties and preserve JSON types", () => {
  const variables = { route: { ids: [1, 2] }, private: "omit me", ["__proto__"]: "ordinary key" };
  const exported = shareEnvironment("Local", variables, ["route", "__proto__", "toString"]);
  assert.deepEqual(readSharedEnvironment(exported), {
    name: "Local", variables: { route: { ids: [1, 2] }, ["__proto__"]: "ordinary key" },
  });
  assert.ok(!exported.includes("omit me"));
});

test("environment import rejects malformed, foreign and oversized data", () => {
  assert.throws(() => readSharedEnvironment("{"), /valid environment JSON/);
  assert.throws(() => readSharedEnvironment('{"name":"Local","values":[]}'), /Share environment dialog/);
  assert.throws(() => readSharedEnvironment(shareEnvironment("Local", { "{{bad}}": 1 }, ["{{bad}}"])), /invalid variable name/);
  assert.throws(() => readSharedEnvironment(shareEnvironment("Local", { text: "x".repeat(65536) }, ["text"])), /64 KiB/);
  assert.ok(environmentNameError(" local ", ["Local"]));
});
