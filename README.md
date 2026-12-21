# DataChat 2.0 — working subset

This repository runs a database-backed analytical workspace. **Not a production release.** See [implementation status](IMPLEMENTATION_STATUS.md) before deploying. No model credential is needed for the constrained local planner. It is not equivalent to a general AI analyst.

See [current verification and remaining work](docs/RESUME.md) and the [provider configuration](INTELLIGENCE_ENGINE.md).

## Run

Use Node 24, Python 3.11, npm and an empty PostgreSQL database. Copy `.env.example` to `.env` and change DATABASE_URL to the application database. Never commit it. Create the analytical environment with `python3.11 -m venv .venv` and `.venv/bin/pip install -r backend/requirements.txt`. Run `npm ci`, `npx drizzle-kit migrate`, then `npm run dev`. Run `npx tsx worker.ts` separately for durable recovery. Open http://localhost:3000. For Compose and administrator provisioning see [deployment](DEPLOYMENT.md).

Opt-in `SANDBOX=true` mode creates a new private temporary administrator session, synthetic Sales Database and five computed examples (examples only with local planning). Losing the cookie or signing out loses access; the data is not automatically erased. Use synthetic or public data only. Disable sandbox registration outside isolated development.

Try **Total revenue last year**, **Break down by region**, **Why did revenue decline last month by product?**, or **Forecast monthly sales for the next 6 months** in a new chat. Click Data guide to inspect fields and aliases. The paperclip creates a separate CSV snapshot, not an attachment to the model. Each analysis displays the interpreted plan and reproducible method. Use JSON export for evidence; CSV is the result series only.

## Map
- `docs/CONTRACT.md`, `docs/LEDGER.md`, `IMPLEMENTATION_STATUS.md` — specification, baseline and current verification.
- `backend` — isolated-process SQLAlchemy/SQLGlot catalog, graph and aggregate execution.
- `src/app` — Next UI, typed browser transport, v1 route and health endpoint.
- `src/db`, `drizzle` — metadata, local observations and migrations.
- `src/lib` — identity, sources, planning, query compiler, verification, investigation, forecasting and leased executions.
- `worker.ts`, `provision.ts`, `scripts/` — worker, administrator provisioning and restore check.
- `tests/` — local deterministic tests, live browser/API, TLS integration, generated evaluation and throughput benchmarks.
- `Dockerfile`, `docker-compose.yml`, `.github/workflows/check.yml` — deployment and checks.

Read [architecture](ARCHITECTURE.md), [intelligence](INTELLIGENCE_ENGINE.md), [adapters](DATABASE_ADAPTERS.md), [security](SECURITY.md), [threat model](THREAT_MODEL.md), [API](API.md), [operations](OPERATIONS.md), [evaluation](EVALUATION.md), [benchmarks](BENCHMARKS.md), [handover](FRONTEND_HANDOVER.md).
