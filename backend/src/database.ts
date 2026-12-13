import { Pool } from "pg";

export function createDatabasePool(databaseUrl: string | undefined): Pool {
  if (!databaseUrl) {
    throw new Error("DATABASE_URL is required to start the backend");
  }

  return new Pool({ connectionString: databaseUrl });
}

export interface DatabaseQueryable {
  query(sql: string, params?: unknown[]): Promise<{ rows: Array<Record<string, unknown>> }>;
}

export async function initializeDatabase(database: DatabaseQueryable): Promise<void> {
  await database.query(`
    CREATE TABLE IF NOT EXISTS devharness_projects (
      id TEXT PRIMARY KEY,
      account_login TEXT NOT NULL,
      owner TEXT NOT NULL,
      repository TEXT NOT NULL,
      clone_url TEXT NOT NULL,
      default_branch TEXT NOT NULL,
      private INTEGER NOT NULL DEFAULT 0,
      local_path TEXT NOT NULL,
      sync_status TEXT NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT CURRENT_TIMESTAMP,
      UNIQUE(account_login, owner, repository)
    )
  `);
  await database.query(
    "ALTER TABLE devharness_projects ADD COLUMN IF NOT EXISTS account_login TEXT NOT NULL DEFAULT ''",
  );
  await database.query(
    "ALTER TABLE devharness_projects DROP CONSTRAINT IF EXISTS devharness_projects_owner_repository_key",
  );
  await database.query(
    "CREATE UNIQUE INDEX IF NOT EXISTS devharness_projects_account_repository_key ON devharness_projects (account_login, owner, repository)",
  );
}
