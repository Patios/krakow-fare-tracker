import assert from "node:assert/strict";
import test from "node:test";
import { parseCollapsedRoutes, withCollapsedRoutes } from "./route-collapse";

test("collapsed routes survive a reload and broken storage expands every card", () => {
  assert.deepEqual([...parseCollapsedRoutes(JSON.stringify(["a", "b", 3, ""]))], ["a", "b"]);
  assert.equal(parseCollapsedRoutes("nope").size, 0);
  assert.equal(parseCollapsedRoutes(JSON.stringify({ a: true })).size, 0);
  assert.equal(parseCollapsedRoutes(null).size, 0);
});

test("collapsing and expanding touch only the given routes", () => {
  const start = new Set(["a"]);
  assert.deepEqual([...withCollapsedRoutes(start, ["b", "c"], true)].sort(), ["a", "b", "c"]);
  assert.deepEqual([...withCollapsedRoutes(start, ["a"], false)], []);
  assert.deepEqual([...start], ["a"]);
});
