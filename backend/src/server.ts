import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { randomBytes } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, realpath, stat } from "node:fs/promises";
import path from "node:path";
import { WebSocketServer } from "ws";
import { loadConfig, type ServerConfig } from "./config.js";
import { createDatabasePool, initializeDatabase, type DatabaseQueryable } from "./database.js";

export interface Queryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export interface BackendServer {
  httpServer: Server;
  closeWebSocketServer: () => Promise<void>;
  loadProjects: () => Promise<void>;
}

interface AuthSession {
  accessToken: string;
  login: string;
}

interface ProjectRecord {
  id: string;
  owner: string;
  repository: string;
  cloneUrl: string;
  defaultBranch: string;
  private: boolean;
  localPath: string;
  syncStatus: "cloning" | "ready" | "error";
  createdAt: string;
  error?: string;
}

interface PendingAuthorization {
  createdAt: number;
  redirectUri: string;
  state: string;
}

function sendJson(response: ServerResponse, statusCode: number, body: object): void {
  response.writeHead(statusCode, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
  });
  response.end(JSON.stringify(body));
}

function readBody(request: IncomingMessage): Promise<Record<string, unknown>> {
  return new Promise((resolve, reject) => {
    const chunks: Buffer[] = [];
    let size = 0;
    request.on("data", (chunk: Buffer) => {
      size += chunk.length;
      if (size > 64 * 1024) {
        reject(new Error("request_too_large"));
        return;
      }
      chunks.push(chunk);
    });
    request.on("end", () => {
      try {
        const text = Buffer.concat(chunks).toString("utf8");
        resolve(text ? JSON.parse(text) as Record<string, unknown> : {});
      } catch {
        reject(new Error("invalid_json"));
      }
    });
    request.on("error", reject);
  });
}

function bearerToken(request: IncomingMessage): string | undefined {
  const authorization = request.headers.authorization;
  if (!authorization?.startsWith("Bearer ")) return undefined;
  return authorization.slice("Bearer ".length).trim() || undefined;
}

function runCommand(
  command: string,
  args: string[],
  options: { cwd?: string; env?: NodeJS.ProcessEnv; timeoutMs?: number } = {},
): Promise<{ stdout: string; stderr: string }> {
  return new Promise((resolve, reject) => {
    const child = spawn(command, args, {
      cwd: options.cwd,
      env: options.env ?? process.env,
      windowsHide: true,
      timeout: options.timeoutMs ?? 30_000,
    });
    const stdout: Buffer[] = [];
    const stderr: Buffer[] = [];
    child.stdout.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (code === 0) {
        resolve({ stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") });
      } else {
        reject(new Error(Buffer.concat(stderr).toString("utf8").trim() || `${command} exited with code ${code}`));
      }
    });
  });
}

function safeProjectId(owner: string, repository: string): string {
  return randomBytes(8).toString("hex");
}

function decodeRedirectUri(value: string | null): string {
  return value ?? "devharness://oauth/callback";
}

function assertSafeRelativePath(relativePath: string): void {
  if (
    !relativePath
    || relativePath.includes("\0")
    || path.isAbsolute(relativePath)
    || relativePath.split(/[\\/]/).includes("..")
  ) {
    throw new Error("invalid_path");
  }
}

async function assertWithinProject(projectPath: string, relativePath: string): Promise<string> {
  assertSafeRelativePath(relativePath);
  const absolute = path.resolve(projectPath, relativePath);
  const rootReal = await realpath(projectPath);
  const targetReal = await realpath(absolute);
  if (targetReal !== rootReal && !targetReal.startsWith(`${rootReal}${path.sep}`)) {
    throw new Error("path_outside_workspace");
  }
  return targetReal;
}

async function githubRequest(accessToken: string, githubPath: string, init: RequestInit = {}): Promise<Response> {
  return fetch(`https://api.github.com${githubPath}`, {
    ...init,
    headers: {
      accept: "application/vnd.github+json",
      authorization: `Bearer ${accessToken}`,
      "x-github-api-version": "2022-11-28",
      ...init.headers,
    },
  });
}

