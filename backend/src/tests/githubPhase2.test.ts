import assert from "node:assert/strict";
import { createHash, randomBytes } from "node:crypto";
import { after, before, test } from "node:test";
import { mkdir, symlink, writeFile, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import path from "node:path";
import type { AddressInfo } from "node:net";
import { createBackendServer } from "../server.js";

let baseUrl: string;
let workspace: string;
let outsideFile: string;
const testWorkspace = path.join(tmpdir(), `devharness-phase2-${randomBytes(8).toString("hex")}`);
const apiCalls: string[] = [];
const gitCommands: string[][] = [];
const projectWrites: unknown[][] = [];
let rateLimitNextRepoList = false;
let failNextClone = false;
let failNextProjectWrite = false;
let cloneCount = 0;
let returnLargeDiff = false;

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json" },
  });
}

async function mockFetch(input: string | URL | Request, init?: RequestInit): Promise<Response> {
  const url = new URL(input instanceof Request ? input.url : input.toString());
  apiCalls.push(`${init?.method ?? "GET"} ${url.pathname}`);
  if (url.pathname === "/login/oauth/access_token") {
    const body = JSON.parse(String(init?.body)) as { code: string; grant_type?: string };
    if (body.grant_type === "refresh_token") {
      return jsonResponse({
        access_token: "alice-refreshed-token",
        expires_in: 3600,
        refresh_token: "alice-next-refresh",
        refresh_token_expires_in: 7200,
      });
    }
    return jsonResponse({
      access_token: `${body.code}-token`,
      expires_in: body.code === "alice-short" ? 1 : 3600,
      refresh_token: `${body.code}-refresh`,
      refresh_token_expires_in: 7200,
    });
  }
  if (url.pathname === "/user") {
    const token = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "");
    if (token === "alice-code-token" || token === "alice-short-token" || token === "alice-refreshed-token") {
      return jsonResponse({ login: "alice", name: "Alice", avatar_url: null, html_url: "https://github.com/alice" });
    }
    if (token === "bob-code-token") {
      return jsonResponse({ login: "bob", name: "Bob", avatar_url: null, html_url: "https://github.com/bob" });
    }
    return jsonResponse({ message: "Bad credentials" }, 401);
  }
  if (url.pathname === "/user/repos") {
    if (rateLimitNextRepoList) {
      rateLimitNextRepoList = false;
      return new Response(JSON.stringify({ message: "API rate limit exceeded" }), {
        status: 403,
        headers: {
          "content-type": "application/json",
          "x-ratelimit-remaining": "0",
          "x-ratelimit-reset": "1893456000",
        },
      });
    }
    return jsonResponse([{
      id: 17,
      name: "demo",
      owner: { login: "acme" },
      description: "Test repository",
      default_branch: "main",
      private: true,
      html_url: "https://github.com/acme/demo",
      clone_url: "https://github.com/acme/demo.git",
    }]);
  }
  if (url.pathname.startsWith("/repos/acme/")) {
    const repository = url.pathname.split("/").at(-1) ?? "demo";
    const token = new Headers(init?.headers).get("authorization")?.replace("Bearer ", "");
    if (!token?.startsWith("alice-") && token !== "alice-refreshed-token") {
      return jsonResponse({ message: "Not Found" }, 404);
    }
    return jsonResponse({
      name: repository,
      owner: { login: "acme" },
      clone_url: "https://github.com/acme/demo.git",
      default_branch: "main",
      private: true,
    });
  }
  if (url.pathname.startsWith("/applications/") && init?.method === "DELETE") {
    return new Response(null, { status: 204 });
  }
  return jsonResponse({ message: "Not Found" }, 404);
}

