import pg from "pg";
const { Pool } = pg;

export const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.NODE_ENV === "production" ? { rejectUnauthorized: false } : undefined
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
  `);
  const bootstrap = process.env.BOOTSTRAP_API_KEY;
  if (bootstrap) {
    const { createHash } = await import("node:crypto");
    const hash = createHash("sha256").update(bootstrap).digest("hex");
    await pool.query(
      "INSERT INTO app_users(id, api_key_hash) VALUES($1,$2) ON CONFLICT(id) DO NOTHING",
      ["admin", hash]
    );
  }
}
