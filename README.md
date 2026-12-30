# Random User API

A full-stack synthetic identity generator for software testing. Generates fictional user records without persisting generated identities.

## Features

- Public single-user generator and authenticated REST API
- JSON and CSV output, API tokens, quotas and audit records
- React administration interface, Express API and MongoDB persistence

## Development

Requires Node.js 24 and a dedicated MongoDB database. Copy .env.example to .env and configure a local database URI and strong random operator and quota secrets. Run npm ci, npm run build and npm run test:unit. Start the API with npm run dev:api and the frontend with npm run dev:web in separate terminals.

API contract: /api/v1/openapi.json. Health endpoints: /health/live and /health/ready.

See docs/deployment.md for container runtime and administrator provisioning.

## Engineering approach

AI-assisted implementation is guided by explicit requirements, human code review, automated tests and security checks. This standalone portfolio snapshot is separate from production infrastructure.

## Licence

All rights reserved. See [LICENSE](LICENSE) for details.
