# Random User API — Deployment

## Runtime

- Node.js 24
- Express API and compiled React frontend
- Single web application
- Internal HTTP port: 3000
- External HTTPS through platform ingress
- Non-root execution

## Required environment variables

| Variable | Purpose |
|---|---|
| NODE_ENV | production |
| HOST | 0.0.0.0 |
| PORT | Platform-assigned internal HTTP port |
| MONGODB_URI | Authenticated MongoDB connection |
| MONGODB_DATABASE | Dedicated application database |
| OPERATOR_TOKEN | High-entropy operator credential |
| ALLOWED_ORIGINS | Exact permitted public HTTPS origins |
| WEB_ROOT | Compiled frontend directory |
| PUBLIC_QUOTA_SECRET | Stable high-entropy public quota secret |
| TRUSTED_PROXY_CIDRS | Explicit trusted ingress IP addresses or CIDR ranges |

Credentials must be injected through platform secrets.

## Endpoints

- / — Public single-user generator
- /admin — Administrator console
- /api/v1/public/generate — Anonymous single-user generation
- /api/v1/users — Consumer API
- /api/v1/openapi.json — API contract
- /health/live — Liveness
- /health/ready — Database readiness

## Persistent resources

MongoDB stores API token hashes, usage counters,
operator sessions, service settings and audit records.

Generated synthetic identities are not persisted.

The application container is replaceable and requires
no persistent local filesystem.

## Network requirements

- Public access through standard HTTPS ingress.
- MongoDB accessible only through authorised private networking.
- No public MongoDB endpoint.
- No additional public application ports.
- No outbound integration dependencies.

## Release acceptance

- Successful immutable application build.
- Liveness and readiness checks.
- Operator authentication and session persistence.
- JSON and CSV generation.
- API token issuance, quota enforcement and revocation.
- Settings persistence across application replacement.
- Unknown API endpoints return JSON 404 responses.
- Previous release can be restored without data loss.

## Administrator provisioning

Administrator accounts are provisioned through the compiled
administrative command:

    npm run administrator:create

The command requires:

- MONGODB_URI
- MONGODB_DATABASE
- BOOTSTRAP_USERNAME
- BOOTSTRAP_PASSWORD

Supply provisioning credentials through the authorised runtime
secret mechanism for a short-lived administrative execution.
Do not include credentials in image layers, command-line arguments,
source control or persistent application configuration.

The production command runs without TypeScript development tools.

For local development, build the API and run:

    bash scripts/create-administrator.sh

There are no default administrator credentials or public
administrator registration endpoints.

Subsequent administrator management is available through the
authenticated administration interface.


## Trusted ingress

Production requires explicit TRUSTED_PROXY_CIDRS configuration.

Configure only the addresses or dedicated network ranges belonging
to authorised ingress proxies. Do not trust arbitrary application
networks, all private addresses or every forwarded request.

Ingress must remove or correctly reconstruct untrusted forwarding
headers. Direct access to the application listener must be restricted
to authorised platform networking.

Express resolves the client address through the trusted proxy chain.
Public generation quotas and administrator login throttling use this
resolved address.

Local development defaults to trusting no proxies.

Verify the actual Cloud2 ingress topology before deployment.
Confirm that forged forwarding headers cannot change client identity.

## Rate-limit identifier privacy

Public generation and administrator login throttling use
keyed HMAC client identifiers with separate input namespaces.

PUBLIC_QUOTA_SECRET must remain stable across replicas,
restarts and normal deployments.

Changing this secret resets effective client-specific quota
and login-throttling counters. Existing global daily public
generation limits remain enforced.

The transition from legacy unkeyed login hashes resets the
current login-throttling window. Legacy records expire through
the existing TTL index.