async function mockGit(
  command: string,
  args: string[],
  options: {
    cwd?: string;
    env?: NodeJS.ProcessEnv;
    timeoutMs?: number;
    maxOutputBytes?: number;
  } = {},
) {
  gitCommands.push(args);
  if (command === "git" && args[0] === "clone") {
    cloneCount += 1;
    await new Promise((resolve) => setTimeout(resolve, 25));
    if (failNextClone) {
      failNextClone = false;
      throw new Error("clone failed");
    }
    const cloneTarget = args[3];
    await mkdir(cloneTarget, { recursive: true });
    await writeFile(path.join(cloneTarget, "readme.txt"), "project file contents\n");
    await writeFile(path.join(cloneTarget, "binary.bin"), Buffer.from([0, 1, 2]));
    await writeFile(path.join(cloneTarget, "large.txt"), Buffer.alloc(1024 * 1024 + 1, 65));
    await symlink(outsideFile, path.join(cloneTarget, "outside-link"));
    return { stdout: "", stderr: "" };
  }
  if (args[0] === "branch") return { stdout: "main\n", stderr: "" };
  if (args[0] === "for-each-ref") return { stdout: "main\nfeature/test\n", stderr: "" };
  if (args[0] === "log") {
    return { stdout: `a1b2c3\u001fAlice\u001falice@example.test\u001f2026-12-13T00:00:00Z\u001fInitial commit\n`, stderr: "" };
  }
  if (args[0] === "diff") {
    const stdout = returnLargeDiff
      ? "x".repeat(1024 * 1024 + 1)
      : "diff --git a/readme.txt b/readme.txt\n";
    return { stdout, stderr: "" };
  }
  if (args[0] === "status") return { stdout: "## main\n", stderr: "" };
  if (args[0] === "switch") return { stdout: "", stderr: "" };
  throw new Error(`Unexpected command: ${command} ${args.join(" ")} (${options.cwd ?? ""})`);
}

const backend = createBackendServer({
  async query(sql: string, params: unknown[] = []) {
    if (sql.startsWith("INSERT INTO devharness_projects")) {
      if (failNextProjectWrite) {
        failNextProjectWrite = false;
        throw new Error("database unavailable");
      }
      projectWrites.push(params);
    }
    return { rows: [] };
  },
}, {
  githubClientId: "test-client",
  githubClientSecret: "test-secret",
  githubOAuthRedirectUri: "https://backend.example.test/api/v1/auth/github/callback",
  workspaceRoot: testWorkspace,
}, {
  fetch: mockFetch,
  runGitCommand: mockGit,
});

before(async () => {
  workspace = testWorkspace;
  await mkdir(workspace);
  outsideFile = path.join(workspace, "outside-secret.txt");
  await writeFile(outsideFile, "outside workspace");
  await new Promise<void>((resolve) => backend.httpServer.listen(0, "127.0.0.1", resolve));
  baseUrl = `http://127.0.0.1:${(backend.httpServer.address() as AddressInfo).port}`;
});

after(async () => {
  await new Promise<void>((resolve, reject) => {
    backend.httpServer.close((error) => error ? reject(error) : resolve());
  });
  await backend.closeWebSocketServer();
  await rm(workspace, { recursive: true, force: true });
});

async function createSession(login: "alice" | "bob", authCode = `${login}-code`): Promise<string> {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const start = await fetch(
    `${baseUrl}/api/v1/auth/github/start?redirect_uri=devharness%3A%2F%2Foauth%2Fcallback` +
      `&code_challenge=${challenge}&code_challenge_method=S256`,
    { redirect: "manual" },
  );
  assert.equal(start.status, 302);
  const authorizationUrl = new URL(start.headers.get("location")!);
  assert.equal(authorizationUrl.searchParams.has("scope"), false);
  const state = authorizationUrl.searchParams.get("state")!;
  const callback = await fetch(
    `${baseUrl}/api/v1/auth/github/callback?code=${authCode}&state=${state}`,
    { redirect: "manual" },
  );
  assert.equal(callback.status, 302);
  const callbackUrl = new URL(callback.headers.get("location")!);
  assert.equal(callbackUrl.protocol, "devharness:");
  assert.ok(callbackUrl.searchParams.get("code"));
  assert.equal(callbackUrl.searchParams.get("session"), null);
  assert.equal(callbackUrl.searchParams.get("state"), state);

  const exchange = await fetch(`${baseUrl}/api/v1/auth/github/exchange`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({
      code: callbackUrl.searchParams.get("code"),
      codeVerifier: verifier,
    }),
  });
  assert.equal(exchange.status, 200);
  const result = await exchange.json() as { sessionToken: string; login: string };
  assert.equal(result.login, login);
  return result.sessionToken;
}

