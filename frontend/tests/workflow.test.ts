import assert from "node:assert/strict";
import { test } from "node:test";
import { findCommands } from "../src/app/commandSearch.ts";
import { queryFromUrl } from "../src/features/http/requestUrl.ts";

test("search ranks exact resource names, finds context and deduplicates by identity", () => {
  const run = () => {};
  const commands = [
    { label: "Go to Settings", run },
    { id: "request:1", label: "Greeting", detail: "GET · Getting started", run },
    { id: "request:2", label: "Greeting", detail: "POST · Staging", run },
    { id: "collection:1", label: "Getting started", run },
    { id: "request:1", label: "Greeting", detail: "Duplicate entry", run },
  ];
  assert.deepEqual(findCommands(commands, "greeting").map(({ id }) => id), ["request:1", "request:2"]);
  assert.equal(findCommands(commands, "greeting post")[0].id, "request:2");
  assert.equal(findCommands(commands, "getting strt")[0].id, "collection:1");
  assert.deepEqual(findCommands(commands, "undefined resource"), []);
});

test("moving URL query rows keeps order, repeated names, encoded values, and fragment", () => {
  assert.deepEqual(queryFromUrl("localhost:8080/items?q=a%2Bb&q=c+d&empty=#section"), {
    url: "localhost:8080/items#section",
    fields: [{ name: "q", value: "a+b" }, { name: "q", value: "c d" }, { name: "empty", value: "" }],
  });
  assert.equal(queryFromUrl("localhost:8080/#section?q=yes"), undefined);
  assert.equal(queryFromUrl("localhost:8080/?q={{value}}"), undefined);
  assert.equal(queryFromUrl("localhost:8080/?q=%zz"), undefined);
});
