import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import type { AddressInfo } from "node:net";
import WebSocket from "ws";
import { createBackendServer } from "../server.js";

let databaseAvailable = true;
const backend = createBackendServer({
  async query() {
    if (!databaseAvailable) throw new Error("database unavailable");
    return { rows: [{ "?column?": 1 }] };
  },
});

let baseUrl: string;

before(async () => {
  await new Promise<void>((resolve) => {
    backend.httpServer.listen(0, "127.0.0.1", resolve);
  });
  const address = backend.httpServer.address() as AddressInfo;
  baseUrl = `http://127.0.0.1:${address.port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    backend.httpServer.close((error) => {
      if (error) reject(error);
      else resolve();
    });
  });
  await backend.closeWebSocketServer();
});

test("GET /health reports liveness without claiming database readiness", async () => {
  const response = await fetch(`${baseUrl}/health`);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), { status: "ok" });
});

test("GET /ready reports database status", async () => {
  const response = await fetch(`${baseUrl}/ready`);

  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), {
    status: "ready",
    database: "connected",
  });

  databaseAvailable = false;
  const unavailableResponse = await fetch(`${baseUrl}/ready`);
  assert.equal(unavailableResponse.status, 503);
  assert.deepEqual(await unavailableResponse.json(), {
    status: "not_ready",
    database: "unavailable",
  });
});

test("unknown routes return 404", async () => {
  const response = await fetch(`${baseUrl}/api/v1/not-implemented`);

  assert.equal(response.status, 404);
  assert.deepEqual(await response.json(), { error: "not_found" });
});

test("WebSocket transport explicitly closes as not implemented", async () => {
  const socketUrl = baseUrl.replace("http:", "ws:") + "/ws";
  const socket = new WebSocket(socketUrl);
  const close = await new Promise<{ code: number; reason: string }>((resolve, reject) => {
    socket.once("close", (code, reason) => {
      resolve({ code, reason: reason.toString() });
    });
    socket.once("error", reject);
  });

  assert.equal(close.code, 1013);
  assert.equal(close.reason, "WebSocket features are not implemented");
});
