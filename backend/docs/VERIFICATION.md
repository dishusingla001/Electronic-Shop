# Backend verification

The expanded suite passed: **75 tests across 21 files**, using real isolated PostgreSQL with generated process-environment credentials. All six migrations applied successfully. The newest cases cover the atomic catalog editor, replay/rollback, product-variant ownership, occupied category protection, support isolation and public checkout policy.

The root full-stack suite separately passed **8 browser workflows** against a production frontend build and temporary API/database services. See [full-stack verification](../../docs/VERIFICATION.md).

TypeScript build, source formatting and OpenAPI export passed. The current specification documents **111 operations**. The backend dependency audit reported **0 vulnerabilities**. Local expanded checks ran on installed Node.js 23.11.0; the documented deployment/CI target is Node 24 LTS.

Provider protocol tests use controlled doubles and SDK-generated test signatures. No live paid provider call, Docker deployment or remote GitHub Actions run is claimed. The frontend now reads/writes API data and does not fall back to local mock commerce records.

From `backend/`, run `npm ci`, `npm run db:generate`, `npm run build`, and `npm test`. The test runner creates its own database and does not reset an existing application database or require deployment secrets.
