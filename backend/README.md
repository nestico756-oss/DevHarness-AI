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

Configure a GitHub OAuth App or GitHub App OAuth user authorization with the callback
`http://127.0.0.1:3000/api/v1/auth/github/callback`, then set:

- `GITHUB_CLIENT_ID`
- `GITHUB_CLIENT_SECRET`
- `GITHUB_OAUTH_REDIRECT_URI`
- `DEVHARNESS_WORKSPACE_ROOT`

`GITHUB_APP_ID` and `GITHUB_APP_PRIVATE_KEY_PATH` are optional GitHub App identity settings.
They are not required for user authorization and are never shipped in the Android APK.
Do not commit a real client secret or private key.

The browser flow starts at `GET /api/v1/auth/github/start`. It generates a one-time state,
exchanges the callback code, creates an opaque bearer session, and redirects back to the
Android `devharness://oauth/callback` deep link. Logout revokes the session from the backend
and attempts credential revocation with GitHub when client credentials are configured.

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
They are isolated by project ID. File paths are resolved and checked against the project
root; binary files and files larger than 1 MiB are handled explicitly. Git operations do
not push or commit. Branch creation is available only through an explicit API action.

## AI extension points

`src/ai/provider.ts` defines the provider contract and `src/ai/modelRouter.ts` dispatches to an explicitly selected registered provider. `src/ai/openCodeAdapter.ts` is an unavailable placeholder: it does not spawn processes, execute commands, or fabricate model responses.

## Checks

```sh
npm ci
npm test
```
