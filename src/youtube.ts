import { google, youtube_v3 } from "googleapis";
import { pool } from "./db.js";
import { decryptJson, encryptJson } from "./security.js";

type Tokens = {
  access_token?: string | null;
  refresh_token?: string | null;
  scope?: string;
  token_type?: string | null;
  expiry_date?: number | null;
};

type ConnectedChannel = {
  channelId: string;
  title: string;
  connectedAt: string;
  active: boolean;
};

export function oauthClient() {
  return new google.auth.OAuth2(
    process.env.GOOGLE_CLIENT_ID,
    process.env.GOOGLE_CLIENT_SECRET,
    process.env.GOOGLE_REDIRECT_URI
  );
}

export async function identifyChannel(tokens: Tokens) {
  const auth = oauthClient();
  auth.setCredentials(tokens);
  const yt = google.youtube({ version: "v3", auth });
  const result = await yt.channels.list({
    part: ["snippet"],
    mine: true,
    maxResults: 50
  });
  const channel = result.data.items?.[0];
  if (!channel?.id) throw new Error("No YouTube channel was returned for this Google account.");
  return { channelId: channel.id, title: channel.snippet?.title ?? channel.id };
}

export async function saveTokens(
  userId: string,
  channelId: string,
  channelTitle: string,
  tokens: Tokens
) {
  // Preserve the original single-channel connection when upgrading an existing database.
  const legacy = await pool.query(
    "SELECT encrypted_tokens FROM google_tokens WHERE user_id=$1",
    [userId]
  );
  if (legacy.rowCount) {
    const legacyTokens = decryptJson<Tokens>(legacy.rows[0].encrypted_tokens);
    const legacyIdentity = await identifyChannel(legacyTokens);
    if (legacyIdentity.channelId !== channelId) {
      await pool.query(
        `INSERT INTO google_channel_tokens(user_id, channel_id, channel_title, encrypted_tokens)
         VALUES($1,$2,$3,$4) ON CONFLICT(user_id, channel_id) DO NOTHING`,
        [userId, legacyIdentity.channelId, legacyIdentity.title, encryptJson(legacyTokens)]
      );
    }
    await pool.query("DELETE FROM google_tokens WHERE user_id=$1", [userId]);
  }
  const previous = await pool.query(
    "SELECT encrypted_tokens FROM google_channel_tokens WHERE user_id=$1 AND channel_id=$2",
    [userId, channelId]
  );
  let merged = tokens;
  if (!tokens.refresh_token && previous.rowCount) {
    merged = { ...decryptJson<Tokens>(previous.rows[0].encrypted_tokens), ...tokens };
  }
  await pool.query(
    `INSERT INTO google_channel_tokens(user_id, channel_id, channel_title, encrypted_tokens)
     VALUES($1,$2,$3,$4)
     ON CONFLICT(user_id, channel_id) DO UPDATE
     SET channel_title=EXCLUDED.channel_title,
         encrypted_tokens=EXCLUDED.encrypted_tokens, updated_at=NOW()`,
    [userId, channelId, channelTitle, encryptJson(merged)]
  );
  await pool.query(
    "UPDATE app_users SET active_channel_id=$2 WHERE id=$1",
    [userId, channelId]
  );
}

export async function listConnectedChannels(userId: string): Promise<ConnectedChannel[]> {
  const result = await pool.query(
    `SELECT c.channel_id, c.channel_title, c.connected_at, u.active_channel_id
     FROM google_channel_tokens c
     JOIN app_users u ON u.id=c.user_id
     WHERE c.user_id=$1
     ORDER BY c.connected_at ASC`,
    [userId]
  );
  return result.rows.map(row => ({
    channelId: String(row.channel_id),
    title: String(row.channel_title),
    connectedAt: new Date(row.connected_at).toISOString(),
    active: row.channel_id === row.active_channel_id
  }));
}

export async function setActiveChannel(userId: string, channelId: string) {
  const result = await pool.query(
    "UPDATE app_users SET active_channel_id=$2 WHERE id=$1 AND EXISTS (SELECT 1 FROM google_channel_tokens WHERE user_id=$1 AND channel_id=$2) RETURNING id",
    [userId, channelId]
  );
  if (!result.rowCount) throw new Error("Channel is not connected to this API user.");
  return { success: true, activeChannelId: channelId };
}

async function credentials(userId: string) {
  let result = await pool.query(
    `SELECT c.channel_id, c.channel_title, c.encrypted_tokens
     FROM google_channel_tokens c
     JOIN app_users u ON u.id=c.user_id
     WHERE c.user_id=$1
     ORDER BY (c.channel_id=u.active_channel_id) DESC, c.connected_at DESC
     LIMIT 1`,
    [userId]
  );

  // Backward-compatible migration: promote the original single-channel token
  // into the new channel-keyed table the first time this user is accessed.
  if (!result.rowCount) {
    const legacy = await pool.query(
      "SELECT encrypted_tokens FROM google_tokens WHERE user_id=$1",
      [userId]
    );
    if (legacy.rowCount) {
      const oldTokens = decryptJson<Tokens>(legacy.rows[0].encrypted_tokens);
      const identity = await identifyChannel(oldTokens);
      await saveTokens(userId, identity.channelId, identity.title, oldTokens);
      result = await pool.query(
        "SELECT channel_id, channel_title, encrypted_tokens FROM google_channel_tokens WHERE user_id=$1 AND channel_id=$2",
        [userId, identity.channelId]
      );
    }
  }

  if (!result.rowCount) {
    throw new Error("No YouTube channel connected. Call /oauth/google/start and approve a channel first.");
  }

  const row = result.rows[0];
  const auth = oauthClient();
  auth.setCredentials(decryptJson<Tokens>(row.encrypted_tokens));
  auth.on("tokens", tokens => {
    void saveTokens(userId, String(row.channel_id), String(row.channel_title), tokens as Tokens);
  });
  return auth;
}

export async function getYouTube(userId: string) {
  return google.youtube({ version: "v3", auth: await credentials(userId) });
}

export async function getAnalytics(userId: string) {
  return google.youtubeAnalytics({ version: "v2", auth: await credentials(userId) });
}

export type YouTubeClient = youtube_v3.Youtube;
