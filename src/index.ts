import "dotenv/config";
import express, { Request, Response } from "express";
import { createHash, randomBytes } from "node:crypto";
import { McpServer } from "@modelcontextprotocol/sdk/server/mcp.js";
import { StreamableHTTPServerTransport } from "@modelcontextprotocol/sdk/server/streamableHttp.js";
import { z } from "zod";
import { migrate, pool } from "./db.js";
import { hashApiKey, resolveUser } from "./security.js";
import { getAnalytics, getYouTube, identifyChannel, listConnectedChannels, oauthClient, saveTokens, setActiveChannel } from "./youtube.js";

const app = express();
app.disable("x-powered-by");
app.use(express.json({ limit: "1mb" }));

const bearer = (req: Request) =>
  req.header("authorization")?.replace(/^Bearer\s+/i, "").trim();

app.get("/", (_req, res) => res.json({
  name: "YouTube MCP Server Binod",
  transport: "Streamable HTTP",
  endpoint: "/mcp",
  health: "/health"
}));
app.get("/health", (_req, res) => res.json({
  ok: true, service: "youtube-mcp-server-binod", timestamp: new Date().toISOString()
}));

app.post("/admin/users", async (req, res) => {
  try {
    if (await resolveUser(bearer(req)) !== "admin") {
      return res.status(403).json({ error: "Admin API key required" });
    }
    const userId = String(req.body?.userId ?? "").trim();
    if (!/^[a-zA-Z0-9_-]{3,64}$/.test(userId)) {
      return res.status(400).json({ error: "userId must be 3-64 letters, numbers, _ or -" });
    }
    const apiKey = randomBytes(32).toString("base64url");
    await pool.query(
      "INSERT INTO app_users(id, api_key_hash) VALUES($1,$2)",
      [userId, hashApiKey(apiKey)]
    );
    return res.status(201).json({
      userId, apiKey, warning: "Copy this key now. It will not be shown again."
    });
  } catch (error) {
    return res.status(409).json({ error: error instanceof Error ? error.message : "Could not create user" });
  }
});

app.get("/oauth/google/start", async (req, res) => {
  try {
    const userId = await resolveUser(bearer(req));
    if (!userId) return res.status(401).json({ error: "Valid Bearer API key required" });
    if (!process.env.GOOGLE_CLIENT_ID || !process.env.GOOGLE_CLIENT_SECRET || !process.env.GOOGLE_REDIRECT_URI) {
      return res.status(503).json({ error: "Google OAuth environment variables are not configured" });
    }
    const state = randomBytes(32).toString("hex");
    const stateHash = createHash("sha256").update(state).digest("hex");
    await pool.query(
      "INSERT INTO oauth_states(state_hash,user_id,expires_at) VALUES($1,$2,NOW()+INTERVAL '10 minutes')",
      [stateHash, userId]
    );
    const authorizationUrl = oauthClient().generateAuthUrl({
      access_type: "offline",
      prompt: "consent",
      state,
      scope: [
        "https://www.googleapis.com/auth/youtube",
        "https://www.googleapis.com/auth/yt-analytics.readonly"
      ]
    });
    return res.json({ authorizationUrl, expiresInSeconds: 600 });
  } catch (error) {
    return res.status(500).json({ error: error instanceof Error ? error.message : "OAuth setup failed" });
  }
});

app.get("/oauth/google/callback", async (req, res) => {
  try {
    const state = String(req.query.state ?? "");
    const code = String(req.query.code ?? "");
    if (!state || !code) return res.status(400).send("Missing OAuth state or code.");
    const stateHash = createHash("sha256").update(state).digest("hex");
    const result = await pool.query(
      "DELETE FROM oauth_states WHERE state_hash=$1 AND expires_at>NOW() RETURNING user_id",
      [stateHash]
    );
    if (!result.rowCount) return res.status(400).send("Invalid or expired OAuth state.");
    const { tokens } = await oauthClient().getToken(code);
    const userId = String(result.rows[0].user_id);
    const identity = await identifyChannel(tokens);
    await saveTokens(userId, identity.channelId, identity.title, tokens);
    return res.send("YouTube account connected. You may close this page.");
  } catch (error) {
    console.error("OAuth callback failed", error);
    return res.status(500).send("YouTube connection failed. Check server logs.");
  }
});

