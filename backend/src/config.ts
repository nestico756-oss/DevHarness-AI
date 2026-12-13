import path from "node:path";

export interface ServerConfig {
  nodeEnv: string;
  host: string;
  port: number;
  databaseUrl?: string;
  githubClientId?: string;
  githubClientSecret?: string;
  githubOAuthRedirectUri?: string;
  githubAuthorizeUrl: string;
  githubTokenUrl: string;
  workspaceRoot: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const nodeEnv = env.NODE_ENV ?? "development";
  const port = Number(env.PORT ?? "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }

  const host = env.HOST ?? "127.0.0.1";
  if (host.length === 0) {
    throw new Error("HOST must not be empty");
  }

  const databaseUrl = env.DATABASE_URL;
  const githubClientId = env.GITHUB_CLIENT_ID;
  const githubClientSecret = env.GITHUB_CLIENT_SECRET;
  const githubOAuthRedirectUri = env.GITHUB_OAUTH_REDIRECT_URI;
  const githubAuthorizeUrl = env.GITHUB_AUTHORIZE_URL ?? "https://github.com/login/oauth/authorize";
  const githubTokenUrl = env.GITHUB_TOKEN_URL ?? "https://github.com/login/oauth/access_token";
  const workspaceRoot = env.DEVHARNESS_WORKSPACE_ROOT ?? "./workspace";

  if (nodeEnv === "production") {
    let databaseProtocol: string | undefined;
    try {
      databaseProtocol = databaseUrl ? new URL(databaseUrl).protocol : undefined;
    } catch {
      databaseProtocol = undefined;
    }
    if (!databaseProtocol || !["postgres:", "postgresql:"].includes(databaseProtocol)) {
      throw new Error("Production requires DATABASE_URL to use PostgreSQL");
    }

    if (!path.isAbsolute(workspaceRoot)) {
      throw new Error("Production requires DEVHARNESS_WORKSPACE_ROOT to be an absolute persistent path");
    }

    const hasAnyGitHubCredentials = Boolean(githubClientId || githubClientSecret || githubOAuthRedirectUri);
    if (hasAnyGitHubCredentials && !(githubClientId && githubClientSecret && githubOAuthRedirectUri)) {
      throw new Error("Production GitHub authorization requires client ID, client secret, and callback URL together");
    }

    if (githubClientId && githubClientSecret && githubOAuthRedirectUri) {
      let callback: URL;
      try {
        callback = new URL(githubOAuthRedirectUri);
      } catch {
        throw new Error("Production GitHub callback URL is invalid");
      }

      const placeholderHost = callback.hostname === "example.com"
        || callback.hostname.endsWith(".example")
        || callback.hostname.endsWith(".invalid");
      if (
        callback.protocol !== "https:"
        || callback.pathname !== "/api/v1/auth/github/callback"
        || callback.username
        || callback.password
        || callback.search
        || callback.hash
        || placeholderHost
      ) {
        throw new Error("Production GitHub callback must be a non-placeholder HTTPS URL ending in /api/v1/auth/github/callback");
      }
    }

    if (
      githubAuthorizeUrl !== "https://github.com/login/oauth/authorize"
      || githubTokenUrl !== "https://github.com/login/oauth/access_token"
    ) {
      throw new Error("Production GitHub authorization endpoints must use github.com");
    }
  }

  return {
    nodeEnv,
    host,
    port,
    databaseUrl,
    githubClientId,
    githubClientSecret,
    githubOAuthRedirectUri,
    githubAuthorizeUrl,
    githubTokenUrl,
    workspaceRoot,
  };
}
