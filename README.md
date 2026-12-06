# YouTube MCP Server Binod — Full Advanced

A multi-user YouTube integration server for MCP clients using Streamable HTTP.

## Implemented

- Stateless MCP Streamable HTTP endpoint at `POST /mcp`
- Per-user Bearer API keys; admin-only user provisioning at `POST /admin/users`
- Google OAuth 2.0 authorization-code flow with one-time, 10-minute state
- AES-256-GCM encrypted OAuth token storage in PostgreSQL
- MCP tools:
  - `youtube_get_my_channel`
  - `youtube_search_videos`
  - `youtube_list_my_videos`
  - `youtube_get_analytics`
  - `youtube_create_playlist`
  - `youtube_update_playlist`
  - `youtube_delete_playlist`
  - `youtube_add_video_to_playlist`
  - `youtube_update_video`
  - `youtube_delete_video` (explicit confirmation required)
  - `youtube_list_video_comments`
  - `youtube_reply_to_comment`
- Health endpoint, Dockerfile, Render Blueprint, Railway config, GitHub Actions build workflow

## Important release status

This is a **Full Advanced starter implementation**, not a finished enterprise SaaS or fully audited production service. Thumbnail upload, captions management, live broadcast controls, self-service public signup, admin dashboard, billing, rate limiting, audit log, API key rotation/revocation, comprehensive integration tests and operational failover remain future work. Do not advertise these as currently implemented.

## Requirements

- Node.js 20+
- PostgreSQL 14+
- Google Cloud project with YouTube Data API v3 and YouTube Analytics API enabled
- OAuth 2.0 Web application credentials

## Local setup

1. Copy `.env.example` to `.env`.
2. Set `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY` (64 hex characters), `BOOTSTRAP_API_KEY` (long random secret), and Google OAuth values.
3. Set Google OAuth redirect URI to `http://localhost:3000/oauth/google/callback`.
4. Run `npm install`, then `npm run dev`.
5. Check `GET http://localhost:3000/health`.

## Create a user API key

The bootstrap API key provisions the initial admin identity. Use it to create a distinct key for each user:

```bash
curl -X POST http://localhost:3000/admin/users \
  -H "Authorization: Bearer YOUR_BOOTSTRAP_API_KEY" \
  -H "Content-Type: application/json" \
  -d '{"userId":"creator_01"}'
```

Copy the returned API key immediately; it is only returned once. Each user must use their own key. Never distribute the admin key.

## Connect a user's Google account

```bash
curl -H "Authorization: Bearer YOUR_USER_API_KEY" \
  http://localhost:3000/oauth/google/start
```

Open the returned `authorizationUrl` in a browser and approve the requested YouTube and Analytics scopes. The callback stores that user's encrypted tokens.

## MCP client

- Endpoint: `https://YOUR_HOST/mcp`
- Transport: Streamable HTTP
- Header: `Authorization: Bearer YOUR_USER_API_KEY`

Each MCP request is bound to the user represented by its API key.

## Deployment

### Render

Create a Blueprint from this repository using `render.yaml`. Configure `TOKEN_ENCRYPTION_KEY`, `BOOTSTRAP_API_KEY`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, and `GOOGLE_REDIRECT_URI` as secrets. After Render assigns a domain, update the Google OAuth redirect URI to `https://YOUR_RENDER_DOMAIN/oauth/google/callback` and update `GOOGLE_REDIRECT_URI` to exactly match.

### Railway

Deploy from this repository using the Dockerfile and `railway.toml`. Add PostgreSQL and configure the same required environment variables. Update the Google OAuth redirect URI for the Railway domain if using Railway as the active deployment.

### Running both providers

For true failover, both deployments must share one externally reachable managed PostgreSQL database and identical encryption/auth secrets. Separate databases create separate user/token state and are not automatic failover. Avoid running both active against independent databases.

## Security and API limitations

- Never commit `.env`, OAuth client secrets, API keys or user tokens.
- Use HTTPS in production.
- Keep admin bootstrap credentials private.
- The OAuth flow currently requests the broad YouTube scope and read-only Analytics scope. Google verification, consent-screen publishing and policy compliance are required before broad public distribution.
- YouTube API features depend on Google OAuth grants, project quota, channel eligibility and YouTube policies. Some actions may be rejected for restricted channels or unsupported content.
- Before public launch add rate limits, audit logging, key rotation/revocation, user self-service onboarding, abuse prevention, monitoring, backups, security review and integration tests.

## Environment variables

See `.env.example`. Generate encryption key using `openssl rand -hex 32` and generate a unique high-entropy bootstrap key. Do not reuse example values.

## License

MIT
