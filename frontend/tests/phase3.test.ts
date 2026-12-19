import assert from "node:assert/strict";
import test from "node:test";
import { findCommands, rememberCommand } from "../src/app/commandSearch.ts";
import { bracketPairs, findLiteral, indentNewline, jsonIssue, markBrackets } from "../src/features/http/editorEditing.ts";
import { variableAt } from "../src/features/http/requestVariables.ts";
import { markupTokens, smallPng } from "../src/features/http/responseMedia.ts";
import { draftTabLabel, moveTab } from "../src/features/http/tabOrder.ts";
import { compareEnvironments } from "../src/features/http/variableComparison.ts";
import { pastedFields } from "../src/features/http/fieldClipboard.ts";

test("find wraps and indentation splits balanced pairs", () => {
  assert.deepEqual(findLiteral("match other match", "match", 17), { start: 0, end: 5 });
  assert.deepEqual(findLiteral("match other match", "match", 0, true), { start: 12, end: 17 });
  assert.equal(findLiteral("literal", ".*", 0), undefined);
  assert.deepEqual(indentNewline("  {}", 3, 3), { text: "\n    \n  ", caret: 8 });
});

test("JSON diagnosis allows template placeholders without echoing values", () => {
  assert.equal(jsonIssue('{"id": {{user_id}}, "token":"{{key}}"}'), undefined);
  const issue = jsonIssue('{\n"token": "never-echo-this",\n}');
  assert.match(issue ?? "", /Invalid JSON/u);
  assert.ok(!issue?.includes("never-echo-this"));
  const code = '{"value":"]","other":[1]}';
  const pairs = bracketPairs(code);
  assert.equal(pairs.get(code.lastIndexOf("[")), code.lastIndexOf("]"));
  assert.equal(pairs.has(code.indexOf("]")), false);
  const parts = markBrackets([{ value: code }], 0, code.length - 1);
  assert.deepEqual(parts.filter(({ kind }) => kind === "match").map(({ value }) => value), ["{", "}"]);
  assert.equal(parts.map(({ value }) => value).join(""), code);
});

test("environment comparison reports differences without returning values", () => {
  const result = compareEnvironments({
    name: "First", variables: { id: "do-not-display", same: { one: 1, two: 2 }, off: "" }, disabledVariables: ["off"],
  }, { name: "Second", variables: { id: "also-private", same: { two: 2, one: 1 }, off: "", extra: false } });
  assert.deepEqual(result.map(({ status }) => status), ["Only in comparison", "Value differs", "Availability differs", "Same"]);
  assert.ok(!JSON.stringify(result).includes("private"));
  assert.equal(variableAt('x "{{ user_id }}"', 7)?.name, "user_id");
  assert.equal(variableAt("{{incomplete", 4), undefined);
});

test("reordering preserves execution identity and tab labels omit URL credentials and queries", () => {
  const first = { id: 1, execution: { id: "same" } };
  const tabs = [first, { id: 2 }, { id: 3 }];
  assert.deepEqual(moveTab(tabs, 1, 3).map(({ id }) => id), [2, 3, 1]);
  assert.equal(moveTab(tabs, 1, 3).at(-1), first);
  assert.equal(moveTab(tabs, 9, 3), tabs);
  assert.equal(draftTabLabel("https://user:secret@example.test/users?api_key=secret#private"), "https://example.test/users");
});

test("recent commands rank first on blank queries without changing search relevance", () => {
  const commands = ["Open webhooks", "Open request"].map((label) => ({ label, run: () => {} }));
  const remembered = rememberCommand([], commands[1]);
  assert.equal(findCommands(commands, "", 10, remembered)[0], commands[1]);
  assert.equal(findCommands(commands, "whks", 10, remembered)[0], commands[0]);
  assert.equal(rememberCommand(remembered, { id: "var:local:token", ...commands[0] }), remembered);
});

test("PNG previews enforce type, completeness and bounds; markup remains source text", () => {
  const bytes = Buffer.from("iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+/XxoAAAAASUVORK5CYII=", "base64");
  const preview = { body: bytes.toString("hex").match(/../gu)!.join(" "), binary: true, truncated: false, previewBytes: bytes.length };
  assert.equal(smallPng(preview, "image/png"), "data:image/png;base64," + bytes.toString("base64"));
  assert.equal(smallPng(preview, "image/svg+xml"), undefined);
  assert.equal(smallPng({ ...preview, truncated: true }, "image/png"), undefined);
  const markup = '<img src="https://never-load.test/asset"> <script>alert(1)</script>';
  assert.equal(markupTokens(markup).map(({ value }) => value).join(""), markup);
});

test("bulk field paste preserves duplicate names and exact values and enforces capacity", () => {
  assert.deepEqual(pastedFields("tag\t1\r\ntag\t a\tb\n", 2), { rows: [
    { name: "tag", value: "1" }, { name: "tag", value: " a\tb" },
  ] });
  assert.match(pastedFields("tag\t1\ntag\t2", 1)?.error ?? "", /128-row/u);
  assert.equal(pastedFields("single value", 1), undefined);
});
