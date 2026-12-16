import assert from "node:assert/strict";
import { test } from "node:test";
import { articles, searchArticles } from "../src/features/guide/articles.ts";

test("guide search is case insensitive and includes article body text", () => {
  assert.deepEqual(searchArticles("  SQLITE  directory ").map((item) => item.title), [
    "Find your local data",
  ]);
});

test("guide search shows all articles for blank queries and none for missing terms", () => {
  assert.deepEqual(searchArticles("  "), [...articles]);
  assert.deepEqual(searchArticles("OAuth"), []);
});
