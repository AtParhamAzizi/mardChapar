import assert from "node:assert/strict";
import { readFileSync, readdirSync } from "node:fs";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { test } from "node:test";
import { runInNewContext } from "node:vm";
import { createScriptLanguage } from "../src/features/http/autocomplete/language.ts";
import type { Stage } from "../src/features/http/autocomplete/protocol.ts";
import { indexVariables, templateCompletions } from "../src/features/http/autocomplete/variables.ts";
import { applyEditorChanges } from "../src/features/http/editorEditing.ts";

const directory = dirname(createRequire(import.meta.url).resolve("typescript"));
const libraries = Object.fromEntries(readdirSync(directory).filter((file) => /^lib\..*\.d\.ts$/.test(file))
  .map((file) => ["/" + file, readFileSync(join(directory, file), "utf8")]));
const language = createScriptLanguage(libraries, readFileSync(new URL("../src/services/http.ts", import.meta.url), "utf8"));
const complete = (code: string, stage: Stage = "before", position = code.length) =>
  language({ action: "complete", stage, code, position });
const names = (code: string, stage?: Stage) => complete(code, stage).items.map((item) => item.name);

test("templates use current scopes, including empty values and session overrides", () => {
  const current = indexVariables({ access_token: "", account_id: 0 }, { access_token: true, base_url: "localhost", api_v2: null });
  assert.ok(templateCompletions("{{", 2, current)?.some((item) => item.name === "api_v2"));
  assert.deepEqual(templateCompletions("{{acc", 5, current)?.map(({ name, source, signature }) => [name, source, signature]),
    [["access_token", "Session", "string"], ["account_id", "Session", "number"]]);
  assert.equal(templateCompletions("{{base_url", 10, current)?.[0].text, "{{base_url}}");
  assert.equal(templateCompletions("{{acc", 5, indexVariables({}, { access_token: true }))?.[0].source, "Active environment");
  assert.deepEqual(templateCompletions("{{acc", 5, indexVariables({}, {})), []);
  const source = 'url = "{{ base_url }}" + path;';
  const [item] = templateCompletions(source, source.indexOf("base_url") + 3, current)!;
  assert.equal(source.slice(0, item.start) + item.text + source.slice(item.end), 'url = "{{base_url}}" + path;');
  assert.equal(templateCompletions("{{base_url}}", 12, current), undefined);
});

test("runtime members match the real wrapper and the current hook", () => {
  const runtime = runInNewContext(readFileSync(new URL("../../src-tauri/src/http/script_api.js", import.meta.url), "utf8"));
  const keys = (stage: Stage, expression: string): string[] => JSON.parse(runtime(JSON.stringify({
    request: {}, variables: {}, environment: {}, response: stage === "after" ? { status: 200, headers: [], body: "{}" } : null,
  }), `mc.setvariable("keys", Object.keys(${expression}));`)).variables.keys;
  assert.deepEqual(names("mc.").sort(), keys("before", "mc").sort());
  assert.deepEqual(names("mc.", "after").sort(), keys("after", "mc").filter((key) => key !== "setHeader").sort());
  assert.deepEqual(names("console.").sort(), keys("before", "console").sort());
  assert.deepEqual(names("mc.response."), []);
  assert.ok(names("mc.response.", "after").includes("json"));
  assert.ok(names("mc.response.", "after").includes("status"));
  assert.ok(names("mc.request.headers[0].").includes("value"));
  assert.deepEqual(names("mc.environment."), []);
  assert.deepEqual(names("mc.variables."), []);
  assert.deepEqual(names("mc.collection."), []);
  assert.deepEqual(names("pm."), []);
  assert.deepEqual(names("mc.", "body"), []);
});

test("JavaScript inference, built-ins, incomplete edits and signatures use the language service", () => {
  assert.ok(names("JSON.").includes("parse"));
  assert.ok(names("Math.").includes("max"));
  assert.deepEqual(names("const sample = { value: 1 }; sample."), ["value"]);
  assert.ok(names("const captured = mc.request; captured.").includes("url"));
  assert.ok(names("const token = 'abc';\ntok").includes("token"));
  assert.deepEqual(names("// mc."), []);
  assert.deepEqual(names("'JSON."), []);
  assert.deepEqual(names("mc.setvar"), ["setvariable"]);
  assert.ok(names("mc.set").includes("setHeader"));
  const source = "mc.setvariable";
  const [item] = complete(source, "before", 9).items;
  assert.deepEqual([item.start, item.end], [3, source.length]);
  assert.match(complete("mc.getvariable(").detail?.signature ?? "", /name: string/);
  const hover = language({ action: "hover", stage: "before", code: "mc.getvariable", position: 6 }).detail;
  assert.match(hover?.description ?? "", /falling back to the active environment/);
});

test("JavaScript formatting preserves code behavior and keeps a selection on the same token", () => {
  const code = "function example(){\nreturn {answer:20+22};\n}\nexample().answer";
  const start = code.indexOf("20");
  const edits = language({ action: "format", stage: "before", code, position: start }).changes;
  assert.ok(edits?.length);
  const formatted = applyEditorChanges(code, edits, start, start + 2);
  assert.equal(formatted.text.slice(formatted.start, formatted.end).trim(), "20");
  assert.match(formatted.text, /\n  return \{ answer: 20 \+ 22 \};/);
  assert.equal(runInNewContext(formatted.text), runInNewContext(code));
});

test("syntax diagnostics locate incomplete code and line comments round-trip a selection", () => {
  const code = "const value=;";
  const diagnostics = language({ action: "syntax", stage: "after", code, position: 0 }).issues;
  assert.match(diagnostics?.[0]?.message ?? "", /expression expected/i);
  assert.equal(code[diagnostics?.[0]?.start ?? -1], ";");
  assert.equal(language({ action: "format", stage: "after", code, position: 0 }).changes, undefined);
  const valid = "const value = 1;\nconsole.log(value);";
  function toggle(code: string) {
    const changes = language({ action: "comment", stage: "after", code, position: 0, end: code.length }).changes;
    assert.ok(changes?.length);
    return applyEditorChanges(code, changes, 0, code.length).text;
  }
  const commented = toggle(valid);
  assert.ok(commented.split("\n").every((line) => line.startsWith("//")));
  assert.equal(toggle(commented), valid);
});
