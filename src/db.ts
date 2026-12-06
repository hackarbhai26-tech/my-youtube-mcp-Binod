import pg from "pg";
import { createHash } from "node:crypto";

const { Pool } = pg;
if (!process.env.DATABASE_URL) throw new Error("DATABASE_URL is required");

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : undefined,
  max: 5,
  idleTimeoutMillis: 30_000,
  connectionTimeoutMillis: 10_000
});

export async function migrate() {
  await pool.query(`
    CREATE TABLE IF NOT EXISTS app_users (
      id TEXT PRIMARY KEY,
      api_key_hash TEXT UNIQUE NOT NULL,
      created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS google_tokens (
      user_id TEXT PRIMARY KEY REFERENCES app_users(id) ON DELETE CASCADE,
      encrypted_tokens TEXT NOT NULL,
      updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
    );
    CREATE TABLE IF NOT EXISTS oauth_states (
      state_hash TEXT PRIMARY KEY,
      user_id TEXT NOT NULL REFERENCES app_users(id) ON DELETE CASCADE,
      expires_at TIMESTAMPTZ NOT NULL
    );
  `);

  const bootstrap = process.env.BOOTSTRAP_API_KEY;
  if (!bootstrap || bootstrap.length < 32) {
    throw new Error("BOOTSTRAP_API_KEY must be set to a random secret of at least 32 characters");
  }
  const hash = createHash("sha256").update(bootstrap).digest("hex");
  await pool.query(
    "INSERT INTO app_users(id, api_key_hash) VALUES($1,$2) ON CONFLICT(id) DO NOTHING",
    ["admin", hash]
  );
}
