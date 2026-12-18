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
  assert.deepEqual(searchArticles("zzzz-no-such-topic"), []);
});

test("guide search finds both OAuth setup articles", () => {
  assert.deepEqual(searchArticles("OAuth").map((item) => item.title), [
    "Sign a request with OAuth 1.0",
    "Get an OAuth 2.0 token with client credentials",
  ]);
});
