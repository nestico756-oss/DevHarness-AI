export interface ServerConfig {
  host: string;
  port: number;
  databaseUrl?: string;
  githubClientId?: string;
  githubClientSecret?: string;
  githubAppId?: string;
  githubAppPrivateKeyPath?: string;
  githubOAuthRedirectUri?: string;
  githubAuthorizeUrl: string;
  githubTokenUrl: string;
  workspaceRoot: string;
}

export function loadConfig(env: NodeJS.ProcessEnv = process.env): ServerConfig {
  const port = Number(env.PORT ?? "3000");
  if (!Number.isInteger(port) || port < 1 || port > 65535) {
    throw new Error("PORT must be an integer between 1 and 65535");
  }

  const host = env.HOST ?? "127.0.0.1";
  if (host.length === 0) {
    throw new Error("HOST must not be empty");
  }

  return {
    host,
    port,
    databaseUrl: env.DATABASE_URL,
    githubClientId: env.GITHUB_CLIENT_ID,
    githubClientSecret: env.GITHUB_CLIENT_SECRET,
    githubAppId: env.GITHUB_APP_ID,
    githubAppPrivateKeyPath: env.GITHUB_APP_PRIVATE_KEY_PATH,
    githubOAuthRedirectUri: env.GITHUB_OAUTH_REDIRECT_URI,
    githubAuthorizeUrl: env.GITHUB_AUTHORIZE_URL ?? "https://github.com/login/oauth/authorize",
    githubTokenUrl: env.GITHUB_TOKEN_URL ?? "https://github.com/login/oauth/access_token",
    workspaceRoot: env.DEVHARNES_WORKSPACE_ROOT ?? env.DEVHARNESS_WORKSPACE_ROOT ?? "./workspace",
  };
}
