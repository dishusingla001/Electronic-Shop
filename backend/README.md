# BrandMart API

Express + TypeScript + PostgreSQL + Prisma backend for BrandMart. The React storefront and staff workspace now consume these APIs. See the root README for the full-stack launcher, authentication flow and browser integration tests.

## Start

Use Node.js 24 LTS and PostgreSQL 17 or later. From `backend/`:

```sh
npm ci
npm run db:generate
npm run db:migrate
npm run db:seed
npm run dev
```

Supply `DATABASE_URL` and a randomly generated `ACCESS_TOKEN_SECRET` of at least 32 characters through environment variables before starting or seeding. `backend/.env` is also supported by dotenv and excluded from version control. `.env.example` documents configuration and intentionally contains no usable secrets.

The default API address is `http://localhost:4000`. Interactive API documentation: `/api/docs`. Machine-readable specification: `/api/openapi.json`. A generated snapshot is stored in `docs/openapi.json`.

Start the independent worker in a second terminal using the same environment:

```sh
npm run worker
```

For a compiled deployment:

```sh
npm run build
npm start
npm run worker:start
```

`compose.yaml` provisions a loopback-only local PostgreSQL instance if Docker is available. It requires `POSTGRES_PASSWORD` from the environment. Set `DATABASE_URL` for the application separately. The provided Dockerfile has `migration` and `runtime` targets; run migrations once before rolling out API/worker instances. Container builds are configuration artifacts, not evidence of a deployment.

## Bootstrap and sample records

The seed initializes roles, permission grants, and a default empty warehouse. It creates **no default login**. To bootstrap the first owner, explicitly provide `SEED_ADMIN_EMAIL` and a strong `SEED_ADMIN_PASSWORD`. An existing customer account is never silently promoted to owner. Re-running the seed does not reset an existing owner's password.

Set `SEED_DEMO_DATA=true` in development to opt into clearly named sample products, a fictional supplier, and opening-stock ledger entries. Sample data is refused in production. Re-running the seed does not duplicate or overwrite existing stock.

## Modules

| Area                | Behaviour                                                                                                                                                 |
| ------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Authentication      | Argon2id passwords, short-lived signed access tokens, hashed opaque refresh tokens, rotation, replay revocation, logout and password-change revocation    |
| RBAC                | Normalized roles/permissions; current grants checked on every authenticated request; protected last-owner and owner-account operations                    |
| Users/customers     | Staff administration, private customer preferences, owned addresses, internal notes and safe public responses                                             |
| Catalog             | Categories with cycle checks, brands, products, SKU variants, normalized attributes, ordered media, public/staff field separation                         |
| Inventory           | Locations, guarded stock changes, reservation-aware adjustments and append-only movements                                                                 |
| Purchasing          | Suppliers, draft/submitted purchase orders, partial receipts, over-receipt protection and idempotent receiving                                            |
| Shopping            | Customer-isolated carts and wishlists, server prices, bounded quantities and availability checks                                                          |
| Orders              | Transactional checkout, immutable line/address snapshots, expiring reservations, cancellation and fulfilment transitions                                  |
| Staff billing       | One transactional manual sale for an existing or walk-in customer, with customer-name snapshot, stock settlement, payment, invoice and idempotency        |
| Payments            | Manual staff settlement; optional Stripe intents and signed raw-body webhooks; duplicate-event handling and late-capture review                           |
| Refunds/invoices    | Allocated refund balances, queued Stripe refunds, immutable operational invoices and credit notes; refunds do not automatically restock goods             |
| Reviews             | One review per customer/product after a delivered paid purchase; separate moderation authority                                                            |
| Analytics           | Database-derived collections, refunds, historical costs, pre-refund merchandise margin, inventory and purchasing-customer counts                          |
| Recommendations     | Explainable in-stock rules; optional bounded LLM explanations with candidate validation and a durable request quota                                       |
| Market Intelligence | Sources, append-only observations, launches/upcoming products, normalized demand points, competitor comparisons, queued research and downloadable reports |
| Alerts              | Stock/price thresholds, acknowledgement, recovery, rearming and system reconciliation alerts                                                              |
| Operations          | PostgreSQL job claims, leases, bounded retries, failed-job inspection/requeue, health endpoints and immutable audit records                               |

## Contracts

- All business routes are under `/api/v1`. Health and documentation endpoints are outside that prefix.
- Successful JSON responses use `{ "data": ... }`; lists also include `meta` with `page`, `limit`, `total`, and `pages`.
- Monetary fields ending in `Minor` are integer minor units. Write inputs are safe integers; stored BigInt amounts serialize as decimal strings. For INR, `10000` minor units is ₹100.00.
- Timestamps are PostgreSQL `TIMESTAMPTZ(3)` instants and serialize as ISO timestamps. Date-report bounds are inclusive `from`, exclusive `to`, with at most 366 days per report.
- Catalog unit prices are **before tax**. Each line's tax is rounded once using its snapshotted basis-point rate. Shipping is server-configured. This is a configurable pricing engine, not a jurisdictional tax determination service.
- Financial documents are operational records. Seller registration details, jurisdiction-specific invoice layouts, tax/refund allocation, e-invoicing and accounting integrations must be configured and validated for the launch market before legal tax invoicing.
- Checkout, adjustments, receipts, payment-intent creation, refunds and research requests require an `Idempotency-Key` containing 8–128 letters, digits, underscores or hyphens. Same key plus a different request returns `409`.
- All input objects use explicit schemas; clients cannot submit roles at registration, override checkout totals, set reserved stock, or assert payment success.
- PATCH writes only explicitly supplied fields. Creation defaults never reset omitted costs, tax rates, flags, attributes, lead times or consent settings, and empty updates are rejected.
- Public purchasable availability uses the active default fulfilment location; secondary-location stock is not advertised as immediately available for checkout.
- Errors use `{ "error": { "code", "message", "requestId", "details"? } }`. Internal stacks, database URLs and provider secrets are not returned.

