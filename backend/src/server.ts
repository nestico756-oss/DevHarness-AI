import { createServer, type IncomingMessage, type Server, type ServerResponse } from "node:http";
import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { spawn } from "node:child_process";
import { mkdir, readdir, readFile, realpath, rm, stat } from "node:fs/promises";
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

export interface BackendDependencies {
  fetch?: typeof globalThis.fetch;
  runGitCommand?: typeof runCommand;
}

interface AuthSession {
  accessToken: string;
  login: string;
  expiresAt: number;
  refreshToken?: string;
  refreshTokenExpiresAt?: number;
}

interface ProjectRecord {
  id: string;
  owner: string;
  repository: string;
  cloneUrl: string;
  defaultBranch: string;
  private: boolean;
  accountLogin: string;
  localPath: string;
  syncStatus: "cloning" | "ready" | "error";
  createdAt: string;
  error?: string;
}

interface PendingAuthorization {
  createdAt: number;
  redirectUri: string;
  state: string;
  codeChallenge: string;
}

interface PendingSessionExchange {
  accessToken: string;
  login: string;
  codeChallenge: string;
  codeExpiresAt: number;
  expiresAt: number;
  refreshToken?: string;
  refreshTokenExpiresAt?: number;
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
  options: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
    maxOutputBytes?: number;
  } = {},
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
    let outputSize = 0;
    let outputExceeded = false;
    child.stdout.on("data", (chunk: Buffer) => {
      outputSize += chunk.length;
      if (options.maxOutputBytes !== undefined && outputSize > options.maxOutputBytes) {
        outputExceeded = true;
        child.kill("SIGKILL");
        return;
      }
      stdout.push(chunk);
    });
    child.stderr.on("data", (chunk: Buffer) => stderr.push(chunk));
    child.on("error", reject);
    child.on("close", (code) => {
      if (outputExceeded) {
        reject(new Error("command_output_too_large"));
        return;
      }
      if (code === 0) {
        resolve({ stdout: Buffer.concat(stdout).toString("utf8"), stderr: Buffer.concat(stderr).toString("utf8") });
      } else {
        reject(new Error(Buffer.concat(stderr).toString("utf8").trim() || `${command} exited with code ${code}`));
      }
    });
  });
}

function safeProjectId(): string {
  return randomBytes(8).toString("hex");
}

