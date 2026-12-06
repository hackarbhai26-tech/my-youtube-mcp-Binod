import "dotenv/config";
import express from "express";
import { randomBytes } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { migrate, pool } from "./db.js";
import { hashApiKey, resolveUser } from "./security.js";
import { getAnalytics, getConsentUrl, getYouTube, oauthClient, saveTokens } from "./youtube.js";

const app = express();
app.use(express.json({ limit: "1mb" }));

app.get("/health", (_req, res) => res.json({ ok: true, service: "youtube-mcp-server-binod" }));

app.post("/admin/users", async (req, res) => {
  const apiKey = req.header("authorization")?.replace(/^Bearer\\s+/i, "");
  const caller = await resolveUser(apiKey);
  if (caller !== "admin") return res.status(403).json({ error: "Admin API key required" });
  const userId = String(req.body?.userId ?? "").trim();
  if (!/^[a-zA-Z0-9_-]{3,64}$/.test(userId)) return res.status(400).json({ error: "userId must be 3-64 characters: letters, numbers, _ or -" });
  const newKey = randomBytes(32).toString("base64url");
  try {
    await pool.query("INSERT INTO app_users(id, api_key_hash) VALUES($1,$2)", [userId, hashApiKey(newKey)]);
    return res.status(201).json({ userId, apiKey: newKey, warning: "Copy this API key now. It is shown only once." });
  } catch {
    return res.status(409).json({ error: "User already exists or could not be created" });
  }
});

app.get("/oauth/google/start", async (req, res) => {
  const apiKey = req.header("authorization")?.replace(/^Bearer\s+/i, "");
  const caller = await resolveUser(apiKey);
  if (!caller) return res.status(401).json({ error: "Bearer API key required" });
  const userId = String(req.query.userId ?? caller);
  if (userId !== caller && caller !== "admin") return res.status(403).json({ error: "Cannot connect another user's account" });
  if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET || !process.env.GOOGLE_REDIRECT_URI)
    return res.status(503).json({ error: "Google OAuth environment variables are not configured" });
  const state = randomBytes(24).toString("hex");
  await pool.query("CREATE TABLE IF NOT EXISTS oauth_states(state TEXT PRIMARY KEY, user_id TEXT NOT NULL, expires_at TIMESTAMPTZ NOT NULL)");
  await pool.query("INSERT INTO oauth_states(state,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '10 minutes')", [state,userId]);
  const url = oauthClient().generateAuthUrl({
    access_type: "offline", prompt: "consent", state,
    scope: ["https://www.googleapis.com/auth/youtube","https://www.googleapis.com/auth/yt-analytics.readonly"]
  });
  res.json({ authorizationUrl: url, expiresInSeconds: 600 });
});

app.get("/oauth/google/callback", async (req, res) => {
  const state = String(req.query.state ?? "");
  const code = String(req.query.code ?? "");
  const found = await pool.query("DELETE FROM oauth_states WHERE state=$1 AND expires_at>NOW() RETURNING user_id", [state]);
  if (!found.rowCount || !code) return res.status(400).send("Invalid or expired OAuth state.");
  const { tokens } = await oauthClient().getToken(code);
  await saveTokens(found.rows[0].user_id, tokens);
  res.send("YouTube account connected successfully. You can close this page.");
});

function makeServer(userId: string) {
  const server = new McpServer({ name: "youtube-mcp-server-binod", version: "0.1.0" });

  server.tool("youtube_get_my_channel", "Get the authenticated user's YouTube channel.", {}, async () => {
    const yt = await getYouTube(userId);
    const response = await yt.channels.list({ part: ["snippet","statistics","contentDetails"], mine: true });
    return { content: [{ type: "text", text: JSON.stringify(response.data.items ?? [], null, 2) }] };
  });

  server.tool("youtube_search_videos", "Search public YouTube videos.", {
    query: z.string().min(1).max(200),
    maxResults: z.number().int().min(1).max(50).default(10)
  }, async ({ query, maxResults }) => {
    const yt = await getYouTube(userId);
    const response = await yt.search.list({ part: ["snippet"], q: query, type: ["video"], maxResults });
    return { content: [{ type: "text", text: JSON.stringify(response.data.items ?? [], null, 2) }] };
  });

  server.tool("youtube_list_my_videos", "List videos uploaded to the authenticated user's channel.", {
    maxResults: z.number().int().min(1).max(50).default(20)
  }, async ({ maxResults }) => {
    const yt = await getYouTube(userId);
    const channel = await yt.channels.list({ part: ["contentDetails"], mine: true });
    const uploads = channel.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploads) throw new Error("No uploads playlist found.");
    const response = await yt.playlistItems.list({ part: ["snippet","contentDetails"], playlistId: uploads, maxResults });
    return { content: [{ type: "text", text: JSON.stringify(response.data.items ?? [], null, 2) }] };
  });

  server.tool("youtube_get_analytics", "Get channel analytics for a date range.", {
    startDate: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/),
    endDate: z.string().regex(/^\\d{4}-\\d{2}-\\d{2}$/)
  }, async ({ startDate, endDate }) => {
    const yt = await getAnalytics(userId);
    const response = await yt.reports.query({
      ids: "channel==MINE", startDate, endDate,
      metrics: "views,estimatedMinutesWatched,subscribersGained,subscribersLost",
      dimensions: "day", sort: "day"
    });
    return { content: [{ type: "text", text: JSON.stringify(response.data, null, 2) }] };
  });

  server.tool("youtube_create_playlist", "Create a playlist on the authenticated user's channel.", {
    title: z.string().min(1).max(150),
    description: z.string().max(5000).optional(),
    privacyStatus: z.enum(["private","public","unlisted"]).default("private")
  }, async ({ title, description, privacyStatus }) => {
    const yt = await getYouTube(userId);
    const response = await yt.playlists.insert({
      part: ["snippet","status"],
      requestBody: { snippet: { title, description }, status: { privacyStatus } }
    });
    return { content: [{ type: "text", text: JSON.stringify(response.data, null, 2) }] };
  });

  return server;
}

app.post("/mcp", async (req, res) => {
  try {
    const apiKey = req.header("authorization")?.replace(/^Bearer\\s+/i, "");
    const userId = await resolveUser(apiKey);
    if (!userId) return res.status(401).json({ error: "A valid Bearer API key is required" });
    const server = makeServer(userId);
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => { void transport.close(); void server.close(); });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP request failed", error);
    if (!res.headersSent) res.status(500).json({ error: "Internal server error" });
  }
});

const port = Number(process.env.PORT ?? 3000);
await migrate();
app.listen(port, "0.0.0.0", () => console.log(`YouTube MCP Server listening on :${port}`));
