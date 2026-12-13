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

The default bind address is `127.0.0.1`. Do not expose this scaffold publicly; authentication, authorization, TLS, and production deployment are out of scope.

## AI extension points

`src/ai/provider.ts` defines the provider contract and `src/ai/modelRouter.ts` dispatches to an explicitly selected registered provider. `src/ai/openCodeAdapter.ts` is an unavailable placeholder: it does not spawn processes, execute commands, or fabricate model responses.

## Checks

```sh
npm ci
npm test
```
