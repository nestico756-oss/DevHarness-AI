import { Pool } from "pg";

export function createDatabasePool(databaseUrl: string | undefined): Pool {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to start the backend");
  }

  return new Pool({ connectionString: databaseUrl });
}