test("protected GitHub API routes reject missing sessions", async () => {
  const response = await fetch(`${baseUrl}/api/v1/github/account`);
  assert.equal(response.status, 401);
  assert.deepEqual(await response.json(), { error: "unauthorized" });
});

test("GitHub authorization reports unconfigured credentials instead of simulating a connection", async () => {
  const unconfigured = createBackendServer({
    async query() {
      return { rows: [] };
    },
  }, {
    githubClientId: undefined,
    githubClientSecret: undefined,
    githubOAuthRedirectUri: undefined,
  });
  await new Promise<void>((resolve) => unconfigured.httpServer.listen(0, "127.0.0.1", resolve));
  const address = unconfigured.httpServer.address() as AddressInfo;
  const response = await fetch(`http://127.0.0.1:${address.port}/api/v1/auth/github/start`);
  assert.equal(response.status, 503);
  assert.deepEqual(await response.json(), {
    error: "github_not_configured",
    message: "GitHub App client credentials and an HTTPS OAuth callback must be configured",
  });
  await new Promise<void>((resolve, reject) => {
    unconfigured.httpServer.close((error) => error ? reject(error) : resolve());
  });
  await unconfigured.closeWebSocketServer();
});

test("GitHub authorization uses state and a PKCE challenge without broad OAuth scopes", async () => {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const response = await fetch(
    `${baseUrl}/api/v1/auth/github/start?redirect_uri=devharness%3A%2F%2Foauth%2Fcallback` +
      `&code_challenge=${challenge}&code_challenge_method=S256`,
    { redirect: "manual" },
  );
  assert.equal(response.status, 302);
  const authorize = new URL(response.headers.get("location")!);
  assert.equal(authorize.origin, "https://github.com");
  assert.equal(authorize.searchParams.get("client_id"), "test-client");
  assert.ok(authorize.searchParams.get("state"));
  assert.equal(authorize.searchParams.has("scope"), false);
});

test("GitHub callback rejects unknown state", async () => {
  const response = await fetch(`${baseUrl}/api/v1/auth/github/callback?code=code&state=unknown`);
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_state" });
});

test("GitHub authorization denial returns safely to the app and consumes state", async () => {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const start = await fetch(
    `${baseUrl}/api/v1/auth/github/start?redirect_uri=devharness%3A%2F%2Foauth%2Fcallback` +
      `&code_challenge=${challenge}&code_challenge_method=S256`,
    { redirect: "manual" },
  );
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
  const denied = await fetch(
    `${baseUrl}/api/v1/auth/github/callback?error=access_denied&state=${state}`,
    { redirect: "manual" },
  );
  assert.equal(denied.status, 302);
  const appRedirect = new URL(denied.headers.get("location")!);
  assert.equal(appRedirect.searchParams.get("error"), "authorization_denied");
  assert.equal(appRedirect.searchParams.get("code"), null);
  const replay = await fetch(
    `${baseUrl}/api/v1/auth/github/callback?error=access_denied&state=${state}`,
    { redirect: "manual" },
  );
  assert.equal(replay.status, 400);
});