async function readGitHubError(response: Response): Promise<object> {
  const remaining = response.headers.get("x-ratelimit-remaining");
  const reset = response.headers.get("x-ratelimit-reset");
  let body: { message?: string } = {};
  try {
    body = await response.json() as { message?: string };
  } catch {
    body = {};
  }
  return {
    error: response.status === 403 && remaining === "0" ? "rate_limited" : "github_api_error",
    status: response.status,
    message: body.message ?? "GitHub API request failed",
    ...(reset ? { reset } : {}),
  };
}

export function createBackendServer(database: Queryable, configOverride?: Partial<ServerConfig>): BackendServer {
  const config = { ...loadConfig(), ...configOverride };
  const sessions = new Map<string, AuthSession>();
  const pendingAuthorizations = new Map<string, PendingAuthorization>();
  const projects = new Map<string, ProjectRecord>();
  const projectRoots = path.resolve(config.workspaceRoot);

  const getSession = (request: IncomingMessage): AuthSession | undefined =>
    sessions.get(bearerToken(request) ?? "");

  const httpServer = createServer(async (request, response) => {
    try {
      const url = new URL(request.url ?? "/", "http://localhost");
      const pathname = url.pathname;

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

      if (request.method === "GET" && pathname === "/api/v1/auth/github/start") {
        if (!config.githubClientId) {
          sendJson(response, 503, {
            error: "github_not_configured",
            message: "GITHUB_CLIENT_ID and GITHUB_CLIENT_SECRET must be configured",
          });
          return;
        }
        const redirectUri = decodeRedirectUri(url.searchParams.get("redirect_uri"));
        if (redirectUri !== "devharness://oauth/callback") {
          sendJson(response, 400, { error: "invalid_redirect_uri" });
          return;
        }
        const state = randomBytes(32).toString("base64url");
        pendingAuthorizations.set(state, {
          createdAt: Date.now(),
          redirectUri,
          state,
        });
        const callback = config.githubOAuthRedirectUri ?? "http://127.0.0.1:3000/api/v1/auth/github/callback";
        const authorize = new URL(config.githubAuthorizeUrl);
        authorize.searchParams.set("client_id", config.githubClientId);
        authorize.searchParams.set("redirect_uri", callback);
        authorize.searchParams.set("state", state);
        authorize.searchParams.set("scope", "read:user repo");
        response.writeHead(302, { location: authorize.toString(), "cache-control": "no-store" });
        response.end();
        return;
      }

      if (request.method === "GET" && pathname === "/api/v1/auth/github/callback") {
        const state = url.searchParams.get("state");
        const code = url.searchParams.get("code");
        const oauthError = url.searchParams.get("error");
        if (oauthError) {
          sendJson(response, 400, { error: "authorization_denied", message: url.searchParams.get("error_description") ?? oauthError });
          return;
        }
        const pending = state ? pendingAuthorizations.get(state) : undefined;
        if (!state || !pending || pending.state !== state) {
          sendJson(response, 400, { error: "invalid_state" });
          return;
        }
        pendingAuthorizations.delete(state);
        if (Date.now() - pending.createdAt > 10 * 60 * 1000) {
          sendJson(response, 400, { error: "state_expired" });
          return;
        }
        if (!code || !config.githubClientId || !config.githubClientSecret) {
          sendJson(response, 400, { error: "invalid_authorization", message: "Missing code or GitHub credentials" });
          return;
        }
        const tokenResponse = await fetch(config.githubTokenUrl, {
          method: "POST",
          headers: { accept: "application/json", "content-type": "application/json" },
          body: JSON.stringify({
            client_id: config.githubClientId,
            client_secret: config.githubClientSecret,
            code,
            redirect_uri: config.githubOAuthRedirectUri,
          }),
        });
        if (!tokenResponse.ok) {
          sendJson(response, 502, { error: "token_exchange_failed" });
          return;
        }
        const tokenData = await tokenResponse.json() as { access_token?: string; error?: string; error_description?: string };
        if (!tokenData.access_token) {
          sendJson(response, 400, {
            error: tokenData.error ?? "token_exchange_failed",
            message: tokenData.error_description,
          });
          return;
        }
        const profileResponse = await githubRequest(tokenData.access_token, "/user");
        if (!profileResponse.ok) {
          sendJson(response, profileResponse.status, await readGitHubError(profileResponse));
          return;
        }
        const profile = await profileResponse.json() as { login: string };
        const sessionToken = randomBytes(32).toString("base64url");
        sessions.set(sessionToken, { accessToken: tokenData.access_token, login: profile.login });
        const redirect = new URL(pending.redirectUri);
        redirect.searchParams.set("session", sessionToken);
        redirect.searchParams.set("login", profile.login);
        response.writeHead(302, { location: redirect.toString(), "cache-control": "no-store" });
        response.end();
        return;
      }

      if (request.method === "POST" && pathname === "/api/v1/auth/github/logout") {
        const sessionToken = bearerToken(request);
        if (!sessionToken) {
          sendJson(response, 401, { error: "unauthorized" });
          return;
        }
        const session = sessions.get(sessionToken);
        sessions.delete(sessionToken);
        if (session && config.githubClientId && config.githubClientSecret) {
          await fetch(`https://api.github.com/applications/${encodeURIComponent(config.githubClientId)}/token`, {
            method: "DELETE",
            headers: {
              accept: "application/vnd.github+json",
              authorization: `Basic ${Buffer.from(`${config.githubClientId}:${config.githubClientSecret}`).toString("base64")}`,
              "x-github-api-version": "2022-11-28",
              "content-type": "application/json",
            },
            body: JSON.stringify({ access_token: session.accessToken }),
          }).catch(() => undefined);
        }
        sendJson(response, 200, { status: "disconnected" });
        return;
      }

      const session = getSession(request);

      if (pathname.startsWith("/api/v1/github/") || pathname.startsWith("/api/v1/projects")) {
        if (!session) {
          sendJson(response, 401, { error: "unauthorized" });
          return;
        }
      }

      if (request.method === "GET" && pathname === "/api/v1/github/account") {
        const accountResponse = await githubRequest(session!.accessToken, "/user");
        if (!accountResponse.ok) {
          sendJson(response, accountResponse.status, await readGitHubError(accountResponse));
          return;
        }
        const account = await accountResponse.json() as Record<string, unknown>;
        sendJson(response, 200, {
          login: account.login,
          name: account.name,
          avatarUrl: account.avatar_url,
          htmlUrl: account.html_url,
        });
        return;
      }

      if (request.method === "GET" && pathname === "/api/v1/github/repos") {
        const page = url.searchParams.get("page") ?? "1";
        const perPage = url.searchParams.get("per_page") ?? "30";
        const responseGitHub = await githubRequest(
          session!.accessToken,
          `/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&direction=desc&page=${encodeURIComponent(page)}&per_page=${encodeURIComponent(perPage)}`,
        );
        if (!responseGitHub.ok) {
          sendJson(response, responseGitHub.status, await readGitHubError(responseGitHub));
          return;
        }
        const repos = await responseGitHub.json() as Array<Record<string, unknown>>;
        sendJson(response, 200, repos.map((repo) => ({
          id: repo.id,
          name: repo.name,
          owner: (repo.owner as Record<string, unknown>).login,
          description: repo.description,
          defaultBranch: repo.default_branch,
          private: repo.private,
          htmlUrl: repo.html_url,
          cloneUrl: repo.clone_url,
        })));
        return;
      }

      if (request.method === "GET" && pathname === "/api/v1/projects") {
        sendJson(response, 200, Array.from(projects.values()));
        return;
      }

      if (request.method === "POST" && pathname === "/api/v1/projects") {
        const body = await readBody(request);
        const owner = typeof body.owner === "string" ? body.owner : "";
        const repository = typeof body.repository === "string" ? body.repository : "";
        const cloneUrl = typeof body.cloneUrl === "string" ? body.cloneUrl : "";
        const defaultBranch = typeof body.defaultBranch === "string" ? body.defaultBranch : "main";
        if (!owner || !repository || !cloneUrl || !/^https:\/\/github\.com\/[^/]+\/[^/]+(?:\.git)?$/i.test(cloneUrl)) {
          sendJson(response, 400, { error: "invalid_project" });
          return;
        }
        const existing = Array.from(projects.values()).find((project) => project.owner === owner && project.repository === repository);
        if (existing) {
          sendJson(response, 200, existing);
          return;
        }
        const id = safeProjectId(owner, repository);
        const localPath = path.join(projectRoots, id);
        const record: ProjectRecord = {
          id,
          owner,
          repository,
          cloneUrl,
          defaultBranch,
          private: body.private === true,
          localPath,
          syncStatus: "cloning",
          createdAt: new Date().toISOString(),
        };
        projects.set(id, record);
        try {
          await mkdir(projectRoots, { recursive: true });
          const gitArgs = ["clone", "--", cloneUrl, localPath];
          const gitEnv: NodeJS.ProcessEnv = { ...process.env };
          gitEnv.GIT_CONFIG_COUNT = "1";
          gitEnv.GIT_CONFIG_KEY_0 = "http.extraheader";
          gitEnv.GIT_CONFIG_VALUE_0 = `AUTHORIZATION: bearer ${session!.accessToken}`;
          await runCommand("git", gitArgs, { env: gitEnv, timeoutMs: 120_000 });
          record.syncStatus = "ready";
          projects.set(id, { ...record });
          try {
            await database.query(
              "INSERT INTO devharness_projects (id, owner, repository, clone_url, default_branch, private, local_path, sync_status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8) ON CONFLICT (owner, repository) DO UPDATE SET clone_url=EXCLUDED.clone_url, default_branch=EXCLUDED.default_branch, private=EXCLUDED.private, local_path=EXCLUDED.local_path, sync_status=EXCLUDED.sync_status, updated_at=CURRENT_TIMESTAMP",
              [id, owner, repository, cloneUrl, defaultBranch, record.private ? 1 : 0, localPath, "ready"],
            );
          } catch {
            // The project remains usable if PostgreSQL is temporarily unavailable.
          }
          sendJson(response, 201, record);
        } catch (error) {
          record.syncStatus = "error";
          record.error = error instanceof Error ? error.message : "clone_failed";
          projects.set(id, { ...record });
          sendJson(response, 502, { error: "clone_failed", message: record.error });
        }
        return;
      }

      const projectMatch = pathname.match(/^\/api\/v1\/projects\/([^/]+)(\/.*)?$/);
      if (projectMatch) {
        const project = projects.get(projectMatch[1]);
        if (!project) {
          sendJson(response, 404, { error: "project_not_found" });
          return;
        }
        const suffix = projectMatch[2] ?? "";

        if (request.method === "GET" && suffix === "/files/tree") {
          const relative = url.searchParams.get("path") ?? ".";
          try {
            if (relative !== ".") assertSafeRelativePath(relative);
            const absolute = relative === "." ? await realpath(project.localPath) : await assertWithinProject(project.localPath, relative);
            const entries = await readdir(absolute, { withFileTypes: true });
            const result = await Promise.all(entries.slice(0, 500).map(async (entry) => {
              const entryPath = path.join(absolute, entry.name);
              const info = await stat(entryPath);
              return {
                name: entry.name,
                path: relative === "." ? entry.name : path.posix.join(relative, entry.name),
                type: entry.isDirectory() ? "directory" : entry.isSymbolicLink() ? "symlink" : "file",
                size: info.size,
              };
            }));
            sendJson(response, 200, result);
          } catch (error) {
            sendJson(response, 400, { error: error instanceof Error ? error.message : "invalid_path" });
          }
          return;
        }

        if (request.method === "GET" && suffix === "/files/content") {
          const relative = url.searchParams.get("path") ?? "";
          try {
            assertSafeRelativePath(relative);
            const absolute = await assertWithinProject(project.localPath, relative);
            const info = await stat(absolute);
            if (!info.isFile()) {
              sendJson(response, 400, { error: "not_a_file" });
              return;
            }
            if (info.size > 1024 * 1024) {
              sendJson(response, 413, { error: "file_too_large", maxBytes: 1024 * 1024 });
              return;
            }
            const content = await readFile(absolute);
            if (content.includes(0)) {
              sendJson(response, 200, { path: relative, binary: true, size: content.length });
            } else {
              sendJson(response, 200, {
                path: relative,
                binary: false,
                size: content.length,
                content: content.toString("utf8"),
              });
            }
          } catch (error) {
            sendJson(response, 400, { error: error instanceof Error ? error.message : "invalid_path" });
          }
          return;
        }

        if (request.method === "GET" && suffix === "/git/branches") {
          try {
            const result = await runCommand("git", ["branch", "--show-current"], { cwd: project.localPath });
            const branches = await runCommand("git", ["for-each-ref", "--format=%(refname:short)", "refs/heads"], { cwd: project.localPath });
            sendJson(response, 200, {
              current: result.stdout.trim(),
              branches: branches.stdout.trim().split("\n").filter(Boolean),
            });
          } catch (error) {
            sendJson(response, 500, { error: "git_error", message: error instanceof Error ? error.message : "unknown" });
          }
          return;
        }

        if (request.method === "POST" && suffix === "/git/branches") {
          const body = await readBody(request);
          const name = typeof body.name === "string" ? body.name.trim() : "";
          if (!name || !/^[A-Za-z0-9._/-]+$/.test(name) || name.includes("..")) {
            sendJson(response, 400, { error: "invalid_branch_name" });
            return;
          }
          try {
            await runCommand("git", ["switch", "-c", name], { cwd: project.localPath });
            sendJson(response, 201, { branch: name });
          } catch (error) {
            sendJson(response, 409, { error: "branch_create_failed", message: error instanceof Error ? error.message : "unknown" });
          }
          return;
        }

        if (request.method === "GET" && suffix === "/git/commits") {
          try {
            const result = await runCommand(
              "git",
              ["log", `-${url.searchParams.get("limit") ?? "30"}`, "--format=%H%x1f%an%x1f%ae%x1f%cI%x1f%s"],
              { cwd: project.localPath },
            );
            const commits = result.stdout.trim() ? result.stdout.trim().split("\n").map((line) => {
              const [sha, author, email, date, message] = line.split("\u001f");
              return { sha, author, email, date, message };
            }) : [];
            sendJson(response, 200, commits);
          } catch (error) {
            sendJson(response, 500, { error: "git_error", message: error instanceof Error ? error.message : "unknown" });
          }
          return;
        }

        if (request.method === "GET" && suffix === "/git/diff") {
          const base = url.searchParams.get("base");
          const head = url.searchParams.get("head") ?? "HEAD";
          if (!base || !/^[A-Za-z0-9._/-]+$/.test(base) || !/^[A-Za-z0-9._/-]+$/.test(head)) {
            sendJson(response, 400, { error: "invalid_revision" });
            return;
          }
          try {
            const result = await runCommand("git", ["diff", `${base}..${head}`], { cwd: project.localPath });
            sendJson(response, 200, { base, head, diff: result.stdout });
          } catch (error) {
            sendJson(response, 500, { error: "git_error", message: error instanceof Error ? error.message : "unknown" });
          }
          return;
        }

        if (request.method === "GET" && suffix === "/git/status") {
          try {
            const result = await runCommand("git", ["status", "--porcelain=v1", "--branch"], { cwd: project.localPath });
            sendJson(response, 200, { status: result.stdout });
          } catch (error) {
            sendJson(response, 500, { error: "git_error", message: error instanceof Error ? error.message : "unknown" });
          }
          return;
        }
      }

      sendJson(response, 404, { error: "not_found" });
    } catch (error) {
      const message = error instanceof Error ? error.message : "internal_error";
      sendJson(response, message === "request_too_large" || message === "invalid_json" ? 400 : 500, {
        error: message,
      });
    }
  });

  const webSocketServer = new WebSocketServer({ noServer: true, maxPayload: 16 * 1024 });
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
    loadProjects: async () => {
      const result = await database.query(
        "SELECT id, owner, repository, clone_url, default_branch, private, local_path, sync_status, created_at FROM devharness_projects",
      );
      for (const row of result.rows) {
        projects.set(String(row.id), {
          id: String(row.id),
          owner: String(row.owner),
          repository: String(row.repository),
          cloneUrl: String(row.clone_url),
          defaultBranch: String(row.default_branch),
          private: Number(row.private) === 1,
          localPath: String(row.local_path),
          syncStatus: row.sync_status === "ready" ? "ready" : row.sync_status === "cloning" ? "cloning" : "error",
          createdAt: row.created_at ? String(row.created_at) : new Date().toISOString(),
        });
      }
    },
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
  await initializeDatabase(pool as unknown as DatabaseQueryable);
  const backend = createBackendServer(pool, config);
  await backend.loadProjects();
  backend.httpServer.listen(config.port, config.host, () => {
    console.log(`DevHarness backend listening on http://${config.host}:${config.port}`);
  });
  const shutdown = () => {
    backend.httpServer.close((error) => {
      if (error) {
        console.error("Failed to close HTTP server", error);
        process.exitCode = 1;
      }
      void backend.closeWebSocketServer().then(() => pool.end()).catch((closeError: unknown) => {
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
