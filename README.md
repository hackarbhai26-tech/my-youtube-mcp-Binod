# YouTube MCP Server Binod

Multi-user foundation for connecting AI clients to YouTube through Model Context Protocol (MCP) over Streamable HTTP.

## Current implementation (starter release)

- MCP endpoint: `POST /mcp` (stateless Streamable HTTP)
- Bearer API-key authentication, mapped to an application user
- Per-user Google OAuth token storage encrypted with AES-256-GCM
- Tools: channel details, public video search, uploads list, channel analytics, create playlist
- Health endpoint: `GET /health`
- PostgreSQL persistence
- Docker, Render Blueprint, Railway configuration

**Status:** initial starter foundation; not yet a complete enterprise/public SaaS release. Public self-service signup, per-user API-key issuance, admin UI, billing, rate limiting, audit logging, key rotation, comprehensive tests and full YouTube feature coverage remain to be implemented and security-reviewed.

## Requirements

- Node.js 20+
- PostgreSQL
- Google Cloud project with YouTube Data API v3 and YouTube Analytics API enabled
- Google OAuth 2.0 Web application credentials

## Local setup

1. Copy `.env.example` to `.env`.
2. Set `DATABASE_URL`, `TOKEN_ENCRYPTION_KEY` (64 hex characters), `BOOTSTRAP_API_KEY` (long random secret), and Google OAuth values.
3. In Google Cloud Console, add `http://localhost:3000/oauth/google/callback` as an authorized redirect URI.
4. Run:

```bash
npm install
npm run dev
```

Health check: `http://localhost:3000/health`

## Connect Google / YouTube

First create a user key with the admin API key using `POST /admin/users`. Save the returned key securely. Then use that user's key to start OAuth:

```bash
curl -H "Authorization: Bearer YOUR_USER_API_KEY" \
  "http://localhost:3000/oauth/google/start"
```

Open the returned `authorizationUrl`, grant consent, and return to the MCP endpoint using the same API key.

## MCP client configuration

- URL: `https://YOUR-HOST/mcp`
- Transport: Streamable HTTP
- Header: `Authorization: Bearer YOUR_API_KEY`

## Deployment

### Render

Create a Blueprint from this repository. Render reads `render.yaml`, provisions PostgreSQL, and builds the Docker image. Add the secret variables in the Render dashboard.

### Railway

Deploy this repository using the Dockerfile. Add a PostgreSQL service and set `DATABASE_URL` plus the other environment variables.

For multi-provider failover, configure both deployments to use the same managed PostgreSQL database and identical encryption/auth secrets. Do not use separate databases if users must share state.

## Security / limitations

- Never commit `.env`, OAuth secrets, API keys or user tokens.
- Always use HTTPS in production.
- The bootstrap setup provisions the `admin` identity. The admin can create isolated user identities using `POST /admin/users` with JSON body `{ "userId": "creator_01" }`. The response contains a new API key shown once. Each user uses their own key to start OAuth and call `/mcp`. Protect the admin key carefully; public self-service signup and admin UI are not included yet.
- OAuth state is one-time and expires after 10 minutes.
- Tokens are encrypted at rest with AES-256-GCM.
- The OAuth flow requests YouTube write access plus read-only Analytics access. Google OAuth verification and policy review are required before broad public distribution.
- YouTube features are subject to Google API quota, permissions, account eligibility and YouTube policies.
- Add rate limiting, request auditing, key rotation, backups, monitoring, CSRF protections, automated tests and an independent security review before public launch.

## Roadmap

1. Per-user signup, API key lifecycle and admin dashboard
2. Complete OAuth scopes and channel/video/playlist/comment/caption/thumbnail/live-stream tools
3. Rate limits, audit logs, abuse prevention and billing/quotas
4. Integration tests, CI security scanning and production deployment validation

## License

MIT
