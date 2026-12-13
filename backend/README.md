# DevHarness backend scaffold

This is an independent Node.js/TypeScript service scaffold. It binds to loopback by default and does not start, deploy, or provision PostgreSQL or other services.

## Requirements

- Node.js `22.14.0` or newer in the Node 22 line (`.nvmrc`)
- PostgreSQL supplied and managed separately

## Local execution

```sh
npm ci
cp .env.example .env
# Set DATABASE_URL to a PostgreSQL database you control.
npm run dev
```

`DATABASE_URL` is required at startup. Keep `.env` local; it is ignored by Git. The sample configuration contains no credentials.

## Endpoints

- `GET /health`: process liveness.
- `GET /ready`: checks the PostgreSQL connection with `SELECT 1`.
- `GET /ws`: WebSocket transport scaffold. It closes the connection with status 1013 because application messages and operations are not implemented.
- Other routes return JSON 404 responses; no product API operations are implemented yet.

The default bind address is `127.0.0.1`. Do not expose the scaffold publicly unless authentication,
authorization, TLS, proxy trust, and production session storage have been configured.

## GitHub Phase 2 configuration

Create a GitHub App and enable **Request user authorization (OAuth) during installation**.
Set the App permissions to **Metadata: read-only** and **Contents: read and write** only.
Install it for **Only select repositories** and select the repositories to expose. Do not
grant organization administration, Actions, secrets, issues, or other permissions. Set the
App callback URL to the public HTTPS address of the backend, ending in
`/api/v1/auth/github/callback`, then set:

- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `GITHUB_OAUTH_REDIRECT_URI`
- `DEVHARNESS_WORKSPACE_ROOT`

The client ID and secret are the GitHub App's OAuth credentials. The app does not need its
private key for this user-authorization flow. Never put the client secret or private key in
Android, versioned configuration, or logs. Leave credentials blank until the App exists.
The sample callback host is deliberately non-routable and must be replaced with the backend's
real HTTPS callback before authorization can work.

The browser flow starts at `GET /api/v1/auth/github/start`. It validates a PKCE S256 challenge,
generates a one-time CSRF state, exchanges the callback code, and redirects a short-lived,
single-use authorization code to the Android `devharness://oauth/callback` deep link. Android
exchanges that code using its in-memory PKCE verifier; a deep-link-intercepting app cannot
redeem it or obtain the bearer session. Backend sessions and GitHub credentials stay in
backend memory, expire, and are lost on service restart. GitHub App refresh tokens are renewed
when supplied by GitHub. Logout removes the local session and revokes the GitHub token.

The GitHub App's callback URL is the public HTTPS backend endpoint above. Once the backend
validates that callback, it redirects to the app's `devharness://oauth/callback` URI. The
Android client requires an HTTPS backend URL. Set the Gradle property
`devharnessBackendUrl` to the deployed HTTPS origin when building; the property is required
and there is no cleartext fallback. The OAuth callback must be reachable by GitHub and
configured exactly as `GITHUB_OAUTH_REDIRECT_URI`.

Phase 2 API groups:

- `GET /api/v1/github/account`
- `GET /api/v1/github/repos`
- `GET|POST /api/v1/projects`
- `GET /api/v1/projects/:id/files/tree`
- `GET /api/v1/projects/:id/files/content`
- `GET|POST /api/v1/projects/:id/git/branches`
- `GET /api/v1/projects/:id/git/commits`
- `GET /api/v1/projects/:id/git/diff`
- `GET /api/v1/projects/:id/git/status`

Project directories remain under `DEVHARNESS_WORKSPACE_ROOT`, outside Android storage.
They are isolated by project ID and owning GitHub account; all project reads verify ownership.
Only repositories confirmed through the authenticated GitHub API are cloned. File paths are
resolved and checked against the project root; symlinks outside it are rejected, and binary
files and files larger than 1 MiB are handled explicitly. Git operations do not push or commit.
Branch creation is available only through an explicit API action.

## AI extension points

`src/ai/provider.ts` defines the provider contract and `src/ai/modelRouter.ts` dispatches to an explicitly selected registered provider. `src/ai/openCodeAdapter.ts` is an unavailable placeholder: it does not spawn processes, execute commands, or fabricate model responses.

## Checks

```sh
npm ci
npm test
```
