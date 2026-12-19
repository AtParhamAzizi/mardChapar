import assert from "node:assert/strict";
import { test } from "node:test";
import { formatJson } from "../src/features/http/formatJson.ts";

test("formatting retains duplicate keys, escaped strings and exact number lexemes", () => {
  const raw = String.raw`{"id":90071992547409917,"id":1e+400,"s":"a , } \" b","a":[{},[], -0]}`;
  assert.equal(formatJson(raw), [
    "{", '  "id": 90071992547409917,', '  "id": 1e+400,', String.raw`  "s": "a , } \" b",`,
    '  "a": [', "    {},", "    [],", "    -0", "  ]", "}",
  ].join("\n"));
  assert.throws(() => formatJson('{"id": }'), SyntaxError);
});