## Authentication and browser use

Registration/login return an access token in JSON and set a refresh token in an HttpOnly, SameSite=Strict cookie. Keep the access token in application memory and send `Authorization: Bearer ...`. Refresh/logout require an exact allowlisted `Origin` header. Refresh sessions have a fixed absolute lifetime; rotation does not extend it.

Production refresh cookies use `Secure` and the `__Secure-` prefix. Deploy API and storefront on compatible same-site HTTPS origins. Configure exact `CORS_ORIGINS` and the actual `TRUST_PROXY_HOPS`; do not enable blanket proxy trust. Serialize refresh calls per browser session: replaying the same refresh token, including from competing tabs, deliberately revokes that session.

Authentication rate counters are stored in PostgreSQL under opaque keyed identifiers and survive API restarts. General traffic also has a per-process limiter; put shared traffic and provider-webhook controls at the production ingress when scaling horizontally. The worker removes expired authentication buckets after their retention window.

## Payment processing

`MANUAL` intents remain pending until a user with `payments:manage` records the actual received payment reference. A customer has no capture capability. Stripe requires both `STRIPE_SECRET_KEY` and `STRIPE_WEBHOOK_SECRET`; its signed callback is `/api/v1/webhooks/stripe` and must receive the original raw JSON body.

Settlement checks provider identity, amount actually received, currency and payment reference. It atomically consumes reserved stock, marks the order paid, and creates one invoice. Late provider captures are recorded for reconciliation without consuming replacement stock. Refund allocations include pending refunds so concurrent requests cannot over-refund. Refunds never imply returned/inspected stock.

Stripe refunds are queued. Transient/uncertain failures retain the allocation; an unknown outcome is not treated as a failed refund. Old requests without a provider reference stop outside the configured implementation's 20-hour retry safety window and require provider reconciliation. Operators inspect `/jobs`, `/alerts`, Stripe records, and refund status before retrying. Provider dashboard actions outside this service also require reconciliation; they are not assumed to be fully represented by locally allocated refunds.

## Market and AI integrations

- `BRAVE_SEARCH_API_KEY` enables source discovery through the fixed Brave Search endpoint. No arbitrary evidence URL is fetched by the server. Search responses are bounded in size and time, and every retained snippet has a source URL and retrieval timestamp.
- Search snippets are **not** independently verified specifications, competitor prices, demand estimates, sales volume or market share. Reports make that boundary explicit.
- Launch, price and demand imports retain `MANUAL_IMPORT` provenance. SKU matches are staff-assigned. Competitor comparisons use fresh observations of new-condition goods in the requested region/currency; shipping and warranty still require review. The comparison response states its scan coverage.
- Compare demand points only within the same source/normalization key. The service does not fabricate trend indexes from web-search results.
- `LLM_API_KEY` and `LLM_MODEL` enable the optional OpenAI explanation adapter. No default model or paid call is selected automatically. The model receives only a bounded public product shortlist and the submitted goal, has no tools, and cannot modify commerce data. Returned product IDs and output bounds are validated.
- Configure `MARKET_DAILY_RUN_LIMIT`, `LLM_DAILY_CALL_LIMIT`, and provider account budgets. These are rolling 24-hour request quotas; research jobs can retry provider calls up to three times. Missing integrations return a clear `503`, without fake live results.
- Alerts are stored API records. No email, SMS, supplier message or external notification is sent automatically.

Official integration references: [Stripe signed webhooks](https://github.com/stripe/stripe-node/blob/master/examples/webhook-signing/express/main.ts), [Brave Web Search](https://api-dashboard.search.brave.com/api-reference/web/search/get), [OpenAI structured outputs](https://developers.openai.com/api/docs/guides/structured-outputs), [Prisma transactions](https://www.prisma.io/docs/orm/v6/prisma-client/queries/transactions).

## Tests and verification

```sh
npm test
npm test -- tests/integration/06-orders.test.ts
npm run test:unit
npm run typecheck
```

The main test command creates a real isolated PostgreSQL cluster on a free loopback port, generates its credentials only in process environment, applies migrations, runs tests and stops/removes that cluster. It does not use your `DATABASE_URL` or reset an existing application database. Integration files run sequentially and reset only that explicitly managed test database between modules. Native PostgreSQL binaries are a development dependency; the runner never creates an operating-system user.

Coverage includes auth/session rotation, RBAC and ownership, catalog secrecy, stock/receipt races, last-unit checkout, payment/webhook idempotency, refunds/invoices, reviews, analytics reconciliation, source provenance, alert lifecycle, worker ownership and seed safety. Provider contracts use test doubles and SDK-generated test signatures. Live paid provider calls and Docker deployment require your configured environment and are not claimed as locally verified.

## Deployment notes

Use a dedicated application database role, TLS at the ingress/database as appropriate, restricted database networking, a connection pool sized for your worker/API counts, managed secret injection, backup/restore verification and monitored worker liveness. Run migrations with a separate migration role if your production database privileges are restricted. Append-only triggers intentionally reject edits/deletes of financial snapshots, audit events and movement/evidence records. Corrections use new business records rather than rewriting history.

The service currently supports one store currency and one default checkout fulfilment location. It does not implement multi-tenant seller isolation, carrier booking, card collection UI, email verification/password-recovery delivery, a full returns inspection workflow, or legal tax certification. These are explicit integration/product boundaries rather than mocked backend success paths.
