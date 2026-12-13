import { createServer, type Server } from "node:http";
import { WebSocketServer } from "ws";
import { loadConfig } from "./config.js";
import { createDatabasePool } from "./database.js";

export interface Queryable {
  query(sql: string): Promise<unknown>;
}

export interface BackendServer {
  httpServer: Server;
  closeWebSocketServer: () => Promise<void>;
}

function sendJson(
  response: import("node:http").ServerResponse,
  statusCode: number,
  body: object,
): void {
  response.writeHead(statusCode, { "content-type": "application/json; charset=utf-8" });
  response.end(JSON.stringify(body));
}

export function createBackendServer(database: Queryable): BackendServer {
  const httpServer = createServer(async (request, response) => {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;

    if (request.method === "GET" && pathname === "/health") {
      sendJson(response, 200, { status: "ok" });
      return;
    }

    if (request.method === "GET" && pathname === "/ready") {
      try {
        await database.query("SELECT 1");
        sendJson(response, 200, { status: "ready", database: "connected" });
      } catch {
        sendJson(response, 503, { status: "not_ready", database: "unavailable" });
      }
      return;
    }

    sendJson(response, 404, { error: "not_found" });
  });

  const webSocketServer = new WebSocketServer({
    noServer: true,
    maxPayload: 16 * 1024,
  });

  httpServer.on("upgrade", (request, socket, head) => {
    const pathname = new URL(request.url ?? "/", "http://localhost").pathname;
    if (pathname !== "/ws") {
      socket.write("HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n");
      socket.destroy();
      return;
    }

    webSocketServer.handleUpgrade(request, socket, head, (connection) => {
      webSocketServer.emit("connection", connection, request);
    });
  });

  webSocketServer.on("connection", (connection) => {
    connection.close(1013, "WebSocket features are not implemented");
  });

  return {
    httpServer,
    closeWebSocketServer: () => new Promise((resolve, reject) => {
      webSocketServer.close((error) => {
        if (error) reject(error);
        else resolve();
      });
    }),
  };
}

async function start(): Promise<void> {
  const config = loadConfig();
  const pool = createDatabasePool(config.databaseUrl);
  const backend = createBackendServer(pool);

  backend.httpServer.listen(config.port, config.host, () => {
    console.log(`DevHarness backend listening on http://${config.host}:${config.port}`);
  });

  const shutdown = () => {
    backend.httpServer.close((error) => {
      if (error) {
        console.error("Failed to close HTTP server", error);
        process.exitCode = 1;
      }
      void backend.closeWebSocketServer()
        .then(() => pool.end())
        .catch((closeError: unknown) => {
          console.error("Failed to close backend resources", closeError);
          process.exitCode = 1;
        });
    });
  };

  process.once("SIGINT", shutdown);
  process.once("SIGTERM", shutdown);
}

if (import.meta.url === `file://${process.argv[1]}`) {
  start().catch((error: unknown) => {
    console.error("Backend startup failed", error);
    process.exitCode = 1;
  });
}