test("authorization exchange requires the original PKCE verifier and consumes its code once", async () => {
  const verifier = randomBytes(32).toString("base64url");
  const challenge = createHash("sha256").update(verifier).digest("base64url");
  const start = await fetch(
    `${baseUrl}/api/v1/auth/github/start?redirect_uri=devharness%3A%2F%2Foauth%2Fcallback` +
      `&code_challenge=${challenge}&code_challenge_method=S256`,
    { redirect: "manual" },
  );
  const state = new URL(start.headers.get("location")!).searchParams.get("state")!;
  const callback = await fetch(
    `${baseUrl}/api/v1/auth/github/callback?code=alice-code&state=${state}`,
    { redirect: "manual" },
  );
  const code = new URL(callback.headers.get("location")!).searchParams.get("code")!;
  const wrong = await fetch(`${baseUrl}/api/v1/auth/github/exchange`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, codeVerifier: randomBytes(32).toString("base64url") }),
  });
  assert.equal(wrong.status, 400);
  const replay = await fetch(`${baseUrl}/api/v1/auth/github/exchange`, {
    method: "POST",
    headers: { "content-type": "application/json" },
    body: JSON.stringify({ code, codeVerifier: verifier }),
  });
  assert.equal(replay.status, 400);
});

test("GitHub authorization rejects untrusted redirect URIs and missing PKCE", async () => {
  const untrustedRedirect = await fetch(
    `${baseUrl}/api/v1/auth/github/start?redirect_uri=https%3A%2F%2Fevil.example%2Fcallback&code_challenge=${"a".repeat(43)}&code_challenge_method=S256`,
    { redirect: "manual" },
  );
  assert.equal(untrustedRedirect.status, 400);
  const missingChallenge = await fetch(
    `${baseUrl}/api/v1/auth/github/start?redirect_uri=devharness%3A%2F%2Foauth%2Fcallback`,
    { redirect: "manual" },
  );
  assert.equal(missingChallenge.status, 400);
});

test("project clones are scoped to the connected GitHub account", async () => {
  const alice = await createSession("alice");
  const bob = await createSession("bob");
  const create = await fetch(`${baseUrl}/api/v1/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${alice}`, "content-type": "application/json" },
    body: JSON.stringify({ owner: "acme", repository: "demo" }),
  });
  assert.equal(create.status, 201);
  const project = await create.json() as {
    id: string;
    owner: string;
    repository: string;
    localPath?: string;
    cloneUrl?: string;
  };
  assert.equal(project.owner, "acme");
  assert.equal(project.localPath, undefined);
  assert.equal(project.cloneUrl, undefined);
  assert.equal(projectWrites.at(-1)?.[1], "alice");

  const aliceProjects = await fetch(`${baseUrl}/api/v1/projects`, {
    headers: { authorization: `Bearer ${alice}` },
  });
  assert.equal((await aliceProjects.json() as unknown[]).length, 1);
  const bobProjects = await fetch(`${baseUrl}/api/v1/projects`, {
    headers: { authorization: `Bearer ${bob}` },
  });
  assert.deepEqual(await bobProjects.json(), []);

  const stolenProject = await fetch(`${baseUrl}/api/v1/projects/${project.id}/files/tree`, {
    headers: { authorization: `Bearer ${bob}` },
  });
  assert.equal(stolenProject.status, 404);
  assert.deepEqual(await stolenProject.json(), { error: "project_not_found" });
});

