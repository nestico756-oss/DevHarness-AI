import assert from "node:assert/strict";
import { test } from "node:test";
import { loadConfig } from "../config.js";

test("configuration defaults to loopback and a development port", () => {
  assert.deepEqual(loadConfig({}), {
    nodeEnv: "development",
    host: "127.0.0.1",
    port: 3000,
    databaseUrl: undefined,
    githubClientId: undefined,
    githubClientSecret: undefined,
    githubOAuthRedirectUri: undefined,
    githubAuthorizeUrl: "https://github.com/login/oauth/authorize",
    githubTokenUrl: "https://github.com/login/oauth/access_token",
    workspaceRoot: "./workspace",
  });
});

test("configuration rejects invalid ports", () => {
  assert.throws(() => loadConfig({ PORT: "70000" }), /PORT must be an integer/);
});

test("production configuration requires PostgreSQL and an absolute workspace", () => {
  assert.throws(() => loadConfig({ NODE_ENV: "production" }), /DATABASE_URL.*PostgreSQL/);
  assert.throws(() => loadConfig({
    NODE_ENV: "production",
    DATABASE_URL: "not a URL",
  }), /DATABASE_URL.*PostgreSQL/);
  assert.throws(() => loadConfig({
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://user:password@db.example.test/devharness",
  }), /DEVHARNESS_WORKSPACE_ROOT.*absolute persistent path/);
});

test("production GitHub credentials must be complete and use a real HTTPS callback", () => {
  const base = {
    NODE_ENV: "production",
    DATABASE_URL: "postgresql://user:password@db.example.test/devharness",
    DEVHARNESS_WORKSPACE_ROOT: "/srv/devharness/workspace",
  };
  assert.throws(() => loadConfig({ ...base, GITHUB_CLIENT_ID: "client-id" }), /client ID, client secret, and callback URL together/);
  assert.throws(() => loadConfig({
    ...base,
    GITHUB_CLIENT_ID: "client-id",
    GITHUB_CLIENT_SECRET: "client-secret",
    GITHUB_OAUTH_REDIRECT_URI: "https://api.example.invalid/api/v1/auth/github/callback",
  }), /non-placeholder HTTPS URL/);
  assert.throws(() => loadConfig({
    ...base,
    GITHUB_CLIENT_ID: "client-id",
    GITHUB_CLIENT_SECRET: "client-secret",
    GITHUB_OAUTH_REDIRECT_URI: "https://api.example.test/api/v1/auth/github/callback",
    GITHUB_TOKEN_URL: "https://attacker.example/token",
  }), /endpoints must use github.com/);

  const config = loadConfig({
    ...base,
    GITHUB_CLIENT_ID: "client-id",
    GITHUB_CLIENT_SECRET: "client-secret",
    GITHUB_OAUTH_REDIRECT_URI: "https://api.example.test/api/v1/auth/github/callback",
  });
  assert.equal(config.nodeEnv, "production");
});
