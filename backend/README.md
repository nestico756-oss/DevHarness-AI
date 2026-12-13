# DevHarness backend

Node.js/TypeScript API for the Phase 2 Android and GitHub integration. It requires PostgreSQL. It does not provision infrastructure, provide a web frontend, or implement terminal/AI-agent functionality.

## Requirements and local development

- Node.js `22.14.0` or newer in the Node 22 line (`.nvmrc`)
- PostgreSQL supplied and managed separately

```sh
npm ci
cp .env.example .env
# Set DATABASE_URL to a PostgreSQL database you control.
npm run dev
```

`.env` is ignored by Git. The sample values are development placeholders, not production configuration. `npm run dev` builds the service and loads `.env`; `npm start` starts the compiled service. `DATABASE_URL` is mandatory at startup. The database schema is created and upgraded by the idempotent `initializeDatabase()` statements during startup; there is no separate migration runner yet. Back up the database before deploying a new version.

## Production deployment preparation

No hosting provider or external resource is selected or provisioned by this repository. A production deployment needs:

1. A publicly reachable HTTPS origin and a TLS-terminating reverse proxy/load balancer. Keep the Node listener private behind it. The default bind is `127.0.0.1`; in a container, set `HOST=0.0.0.0` only when the container is reachable exclusively through a private network/proxy.
2. PostgreSQL with provider-approved TLS enabled, a dedicated least-privilege database role, and a secret `DATABASE_URL`. Do not put credentials in the repository or print the connection string in deployment logs.
3. A mounted durable volume for `DEVHARNESS_WORKSPACE_ROOT`, writable by the service account. Repository clones are stored there; PostgreSQL stores their metadata and local paths, not the clone contents. Use a stable absolute path.
4. Exactly one backend instance. OAuth states, one-time authorization codes, bearer sessions, and the project cache currently live in process memory; they are not shared across instances or persisted. A restart invalidates sessions and pending OAuth flows, requiring users to authenticate again. Horizontal scaling and failover without losing these states are not supported.
5. Environment variables supplied by the deployment platform's secret/configuration facility. Do not copy real values into `.env.example`, Android, build arguments, source code, or logs.

Set `NODE_ENV=production`, `DATABASE_URL`, and `DEVHARNESS_WORKSPACE_ROOT`. Production configuration rejects a missing/non-PostgreSQL database URL, a relative workspace path, partial GitHub OAuth credentials, a placeholder/non-HTTPS/misrouted callback URL, and overridden OAuth endpoints. The service itself speaks HTTP; terminate HTTPS at the trusted proxy and restrict any proxy-to-service hop to a private network. The service does not consume forwarded headers.

The Android client is native and the OAuth flow uses browser redirects, not browser JavaScript API calls, so the backend intentionally does not enable CORS. Do not add a wildcard CORS policy; if a browser-based client is introduced later, configure an explicit origin allowlist as a separate change.

`GET /health` is a liveness check and does not imply database availability. `GET /ready` checks PostgreSQL. Neither endpoint confirms GitHub credentials, callback reachability, volume durability, or OAuth end-to-end operation. Startup applies the schema statements and loads project metadata. The process handles `SIGINT` and `SIGTERM` by stopping HTTP acceptance and closing WebSocket/database resources. Monitor startup and shutdown failures through the platform's protected logs; never log environment variables, authorization headers, OAuth codes, or tokens.

## GitHub App OAuth configuration

Create a **GitHub App**, enable **Request user authorization (OAuth) during installation**, and set its callback URL to the public HTTPS backend URL ending exactly in `/api/v1/auth/github/callback`. Configure only these App repository permissions:

- Metadata: read-only
- Contents: read and write

Install the App for **Only select repositories** and select the repositories to expose. Do not grant organization administration, Actions, secrets, issues, or other permissions. This user-authorization flow uses the App's OAuth **Client ID** and **Client Secret**; it does not use the App private key.

Set these variables in the backend's protected runtime configuration:

- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `GITHUB_OAUTH_REDIRECT_URI` — exact public HTTPS callback URL registered in the App
- `DATABASE_URL`
- `DEVHARNESS_WORKSPACE_ROOT`
- `NODE_ENV=production`
- `HOST` and `PORT` as required by the private runtime/network

The `.env.example` callback ends in `.invalid` intentionally and will be rejected in production. Leave GitHub credentials unset until the App is configured. Never put the Client Secret or private key in Android, versioned configuration, or logs.

The browser flow validates a PKCE S256 challenge, creates one-time CSRF `state`, exchanges the callback code, and redirects a short-lived single-use code to Android's `devharness://oauth/callback` deep link. Android exchanges that code with its in-memory PKCE verifier; the deep link does not carry the GitHub access token or backend session. Backend sessions and GitHub credentials stay in backend memory and expire. Logout removes the local session and revokes the GitHub token. The GitHub callback must reach the same running backend instance that initiated authorization.

For Android, configure the HTTPS backend origin at build time with Gradle property `devharnessBackendUrl` or environment variable `DEVHARNESS_BACKEND_URL`. It accepts only an HTTPS origin and has no cleartext fallback. If unset, the app builds but displays a configuration error and does not launch OAuth. Supplying a real URL does not verify OAuth; an authorized GitHub App and reachable deployment are still required.

## Implemented API

- `GET /api/v1/auth/github/start`
- `GET /api/v1/auth/github/callback`
- `POST /api/v1/auth/github/exchange`
- `POST /api/v1/auth/github/logout`
- `GET /api/v1/github/account`
- `GET /api/v1/github/repos`
- `GET|POST /api/v1/projects`
- `GET /api/v1/projects/:id/files/tree`
- `GET /api/v1/projects/:id/files/content`
- `GET|POST /api/v1/projects/:id/git/branches`
- `GET /api/v1/projects/:id/git/commits`
- `GET /api/v1/projects/:id/git/diff`
- `GET /api/v1/projects/:id/git/status`

Project records are scoped to the connected GitHub account; requests verify ownership rather than treating a project ID as proof of access. Only repositories confirmed through the authenticated GitHub API are cloned. File paths are resolved and checked against the project root; symlinks outside it are rejected. Binary files and files larger than 1 MiB are handled explicitly. Git operations do not push or commit. Branch creation is available only through an explicit API action. `/ws` explicitly closes connections because WebSocket functionality is not implemented.

## Validation

```sh
npm test
```

OAuth end-to-end behavior requires the real GitHub App credentials and deployed HTTPS callback. Project clone/read operations also require GitHub authorization, PostgreSQL, and a persistent writable workspace volume. Without these, only unit/integration tests with controlled test doubles can be reported; they do not prove a live GitHub connection.

## AI extension points

`src/ai/provider.ts` defines the provider contract and `src/ai/modelRouter.ts` dispatches to an explicitly selected registered provider. `src/ai/openCodeAdapter.ts` is an unavailable placeholder: it does not spawn processes, execute commands, or fabricate model responses.
