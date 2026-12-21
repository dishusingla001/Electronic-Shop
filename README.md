# BrandMart

React + Vite + TypeScript storefront and retail workspace connected to the Express/PostgreSQL/Prisma API in `backend/`. Commerce records are read and written through real APIs. There is no mock-data fallback and no import of the previous browser demo records.

## Run the complete project locally

Use Node 24 LTS. Install both sets of dependencies once:

```sh
npm ci
npm --prefix backend ci
npm run dev:full
```

Open [BrandMart](http://127.0.0.1:5173), [admin products](http://127.0.0.1:5173/admin/products), or [API documentation](http://127.0.0.1:4000/api/docs).

The local launcher provisions a persistent, loopback-only PostgreSQL database under `backend/.local/development-postgres`, applies migrations, bootstraps the owner, and starts the API, worker and frontend. It generates random database, token and bootstrap credentials in ignored `backend/.env.local`. Read `SEED_ADMIN_EMAIL` and `SEED_ADMIN_PASSWORD` from that file to sign in. It installs no sample catalog and never resets an existing owner's password. Stop with Ctrl+C. Database files persist between runs.

`backend/.env.local` belongs to the local launcher. For an existing PostgreSQL server, set its `DATABASE_URL` in that file and remove `BRANDMART_LOCAL_DATABASE=true`; explicitly configure your owner credentials. For normal backend deployment, use environment variables or `backend/.env` as described in [backend setup](backend/README.md).

To run the frontend against an already running API:

```sh
npm run dev
```

Vite proxies `/api` to `http://127.0.0.1:4000`. Override the development proxy with `API_PROXY_TARGET`. `VITE_API_URL` is an optional **public** API base URL; it must never contain secrets. Production should serve the static build and reverse-proxy `/api` to the Express service over the same HTTPS site.

## Connected workflows

- Registration, login, logout, session restoration, profile/preferences and password changes.
- Public catalog, category/subcategory and brand filters, search, price sorting, variant details, verified-purchase reviews and device-local comparison selections with API product data.
- Account-owned server cart and wishlist, saved delivery addresses, server-priced checkout with inventory reservations, order history, manual payment requests, cancellation and operational invoice downloads.
- Protected admin routes and navigation filtered by current permissions. API authorization is enforced independently for every request.
- Custom category → subcategory → products browsing, atomic product/SKU editing, auditable inventory adjustments, supplier/customer creation and editing, private staff notes, manual counter billing, payment confirmation and fulfillment.
- Actual collections analytics, stock recommendations, sourced Market Intelligence views, queued research, source management, report downloads, database alerts and support requests.
- Account/role administration for authorized staff, with owner protections enforced by the server.

Catalog prices are before tax. Checkout uses server-calculated tax and shipping. An order is **awaiting payment**, not paid, after checkout. Staff may confirm a manual payment only after receiving it, using its actual reference. Stock reservations expire; the worker releases them. Counter billing also requires explicit confirmation of a received payment. Refund/payment reconciliation and legal tax-document requirements are described in the backend documentation.

## Data and integration boundaries

The application does not read the old `brandmart-products`, cart, orders or category demo keys. Existing browser-only records are not automatically migrated. Comparison IDs are local preferences; catalog, customer, stock and financial data remain on the server. Access tokens are held in memory and refresh credentials in HttpOnly cookies. Idempotency command keys are retained in sessionStorage after an uncertain response so retrying does not duplicate a financial action.

The home hero image is illustrative. The catalog starts empty until staff add products and stock. Optional backend sample seeding is an explicit development-only operation and remains disabled by the launcher.

Recommendations identify their rule-based method. Optional LLM explanations and web research require server-side provider configuration and return an explicit error if unavailable. No provider-backed result is simulated. Market observations and reports retain their provenance; web snippets are not verified market facts or demand forecasts. Support messages and marketing consent are stored; this project does not send email or SMS. Checkout currently exposes the manual-payment workflow; it does not expose card-entry controls.

## Verify

```sh
npm run build
npm test
npm run api:test
```

`npm test` provisions its own temporary PostgreSQL database, migrates and seeds roles plus a random owner, starts temporary API/frontend services on free ports, and runs real browser workflows. It does not use or reset the application's database. It needs a Playwright Chromium installation (`npx playwright install chromium`) or an installed Chrome (`PLAYWRIGHT_CHANNEL=chrome`). Test credentials are generated in process environment. No live paid provider call is required.

The suite covers a customer purchase through staff payment confirmation, fulfillment, inventory settlement, invoice retrieval and reviews; custom categories/products; supplier/customer/billing/support persistence; role denial and account isolation; recovery from API errors; mobile filtering; analytics and provider-unavailable states. Backend tests separately verify transaction races, idempotency, session replay, financial immutability and provider contracts.

See [integration architecture](docs/INTEGRATION.md) for the route/API and security design. The local launcher is a development convenience, not a production deployment. Deploy PostgreSQL, API and worker with managed secrets, backups, monitoring and HTTPS before live use.
