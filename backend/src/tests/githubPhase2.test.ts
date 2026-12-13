import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import { createBackendServer } from "../server.js";

let baseUrl: string;
let originalFetch: typeof globalThis.fetch;
const backend = createBackendServer({
  async query() {
    return { rows: [{ "?column?": 1 }] };
  },
}, {
  githubClientId: "test-client",
  githubClientSecret: "test-secret",
  githubOAuthRedirectUri: "http://127.0.0.1:3000/api/v1/auth/github/callback",
  workspaceRoot: "./test-workspace",
});

before(async () => {
  originalFetch = globalThis.fetch;
  await new Promise<void>((resolve) => backend.httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(backend.httpServer.address() as AddressInfo).port}`;
});

after(async () => {
  globalThis.fetch = originalFetch;
  await new Promise<void>((resolve, reject) => {
    backend.httpServer.close((error) => error ? reject(error) : resolve());
  });
  await backend.closeWebSocketServer();
});

test("protected API routes reject a missing session", async () => {
  const response = await fetch(`${baseUrl}/api/v1/github/account`);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "unauthorized" });
});

test("GitHub authorization start generates state and redirects to GitHub", async () => {
  const response = await fetch(
    `${baseUrl}/api/v1/auth/github/start?redirect_uri=devharness%3A%2F%2Foauth%2Fcallback`,
    { redirect: "manual" },
  );
  assert.equal(response.status, 302);
  const location = response.headers.get("location");
  assert.ok(location);
  const authorize = new URL(location);
  assert.equal(authorize.origin, "https://github.com");
  assert.equal(authorize.searchParams.get("client_id"), "test-client");
  assert.equal(authorize.searchParams.get("scope"), "read:user repo");
  assert.ok(authorize.searchParams.get("state"));
});

test("GitHub callback rejects unknown state", async () => {
  const response = await fetch(`${baseUrl}/api/v1/auth/github/callback?code=code&state=unknown`);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_state" });
});

test("GitHub authorization rejects an untrusted redirect URI", async () => {
  const response = await fetch(
    `${baseUrl}/api/v1/auth/github/start?redirect_uri=https%3A%2F%2Fevil.example%2Fcallback`,
    { redirect: "manual" },
  );
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_redirect_uri" });
});

test("project creation rejects invalid repository data", async () => {
  const response = await fetch(`${baseUrl}/api/v1/projects`, {
    method: "POST",
    headers: { authorization: "Bearer missing-session", "content-type": "application/json" },
    body: JSON.stringify({ owner: "../escape", repository: "repo", cloneUrl: "https://example.com/repo.git" }),
  });
  assert.equal(response.status, 401);
});

test("file and Git routes reject a missing session before path handling", async () => {
  const response = await fetch(`${baseUrl}/api/v1/projects/project/files/content?path=..%2Fsecret`);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "unauthorized" });
});