test("failed clone and persistence operations can be retried without stale projects", async () => {
  const session = await createSession("alice");
  const request = () => fetch(`${baseUrl}/api/v1/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
    body: JSON.stringify({ owner: "acme", repository: "retry-demo" }),
  });

  failNextClone = true;
  const cloneFailure = await request();
  assert.equal(cloneFailure.status, 502);
  const afterCloneFailure = await fetch(`${baseUrl}/api/v1/projects`, {
    headers: { authorization: `Bearer ${session}` },
  });
  const afterCloneFailureProjects = await afterCloneFailure.json() as Array<{ repository: string }>;
  assert.equal(afterCloneFailureProjects.some((project) => project.repository === "retry-demo"), false);

  failNextProjectWrite = true;
  const persistenceFailure = await request();
  assert.equal(persistenceFailure.status, 503);
  const afterPersistenceFailure = await fetch(`${baseUrl}/api/v1/projects`, {
    headers: { authorization: `Bearer ${session}` },
  });
  const afterPersistenceFailureProjects = await afterPersistenceFailure.json() as Array<{ repository: string }>;
  assert.equal(afterPersistenceFailureProjects.some((project) => project.repository === "retry-demo"), false);

  const retry = await request();
  assert.equal(retry.status, 201);
});

test("concurrent project requests reuse the in-progress clone", async () => {
  const session = await createSession("alice");
  const before = cloneCount;
  const createProject = () => fetch(`${baseUrl}/api/v1/projects`, {
    method: "POST",
    headers: { authorization: `Bearer ${session}`, "content-type": "application/json" },
    body: JSON.stringify({ owner: "acme", repository: "concurrent-demo" }),
  });
  const [first, second] = await Promise.all([createProject(), createProject()]);
  assert.ok([200, 201].includes(first.status));
  assert.ok([200, 201].includes(second.status));
  assert.equal(cloneCount - before, 1);
  const firstProject = await first.json() as { id: string };
  const secondProject = await second.json() as { id: string };
  assert.equal(firstProject.id, secondProject.id);
});

test("repository listing returns GitHub metadata including privacy and default branch", async () => {
  const session = await createSession("alice");
  const response = await fetch(`${baseUrl}/api/v1/github/repos`, {
    headers: { authorization: `Bearer ${session}` },
  });
  assert.equal(response.status, 200);
  assert.deepEqual(await response.json(), [{
    id: 17,
    name: "demo",
    owner: "acme",
    description: "Test repository",
    defaultBranch: "main",
    private: true,
    htmlUrl: "https://github.com/acme/demo",
    cloneUrl: "https://github.com/acme/demo.git",
  }]);
});

test("GitHub repository pagination is bounded", async () => {
  const session = await createSession("alice");
  const response = await fetch(`${baseUrl}/api/v1/github/repos?per_page=101`, {
    headers: { authorization: `Bearer ${session}` },
  });
  assert.equal(response.status, 400);
  assert.deepEqual(await response.json(), { error: "invalid_pagination" });
});

test("file reads reject traversal and symlinks outside the project, and identify binary/large files", async () => {
  const alice = await createSession("alice");
  const projectsResponse = await fetch(`${baseUrl}/api/v1/projects`, {
    headers: { authorization: `Bearer ${alice}` },
  });
  const projects = await projectsResponse.json() as Array<{ id: string }>;
  const projectId = projects[0]!.id;

  const traversal = await fetch(
    `${baseUrl}/api/v1/projects/${projectId}/files/content?path=${encodeURIComponent("../../outside-secret.txt")}`,
    { headers: { authorization: `Bearer ${alice}` } },
  );
  assert.equal(traversal.status, 400);

  const symlinkResponse = await fetch(
    `${baseUrl}/api/v1/projects/${projectId}/files/content?path=outside-link`,
    { headers: { authorization: `Bearer ${alice}` } },
  );
  assert.equal(symlinkResponse.status, 400);

  const binary = await fetch(
    `${baseUrl}/api/v1/projects/${projectId}/files/content?path=binary.bin`,
    { headers: { authorization: `Bearer ${alice}` } },
  );
  assert.deepEqual(await binary.json(), { path: "binary.bin", binary: true, size: 3 });

  const large = await fetch(
    `${baseUrl}/api/v1/projects/${projectId}/files/content?path=large.txt`,
    { headers: { authorization: `Bearer ${alice}` } },
  );
  assert.equal(large.status, 413);

  const text = await fetch(
    `${baseUrl}/api/v1/projects/${projectId}/files/content?path=readme.txt`,
    { headers: { authorization: `Bearer ${alice}` } },
  );
  assert.equal((await text.json() as { content: string }).content, "project file contents\n");
});

test("Git read operations report branches, commits, diffs, and status", async () => {
  const alice = await createSession("alice");
  const projectsResponse = await fetch(`${baseUrl}/api/v1/projects`, {
    headers: { authorization: `Bearer ${alice}` },
  });
  const projects = await projectsResponse.json() as Array<{ id: string }>;
  const projectId = projects[0]!.id;
  const headers = { authorization: `Bearer ${alice}` };

  const branches = await fetch(`${baseUrl}/api/v1/projects/${projectId}/git/branches`, { headers });
  assert.deepEqual(await branches.json(), { current: "main", branches: ["main", "feature/test"] });
  const commits = await fetch(`${baseUrl}/api/v1/projects/${projectId}/git/commits`, { headers });
  assert.equal((await commits.json() as Array<{ author: string }>)[0]?.author, "Alice");
  const diff = await fetch(`${baseUrl}/api/v1/projects/${projectId}/git/diff?base=main&head=HEAD`, { headers });
  assert.match((await diff.json() as { diff: string }).diff, /diff --git/);
  returnLargeDiff = true;
  const oversizedDiff = await fetch(
    `${baseUrl}/api/v1/projects/${projectId}/git/diff?base=main&head=HEAD`,
    { headers },
  );
  returnLargeDiff = false;
  assert.equal(oversizedDiff.status, 413);
  const status = await fetch(`${baseUrl}/api/v1/projects/${projectId}/git/status`, { headers });
  assert.deepEqual(await status.json(), { status: "## main\n" });

  const branch = await fetch(`${baseUrl}/api/v1/projects/${projectId}/git/branches`, {
    method: "POST",
    headers: { ...headers, "content-type": "application/json" },
    body: JSON.stringify({ name: "feature/explicit" }),
  });
  assert.equal(branch.status, 201);
  assert.ok(gitCommands.some((args) => args[0] === "switch" && args[1] === "-c"));
  assert.equal(gitCommands.some((args) => args[0] === "push" || args[0] === "commit"), false);
  const invalidLimit = await fetch(`${baseUrl}/api/v1/projects/${projectId}/git/commits?limit=1000`, { headers });
  assert.equal(invalidLimit.status, 400);
});

test("GitHub API rate limits are reported explicitly", async () => {
  const session = await createSession("alice");
  rateLimitNextRepoList = true;
  const response = await fetch(`${baseUrl}/api/v1/github/repos`, {
    headers: { authorization: `Bearer ${session}` },
  });
  assert.equal(response.status, 403);
  assert.deepEqual(await response.json(), {
    error: "rate_limited",
    status: 403,
    message: "API rate limit exceeded",
    reset: "1893456000",
  });
});
test("GitHub user tokens refresh before expiry", async () => {
  const session = await createSession("alice", "alice-short");
  await new Promise((resolve) => setTimeout(resolve, 1100));
  const response = await fetch(`${baseUrl}/api/v1/github/account`, {
    headers: { authorization: `Bearer ${session}` },
  });
  assert.equal(response.status, 200);
  assert.ok(apiCalls.includes("POST /login/oauth/access_token"));
  assert.deepEqual(await response.json(), {
    login: "alice",
    name: "Alice",
    avatarUrl: null,
    htmlUrl: "https://github.com/alice",
  });
});

test("logout revokes the backend session and GitHub token", async () => {
  const session = await createSession("bob");
  const response = await fetch(`${baseUrl}/api/v1/auth/github/logout`, {
    method: "POST",
    headers: { authorization: `Bearer ${session}` },
  });
  assert.equal(response.status, 200);
  const afterLogout = await fetch(`${baseUrl}/api/v1/github/account`, {
    headers: { authorization: `Bearer ${session}` },
  });
  assert.equal(afterLogout.status, 401);
});
