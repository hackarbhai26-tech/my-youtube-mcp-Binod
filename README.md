# YouTube MCP Server Binod

A self-hostable YouTube integration for MCP clients. It uses the official YouTube Data API v3 and YouTube Analytics API through Google OAuth 2.0.

## What is included

- MCP Streamable HTTP endpoint: `POST /mcp`
- Per-user Bearer API keys, with admin-only user provisioning
- Multiple YouTube channels per API user, with separately encrypted OAuth tokens
- MCP tools to list connected channels and switch the active channel
- Google OAuth 2.0 authorization-code flow with one-time, expiring state
- AES-256-GCM encrypted OAuth token storage in PostgreSQL
- Health endpoint at `GET /health`
- Docker deployment and Render Blueprint
- Termux-compatible Node.js development workflow

## MCP tools

1. `youtube_list_connected_channels`
2. `youtube_set_active_channel`
3. `youtube_get_my_channel`
4. `youtube_search_videos`
5. `youtube_list_my_videos`
6. `youtube_get_analytics`
7. `youtube_list_playlists`
8. `youtube_create_playlist`
9. `youtube_add_video_to_playlist`
10. `youtube_list_video_comments`
11. `youtube_reply_to_comment`
12. `youtube_update_video`
13. `youtube_delete_video` — requires `confirm=true`

Tool availability depends on Google OAuth scopes, channel permissions, API quota, and YouTube policy. This project does not bypass YouTube restrictions.

## Requirements

- Node.js 20+
- PostgreSQL database (a free-tier database may be used within its provider limits)
- Google Cloud project with YouTube Data API v3 and YouTube Analytics API enabled
- Google OAuth 2.0 Web application credentials

## Run locally or in Termux

```bash
pkg update -y
pkg install nodejs-lts git -y
git clone https://github.com/hackarbhai26-tech/my-youtube-mcp-Binod.git
cd my-youtube-mcp-Binod
npm install
cp .env.example .env
```

Edit `.env` with your own values. Generate secrets:

```bash
openssl rand -hex 32
openssl rand -base64 48
```

Use the first output for `TOKEN_ENCRYPTION_KEY` and the second for `BOOTSTRAP_API_KEY`. Never publish `.env` or paste secrets into public issues.

```bash
npm run build
npm start
```

Check `http://127.0.0.1:3000/health`.

## Google OAuth setup

1. Create a project in Google Cloud Console.
2. Enable YouTube Data API v3 and YouTube Analytics API.
3. Configure the OAuth consent screen.
4. Create an OAuth Client ID of type Web application.
5. Add this exact authorized redirect URI: `https://YOUR_HOST/oauth/google/callback`.
6. Put the Client ID, Client Secret and matching redirect URI into your host's environment variables.

Connect the admin YouTube account:

```bash
curl -H "Authorization: Bearer YOUR_BOOTSTRAP_API_KEY" \
  https://YOUR_HOST/oauth/google/start
```

Open the returned `authorizationUrl` and approve access. During Google account selection, choose the YouTube channel/brand account you want to connect. Repeat the OAuth flow to add another channel to the same API user. The callback stores each channel separately and makes the newly connected channel active. Use `youtube_list_connected_channels` to see connections and `youtube_set_active_channel` with its `channelId` to switch. Existing single-channel token records are migrated into the new channel table when the account is next connected or used.

## Create separate user keys

```bash
curl -X POST https://YOUR_HOST/admin/users \
  -H "Authorization: Bearer YOUR_BOOTSTRAP_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"userId":"creator_01"}'
```

The API key is returned once. Store it securely. The user must connect their own Google account using their own key.

## MCP client connection

- URL: `https://YOUR_HOST/mcp`
- Transport: Streamable HTTP
- Header: `Authorization: Bearer YOUR_USER_API_KEY`

The endpoint is stateless; each request is authenticated independently.

## Free-tier deployment notes

The source code and required APIs can be used without a paid license. Hosting and database providers have independent free-tier limits, sleep/idle behavior, storage caps, quotas, and policy changes. A free deployment is not guaranteed to be continuously online. Render's free web service can be used with an external PostgreSQL provider; configure `DATABASE_URL` yourself. Do not assume a free managed PostgreSQL database is bundled with this Blueprint.

## Environment variables

See `.env.example`. Required values:
- `DATABASE_URL`
- `TOKEN_ENCRYPTION_KEY` (64 hex characters)
- `BOOTSTRAP_API_KEY` (at least 32 characters)
- `GOOGLE_CLIENT_ID`
- `GOOGLE_CLIENT_SECRET`
- `GOOGLE_REDIRECT_URI`

## Security checklist

- Keep `.env`, OAuth secrets, API keys and user tokens out of Git.
- Use HTTPS in production.
- Use a strong unique encryption key and back up the database securely.
- Restrict Google OAuth scopes and publish/verify the consent screen as required before distributing broadly.
- Add rate limiting, key rotation/revocation, audit logging, monitoring, backups and security review before operating as a public multi-user service.

## License

MIT
