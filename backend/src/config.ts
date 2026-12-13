export interface ServerConfig {
  host: string;
  port: number;
  databaseUrl?: string;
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
  };
}
