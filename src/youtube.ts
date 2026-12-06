import { google, youtube_v3 } from "googleapis";
import { pool } from "./db.js";
import { decryptJson, encryptJson } from "./security.js";

type Tokens = {
  access_token?: string | null;
  refresh_token?: string | null;
  scope?: string;
  token_type?: string;
  expiry_date?: number | null;
};

export function oauthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

export async function saveTokens(userId: string, tokens: Tokens) {
  const previous = await pool.query(
    "SELECT encrypted_tokens FROM google_tokens WHERE user_id=$1", [userId]
  );
  let merged = tokens;
  if (!tokens.refresh_token && previous.rowCount) {
    merged = { ...decryptJson<Tokens>(previous.rows[0].encrypted_tokens), ...tokens };
  }
  await pool.query(
    `INSERT INTO google_tokens(user_id, encrypted_tokens) VALUES($1,$2)
     ON CONFLICT(user_id) DO UPDATE
     SET encrypted_tokens=EXCLUDED.encrypted_tokens, updated_at=NOW()`,
    [userId, encryptJson(merged)]
  );
}

async function credentials(userId: string) {
  const result = await pool.query(
    "SELECT encrypted_tokens FROM google_tokens WHERE user_id=$1", [userId]
  );
  if (!result.rowCount) {
    throw new Error("YouTube account not connected. Call /oauth/google/start with your API key.");
  }
  const auth = oauthClient();
  auth.setCredentials(decryptJson<Tokens>(result.rows[0].encrypted_tokens));
  auth.on("tokens", tokens => { void saveTokens(userId, tokens as Tokens); });
  return auth;
}

export async function getYouTube(userId: string) {
  return google.youtube({ version: "v3", auth: await credentials(userId) });
}

export async function getAnalytics(userId: string) {
  return google.youtubeAnalytics({ version: "v2", auth: await credentials(userId) });
}

export type YouTubeClient = youtube_v3.Youtube;
