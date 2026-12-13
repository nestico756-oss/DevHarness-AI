import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../config.js";

test("configuration defaults to loopback and a development port", () => {
  assert.deepEqual(loadConfig({}), {
    host: "127.0.0.1",
    port: 3000,
    databaseUrl: undefined,
  });
});

test("configuration rejects invalid ports", () => {
  assert.throws(() => loadConfig({ PORT: "70000" }), /PORT must be an integer/);
});
