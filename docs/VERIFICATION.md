# Full-stack verification

- **8 workflow browser tests passed** against the production frontend build, temporary Express server and a real isolated PostgreSQL database. No commerce API responses were mocked. The recovery test deliberately aborts a catalog read to exercise the error state.
- **75 backend tests passed in 21 files**, including transaction races, stock reservations, payment/refund idempotency, session replay, permissions, ownership, financial immutability, catalog editor rollback and support-request isolation.
- All **six migrations** applied in both managed test environments.
- Frontend and backend TypeScript checks/builds passed. Source formatting passed.
- Generated OpenAPI: **111 operations**.
- Frontend and backend dependency audits each reported **0 vulnerabilities**.

The browser suite verifies registration/login/restoration/logout; comparison and wishlist; server cart persistence; checkout addresses, tax and stock reservations; staff payment confirmation, fulfillment, invoice retrieval and verified reviews; customizable category/subcategory/product persistence; inventory; customer/supplier/billing/support records; role restrictions; profile preferences, password revocation and owner role administration; cross-tab login/logout; mobile filtering and network-error recovery; database analytics and truthful provider-unavailable states.

Local checks used installed Node.js 23.11.0 and Google Chrome. Node 24 LTS is the documented deployment/CI target; the newly configured GitHub Actions job was not remotely executed. Tests create and remove their own databases and random environment credentials, without using or resetting the application's database.

No live paid OpenAI, Brave or Stripe request was made. Checkout exposes the manual-payment workflow. Web research and model explanations need provider configuration; email/SMS delivery and card collection are not implied by a saved record. The complete catalog is currently loaded into the frontend repository for browsing; large-catalog server-side search/cache optimization is documented in INTEGRATION.md. This is local verification, not production deployment or tax-document certification.

Reproduce with `npm test` from the root and `npm run api:test` for backend regressions. Set `PLAYWRIGHT_CHANNEL=chrome` to use installed Chrome, or install Playwright Chromium.

## Typography verification

The storefront and dashboard now share readable form controls, explicit heading weights, moderate tracking, stronger secondary-text contrast and working spacing utilities. The account page uses full-width fields and separated contact preferences. Navigation moves account actions into the mobile menu instead of shrinking labels.

The additional typography browser check verifies the actual local variable font faces and distinct weights, 14px labels, 16px inputs, unclipped action labels and page widths of 320, 390, 768 and 1440px across account, catalog, admin products, customers and billing. It also verifies access to account/sign-out actions in the mobile menu. Screenshots use fictional records from the isolated database; account edits are not submitted.