function textResult(value: unknown) {
  return { content: [{ type: "text" as const, text: JSON.stringify(value, null, 2) }] };
}

function createMcpServer(userId: string) {
  const server = new McpServer({ name: "youtube-mcp-server-binod", version: "1.0.0" });

  server.tool("youtube_list_connected_channels", "List every YouTube channel connected to this API key and show which one is active.", {}, async () => {
    return textResult(await listConnectedChannels(userId));
  });

  server.tool("youtube_set_active_channel", "Switch the active YouTube channel. All channel-management tools will use this channel until switched again.", {
    channelId: z.string().min(1)
  }, async ({ channelId }) => {
    return textResult(await setActiveChannel(userId, channelId));
  });

  server.tool("youtube_get_my_channel", "Get the active connected channel profile, statistics and uploads playlist.", {}, async () => {
    const yt = await getYouTube(userId);
    const r = await yt.channels.list({ part: ["snippet", "statistics", "contentDetails"], mine: true });
    return textResult(r.data.items ?? []);
  });

  server.tool("youtube_search_videos", "Search public YouTube videos.", {
    query: z.string().min(1).max(200),
    maxResults: z.number().int().min(1).max(50).default(10),
    order: z.enum(["relevance", "date", "viewCount", "rating", "title"]).default("relevance")
  }, async ({ query, maxResults, order }) => {
    const yt = await getYouTube(userId);
    const r = await yt.search.list({ part: ["snippet"], q: query, type: ["video"], maxResults, order });
    return textResult(r.data.items ?? []);
  });

  server.tool("youtube_list_my_videos", "List recent uploads from the connected channel.", {
    maxResults: z.number().int().min(1).max(50).default(20)
  }, async ({ maxResults }) => {
    const yt = await getYouTube(userId);
    const c = await yt.channels.list({ part: ["contentDetails"], mine: true });
    const uploads = c.data.items?.[0]?.contentDetails?.relatedPlaylists?.uploads;
    if (!uploads) throw new Error("No uploads playlist found.");
    const r = await yt.playlistItems.list({
      part: ["snippet", "contentDetails"], playlistId: uploads, maxResults
    });
    return textResult(r.data.items ?? []);
  });

  server.tool("youtube_get_analytics", "Read daily channel analytics for a date range.", {
    startDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/),
    endDate: z.string().regex(/^\d{4}-\d{2}-\d{2}$/)
  }, async ({ startDate, endDate }) => {
    if (startDate > endDate) throw new Error("startDate must be on or before endDate");
    const api = await getAnalytics(userId);
    const r = await api.reports.query({
      ids: "channel==MINE", startDate, endDate,
      metrics: "views,estimatedMinutesWatched,subscribersGained,subscribersLost",
      dimensions: "day", sort: "day"
    });
    return textResult(r.data);
  });

  server.tool("youtube_list_playlists", "List playlists owned by the connected channel.", {
    maxResults: z.number().int().min(1).max(50).default(25)
  }, async ({ maxResults }) => {
    const yt = await getYouTube(userId);
    const r = await yt.playlists.list({ part: ["snippet", "status", "contentDetails"], mine: true, maxResults });
    return textResult(r.data.items ?? []);
  });

  server.tool("youtube_create_playlist", "Create a playlist. Defaults to private visibility.", {
    title: z.string().min(1).max(150),
    description: z.string().max(5000).optional(),
    privacyStatus: z.enum(["private", "public", "unlisted"]).default("private")
  }, async ({ title, description, privacyStatus }) => {
    const yt = await getYouTube(userId);
    const r = await yt.playlists.insert({
      part: ["snippet", "status"],
      requestBody: { snippet: { title, description }, status: { privacyStatus } }
    });
    return textResult(r.data);
  });

  server.tool("youtube_add_video_to_playlist", "Add a video to one of the channel's playlists.", {
    playlistId: z.string().min(1),
    videoId: z.string().min(1)
  }, async ({ playlistId, videoId }) => {
    const yt = await getYouTube(userId);
    const r = await yt.playlistItems.insert({
      part: ["snippet"],
      requestBody: { snippet: { playlistId, resourceId: { kind: "youtube#video", videoId } } }
    });
    return textResult(r.data);
  });

  server.tool("youtube_list_video_comments", "List top-level comments for a video.", {
    videoId: z.string().min(1),
    maxResults: z.number().int().min(1).max(100).default(20)
  }, async ({ videoId, maxResults }) => {
    const yt = await getYouTube(userId);
    const r = await yt.commentThreads.list({
      part: ["snippet", "replies"], videoId, maxResults, textFormat: "plainText"
    });
    return textResult(r.data.items ?? []);
  });

  server.tool("youtube_reply_to_comment", "Reply to a comment on a video. Requires channel authorization.", {
    parentId: z.string().min(1),
    text: z.string().min(1).max(10000)
  }, async ({ parentId, text }) => {
    const yt = await getYouTube(userId);
    const r = await yt.comments.insert({
      part: ["snippet"],
      requestBody: { snippet: { parentId, textOriginal: text } }
    });
    return textResult(r.data);
  });

  server.tool("youtube_update_video", "Update title, description or privacy of a video owned by the connected channel.", {
    videoId: z.string().min(1),
    title: z.string().min(1).max(100).optional(),
    description: z.string().max(5000).optional(),
    privacyStatus: z.enum(["private", "public", "unlisted"]).optional()
  }, async ({ videoId, title, description, privacyStatus }) => {
    if (!title && description === undefined && !privacyStatus) throw new Error("Provide at least one field to update.");
    const yt = await getYouTube(userId);
    const existing = await yt.videos.list({ part: ["snippet", "status"], id: [videoId] });
    const video = existing.data.items?.[0];
    if (!video) throw new Error("Video not found or not accessible.");
    const r = await yt.videos.update({
      part: ["snippet", "status"],
      requestBody: {
        id: videoId,
        snippet: {
          title: title ?? video.snippet?.title ?? "",
          description: description ?? video.snippet?.description ?? "",
          categoryId: video.snippet?.categoryId ?? "22"
        },
        status: { privacyStatus: privacyStatus ?? video.status?.privacyStatus ?? "private" }
      }
    });
    return textResult(r.data);
  });

  server.tool("youtube_delete_video", "Permanently delete a video owned by the connected channel. Requires explicit confirm=true.", {
    videoId: z.string().min(1),
    confirm: z.literal(true)
  }, async ({ videoId }) => {
    const yt = await getYouTube(userId);
    await yt.videos.delete({ id: videoId });
    return textResult({ success: true, videoId, message: "Video deletion request completed." });
  });

  return server;
}

app.post("/mcp", async (req: Request, res: Response) => {
  let server: McpServer | undefined;
  let transport: StreamableHTTPServerTransport | undefined;
  try {
    const userId = await resolveUser(bearer(req));
    if (!userId) return res.status(401).json({ error: "A valid Bearer API key is required." });
    server = createMcpServer(userId);
    transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined });
    res.on("close", () => {
      void transport?.close();
      void server?.close();
    });
    await server.connect(transport);
    await transport.handleRequest(req, res, req.body);
  } catch (error) {
    console.error("MCP request failed", error);
    if (!res.headersSent) res.status(500).json({ error: "MCP request failed. Check server logs." });
  }
});

app.get("/mcp", (_req, res) => res.status(405).json({ error: "This stateless MCP endpoint accepts POST requests." }));
app.delete("/mcp", (_req, res) => res.status(405).json({ error: "This stateless MCP endpoint does not use sessions." }));

const port = Number(process.env.PORT ?? 3000);
await migrate();
app.listen(port, "0.0.0.0", () => {
  console.log(`YouTube MCP Server Binod listening on port ${port}`);
});