function toProjectSummary(project: ProjectRecord): Omit<ProjectRecord, "localPath" | "cloneUrl" | "accountLogin"> {
  const { localPath: _localPath, cloneUrl: _cloneUrl, accountLogin: _accountLogin, ...summary } = project;
  return summary;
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

async function assertWithinProject(
  projectPath: string,
  relativePath: string,
  workspaceRoot: string,
): Promise<string> {
  assertSafeRelativePath(relativePath);
  const rootReal = await assertManagedProjectPath(projectPath, workspaceRoot);
  const absolute = path.resolve(rootReal, relativePath);
  const targetReal = await realpath(absolute);
  if (targetReal !== rootReal && !targetReal.startsWith(`${rootReal}${path.sep}`)) {
    throw new Error("path_outside_workspace");
  }
  return targetReal;
}

async function assertManagedProjectPath(projectPath: string, workspaceRoot: string): Promise<string> {
  const resolved = path.resolve(projectPath);
  const resolvedWorkspace = path.resolve(workspaceRoot);
  if (path.dirname(resolved) !== resolvedWorkspace) {
    throw new Error("path_outside_workspace");
  }
  const workspaceReal = await realpath(resolvedWorkspace);
  const projectReal = await realpath(resolved);
  if (!projectReal.startsWith(`${workspaceReal}${path.sep}`)) {
    throw new Error("path_outside_workspace");
  }
  return projectReal;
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
  const rateLimited = response.status === 429
    || (response.status === 403 && (remaining === "0" || /rate limit/i.test(body.message ?? "")));
  return {
    error: rateLimited ? "rate_limited" : "github_api_error",
    status: response.status,
    message: body.message ?? "GitHub API request failed",
    ...(reset ? { reset } : {}),
  };
}

export function createBackendServer(
  database: Queryable,
  configOverride?: Partial<ServerConfig>,
  dependencies: BackendDependencies = {},
): BackendServer {
  const config = { ...loadConfig(), ...configOverride };
  const fetchRequest = dependencies.fetch ?? globalThis.fetch;
  const runGitCommand = dependencies.runGitCommand ?? runCommand;
  const sessions = new Map<string, AuthSession>();
  const pendingAuthorizations = new Map<string, PendingAuthorization>();
  const pendingSessionExchanges = new Map<string, PendingSessionExchange>();
  const projects = new Map<string, ProjectRecord>();
  const projectRoots = path.resolve(config.workspaceRoot);

  const getSession = async (request: IncomingMessage): Promise<AuthSession | undefined> => {
    const token = bearerToken(request);
    if (!token) return undefined;
    const session = sessions.get(token);
    if (!session) return undefined;
    if (session.expiresAt <= Date.now() + 60_000 && session.refreshToken) {
      if (!session.refreshTokenExpiresAt || session.refreshTokenExpiresAt > Date.now()) {
        const refreshed = await fetchRequest(config.githubTokenUrl, {
          method: "POST",
          headers: { accept: "application/json", "content-type": "application/json" },
          body: JSON.stringify({
            client_id: config.githubClientId,
            client_secret: config.githubClientSecret,
            grant_type: "refresh_token",
            refresh_token: session.refreshToken,
          }),
        });
        if (refreshed.ok) {
          const data = await refreshed.json() as {
            access_token?: string;
            expires_in?: number;
            refresh_token?: string;
            refresh_token_expires_in?: number;
          };
          if (data.access_token) {
            session.accessToken = data.access_token;
            session.expiresAt = Date.now() + (data.expires_in ?? 0) * 1000;
            session.refreshToken = data.refresh_token ?? session.refreshToken;
            session.refreshTokenExpiresAt = data.refresh_token_expires_in
              ? Date.now() + data.refresh_token_expires_in * 1000
              : session.refreshTokenExpiresAt;
            return session;
          }
        }
      }
      sessions.delete(token);
      return undefined;
    }
    if (session.expiresAt <= Date.now()) {
      sessions.delete(token);
      return undefined;
    }
    return session;
  };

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
        if (!config.githubClientId || !config.githubClientSecret || !config.githubOAuthRedirectUri) {
          sendJson(response, 503, {
            error: "github_not_configured",
            message: "GitHub App client credentials and an HTTPS OAuth callback must be configured",
          });
          return;
        }
        let callback: URL;
        try {
          callback = new URL(config.githubOAuthRedirectUri);
        } catch {
          sendJson(response, 503, { error: "github_callback_misconfigured" });
          return;
        }
        const isLocalCallback = callback.hostname === "localhost" || callback.hostname === "127.0.0.1";
        if (callback.protocol !== "https:" && !(isLocalCallback && callback.protocol === "http:")) {
          sendJson(response, 503, { error: "github_callback_must_use_https" });
          return;
        }
        const redirectUri = decodeRedirectUri(url.searchParams.get("redirect_uri"));
        const codeChallenge = url.searchParams.get("code_challenge") ?? "";
        if (
          redirectUri !== "devharness://oauth/callback"
          || !/^[A-Za-z0-9_-]{43}$/.test(codeChallenge)
          || url.searchParams.get("code_challenge_method") !== "S256"
        ) {
          sendJson(response, 400, { error: "invalid_redirect_uri" });
          return;
        }
        const now = Date.now();
        for (const [pendingState, pending] of pendingAuthorizations) {
          if (now - pending.createdAt > 10 * 60 * 1000) pendingAuthorizations.delete(pendingState);
        }
        for (const [exchangeCode, exchange] of pendingSessionExchanges) {
          if (exchange.codeExpiresAt <= now) pendingSessionExchanges.delete(exchangeCode);
        }
        for (const [sessionToken, session] of sessions) {
          if (session.expiresAt <= now) sessions.delete(sessionToken);
        }
        if (pendingAuthorizations.size >= 1000 || pendingSessionExchanges.size >= 1000) {
          sendJson(response, 429, { error: "authorization_capacity_reached" });
          return;
        }
        const state = randomBytes(32).toString("base64url");
        pendingAuthorizations.set(state, {
          createdAt: Date.now(),
          redirectUri,
          state,
          codeChallenge,
        });
        const authorize = new URL(config.githubAuthorizeUrl);
        authorize.searchParams.set("client_id", config.githubClientId);
        authorize.searchParams.set("redirect_uri", callback.toString());
        authorize.searchParams.set("state", state);
        response.writeHead(302, {
          location: authorize.toString(),
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
        });
        response.end();
        return;
      }

      if (request.method === "GET" && pathname === "/api/v1/auth/github/callback") {
        const state = url.searchParams.get("state");
        const code = url.searchParams.get("code");
        const oauthError = url.searchParams.get("error");
        if (oauthError) {
          const pending = state ? pendingAuthorizations.get(state) : undefined;
          if (!pending || pending.state !== state) {
            sendJson(response, 400, { error: "invalid_state" });
            return;
          }
          pendingAuthorizations.delete(state!);
          const redirect = new URL(pending.redirectUri);
          redirect.searchParams.set("error", "authorization_denied");
          redirect.searchParams.set("state", state!);
          response.writeHead(302, {
            location: redirect.toString(),
            "cache-control": "no-store",
            "referrer-policy": "no-referrer",
          });
          response.end();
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
        const tokenResponse = await fetchRequest(config.githubTokenUrl, {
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
        const tokenData = await tokenResponse.json() as {
          access_token?: string;
          expires_in?: number;
          refresh_token?: string;
          refresh_token_expires_in?: number;
          error?: string;
          error_description?: string;
        };
        if (!tokenData.access_token) {
          sendJson(response, 400, {
            error: tokenData.error ?? "token_exchange_failed",
            message: tokenData.error_description,
          });
          return;
        }
        const profileResponse = await fetchRequest("https://api.github.com/user", {
          headers: {
            accept: "application/vnd.github+json",
            authorization: `Bearer ${tokenData.access_token}`,
            "x-github-api-version": "2022-11-28",
          },
        });
        if (!profileResponse.ok) {
          sendJson(response, profileResponse.status, await readGitHubError(profileResponse));
          return;
        }
        const profile = await profileResponse.json() as { login: string };
        const exchangeCode = randomBytes(32).toString("base64url");
        pendingSessionExchanges.set(exchangeCode, {
          accessToken: tokenData.access_token,
          login: profile.login,
          codeChallenge: pending.codeChallenge,
          codeExpiresAt: Date.now() + 5 * 60 * 1000,
          expiresAt: Date.now() + (tokenData.expires_in ? tokenData.expires_in * 1000 : 8 * 60 * 60 * 1000),
          refreshToken: tokenData.refresh_token,
          refreshTokenExpiresAt: tokenData.refresh_token_expires_in
            ? Date.now() + tokenData.refresh_token_expires_in * 1000
            : undefined,
        });
        const redirect = new URL(pending.redirectUri);
        redirect.searchParams.set("code", exchangeCode);
        redirect.searchParams.set("state", state);
        response.writeHead(302, {
          location: redirect.toString(),
          "cache-control": "no-store",
          "referrer-policy": "no-referrer",
        });
        response.end();
        return;
      }

      if (request.method === "POST" && pathname === "/api/v1/auth/github/exchange") {
        const body = await readBody(request);
        const code = typeof body.code === "string" ? body.code : "";
        const verifier = typeof body.codeVerifier === "string" ? body.codeVerifier : "";
        const exchange = pendingSessionExchanges.get(code);
        if (!exchange || exchange.codeExpiresAt <= Date.now()) {
          pendingSessionExchanges.delete(code);
          sendJson(response, 400, { error: "invalid_or_expired_code" });
          return;
        }
        pendingSessionExchanges.delete(code);
        if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier)) {
          sendJson(response, 400, { error: "invalid_code_verifier" });
          return;
        }
        const actualChallenge = createHash("sha256").update(verifier).digest("base64url");
        const expected = Buffer.from(exchange.codeChallenge);
        const actual = Buffer.from(actualChallenge);
        if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) {
          sendJson(response, 400, { error: "invalid_code_verifier" });
          return;
        }
        const sessionToken = randomBytes(32).toString("base64url");
        sessions.set(sessionToken, {
          accessToken: exchange.accessToken,
          login: exchange.login,
          expiresAt: exchange.expiresAt,
          refreshToken: exchange.refreshToken,
          refreshTokenExpiresAt: exchange.refreshTokenExpiresAt,
        });
        sendJson(response, 200, {
          sessionToken,
          login: exchange.login,
          expiresAt: new Date(exchange.expiresAt).toISOString(),
        });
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
          const revocationResponse = await fetchRequest(
            `https://api.github.com/applications/${encodeURIComponent(config.githubClientId)}/token`,
            {
            method: "DELETE",
            headers: {
              accept: "application/vnd.github+json",
              authorization: `Basic ${Buffer.from(`${config.githubClientId}:${config.githubClientSecret}`).toString("base64")}`,
              "x-github-api-version": "2022-11-28",
              "content-type": "application/json",
            },
            body: JSON.stringify({ access_token: session.accessToken }),
            },
          );
          if (!revocationResponse.ok) {
            sendJson(response, 502, { error: "github_revocation_failed" });
            return;
          }
        }
        sendJson(response, 200, { status: "disconnected" });
        return;
      }

      const session = await getSession(request);

      if (pathname.startsWith("/api/v1/github/") || pathname.startsWith("/api/v1/projects")) {
        if (!session) {
          sendJson(response, 401, { error: "unauthorized" });
          return;
        }
      }

      if (request.method === "GET" && pathname === "/api/v1/github/account") {
        const accountResponse = await fetchRequest("https://api.github.com/user", {
          headers: {
            accept: "application/vnd.github+json",
            authorization: `Bearer ${session!.accessToken}`,
            "x-github-api-version": "2022-11-28",
          },
        });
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
        const page = Number(url.searchParams.get("page") ?? "1");
        const perPage = Number(url.searchParams.get("per_page") ?? "30");
        if (!Number.isInteger(page) || page < 1 || !Number.isInteger(perPage) || perPage < 1 || perPage > 100) {
          sendJson(response, 400, { error: "invalid_pagination" });
          return;
        }
        const responseGitHub = await fetchRequest(
          `https://api.github.com/user/repos?affiliation=owner,collaborator,organization_member&sort=updated&direction=desc&page=${page}&per_page=${perPage}`,
          {
            headers: {
              accept: "application/vnd.github+json",
              authorization: `Bearer ${session!.accessToken}`,
              "x-github-api-version": "2022-11-28",
            },
          },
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
        sendJson(response, 200, Array.from(projects.values())
          .filter((project) => project.accountLogin === session!.login)
          .map(toProjectSummary));
        return;
      }

      if (request.method === "POST" && pathname === "/api/v1/projects") {
        const body = await readBody(request);
        const owner = typeof body.owner === "string" ? body.owner : "";
        const repository = typeof body.repository === "string" ? body.repository : "";
        if (!/^[A-Za-z0-9_.-]+$/.test(owner) || !/^[A-Za-z0-9_.-]+$/.test(repository)) {
          sendJson(response, 400, { error: "invalid_project" });
          return;
        }
        const repositoryResponse = await fetchRequest(
          `https://api.github.com/repos/${encodeURIComponent(owner)}/${encodeURIComponent(repository)}`,
          {
            headers: {
              accept: "application/vnd.github+json",
              authorization: `Bearer ${session!.accessToken}`,
              "x-github-api-version": "2022-11-28",
            },
          },
        );
        if (!repositoryResponse.ok) {
          sendJson(response, repositoryResponse.status, await readGitHubError(repositoryResponse));
          return;
        }
        const repositoryData = await repositoryResponse.json() as {
          name: string;
          owner: { login: string };
          clone_url: string;
          default_branch: string;
          private: boolean;
        };
        const cloneUrl = repositoryData.clone_url;
        const defaultBranch = repositoryData.default_branch;
        if (
          repositoryData.owner.login.toLowerCase() !== owner.toLowerCase()
          || repositoryData.name.toLowerCase() !== repository.toLowerCase()
          || !/^https:\/\/github\.com\/[^/]+\/[^/]+\.git$/i.test(cloneUrl)
        ) {
          sendJson(response, 400, { error: "invalid_github_repository" });
          return;
        }
        const existing = Array.from(projects.values()).find((project) =>
          project.accountLogin === session!.login
          && project.owner.toLowerCase() === owner.toLowerCase()
          && project.repository.toLowerCase() === repository.toLowerCase());
        if (existing) {
          sendJson(response, 200, toProjectSummary(existing));
          return;
        }
        const id = safeProjectId();
        const localPath = path.join(projectRoots, id);
        const record: ProjectRecord = {
          id,
          owner,
          repository,
          cloneUrl,
          defaultBranch,
          private: repositoryData.private,
          accountLogin: session!.login,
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
          await runGitCommand("git", gitArgs, { env: gitEnv, timeoutMs: 120_000 });
          record.syncStatus = "ready";
          projects.set(id, { ...record });
          try {
            await database.query(
              "INSERT INTO devharness_projects (id, account_login, owner, repository, clone_url, default_branch, private, local_path, sync_status) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9) ON CONFLICT (account_login, owner, repository) DO UPDATE SET clone_url=EXCLUDED.clone_url, default_branch=EXCLUDED.default_branch, private=EXCLUDED.private, local_path=EXCLUDED.local_path, sync_status=EXCLUDED.sync_status, updated_at=CURRENT_TIMESTAMP",
              [id, session!.login, repositoryData.owner.login, repositoryData.name, cloneUrl, defaultBranch, record.private ? 1 : 0, localPath, "ready"],
            );
          } catch (error) {
            projects.delete(id);
            await rm(localPath, { recursive: true, force: true });
            sendJson(response, 503, { error: "project_persistence_failed" });
            return;
          }
          sendJson(response, 201, toProjectSummary(record));
        } catch (error) {
          projects.delete(id);
          await rm(localPath, { recursive: true, force: true });
          sendJson(response, 502, {
            error: "clone_failed",
            message: error instanceof Error ? error.message : "Git clone failed",
          });
        }
        return;
      }

      const projectMatch = pathname.match(/^\/api\/v1\/projects\/([^/]+)(\/.*)?$/);
      if (projectMatch) {
        const project = projects.get(projectMatch[1]);
        if (!project || project.accountLogin !== session!.login) {
          sendJson(response, 404, { error: "project_not_found" });
          return;
        }
        const suffix = projectMatch[2] ?? "";

        if (request.method === "GET" && suffix === "/files/tree") {
          const relative = url.searchParams.get("path") ?? ".";
          try {
            if (relative !== ".") assertSafeRelativePath(relative);
            const absolute = relative === "."
              ? await assertManagedProjectPath(project.localPath, projectRoots)
              : await assertWithinProject(project.localPath, relative, projectRoots);
            const entries = await readdir(absolute, { withFileTypes: true });
            const result = await Promise.all(entries.slice(0, 500).map(async (entry) => {
              const entryPath = path.join(absolute, entry.name);
              const info = entry.isSymbolicLink() ? undefined : await stat(entryPath);
              return {
                name: entry.name,
                path: relative === "." ? entry.name : path.posix.join(relative, entry.name),
                type: entry.isDirectory() ? "directory" : entry.isSymbolicLink() ? "symlink" : "file",
                size: info?.size ?? 0,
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
            const absolute = await assertWithinProject(project.localPath, relative, projectRoots);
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
            const cwd = await assertManagedProjectPath(project.localPath, projectRoots);
            const result = await runGitCommand("git", ["branch", "--show-current"], { cwd });
            const branches = await runGitCommand("git", ["for-each-ref", "--format=%(refname:short)", "refs/heads"], { cwd });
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
            const cwd = await assertManagedProjectPath(project.localPath, projectRoots);
            await runGitCommand("git", ["switch", "-c", name], { cwd });
            sendJson(response, 201, { branch: name });
          } catch (error) {
            sendJson(response, 409, { error: "branch_create_failed", message: error instanceof Error ? error.message : "unknown" });
          }
          return;
        }

        if (request.method === "GET" && suffix === "/git/commits") {
          const limit = Number(url.searchParams.get("limit") ?? "30");
          if (!Number.isInteger(limit) || limit < 1 || limit > 100) {
            sendJson(response, 400, { error: "invalid_commit_limit" });
            return;
          }
          try {
            const cwd = await assertManagedProjectPath(project.localPath, projectRoots);
            const result = await runGitCommand(
              "git",
              ["log", `-${limit}`, "--format=%H%x1f%an%x1f%ae%x1f%cI%x1f%s"],
              { cwd },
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
            const cwd = await assertManagedProjectPath(project.localPath, projectRoots);
            const result = await runGitCommand("git", ["diff", `${base}..${head}`], {
              cwd,
              maxOutputBytes: 1024 * 1024,
            });
            if (Buffer.byteLength(result.stdout) > 1024 * 1024) {
              sendJson(response, 413, { error: "diff_too_large", maxBytes: 1024 * 1024 });
              return;
            }
            sendJson(response, 200, { base, head, diff: result.stdout });
          } catch (error) {
            if (error instanceof Error && error.message === "command_output_too_large") {
              sendJson(response, 413, { error: "diff_too_large", maxBytes: 1024 * 1024 });
            } else {
              sendJson(response, 500, { error: "git_error", message: error instanceof Error ? error.message : "unknown" });
            }
          }
          return;
        }

        if (request.method === "GET" && suffix === "/git/status") {
          try {
            const cwd = await assertManagedProjectPath(project.localPath, projectRoots);
            const result = await runGitCommand("git", ["status", "--porcelain=v1", "--branch"], { cwd });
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
        "SELECT id, account_login, owner, repository, clone_url, default_branch, private, local_path, sync_status, created_at FROM devharness_projects",
      );
      for (const row of result.rows) {
        projects.set(String(row.id), {
          id: String(row.id),
          owner: String(row.owner),
          repository: String(row.repository),
          cloneUrl: String(row.clone_url),
          defaultBranch: String(row.default_branch),
          private: Number(row.private) === 1,
          accountLogin: String(row.account_login),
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
