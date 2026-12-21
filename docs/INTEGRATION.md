# Frontend/API integration

## Data flow

`AuthProvider` restores the HttpOnly-cookie session before private data is requested. `api.ts` uses credentialed fetch, structured API errors, timeouts, and one refresh retry for expired access tokens. Refresh calls are serialized in a tab and via Web Locks across supported browser tabs. Access tokens never enter localStorage. `RequireAuth` gates account and staff routes; each staff page additionally requires its permission. The server remains the source of authorization truth.

`StoreProvider` loads every paginated catalog/category page, maps normalized product/SKU records into variant cards, and obtains cart/wishlist records only for the authenticated account. Catalog filters and comparison rendering operate on those API results; no seed fixtures are bundled. The present store loads the complete catalog for cross-category browsing and comparison. For large inventories, replace that eager repository with server-side search/pagination and a per-variant detail cache; the existing paginated API already supports the underlying reads.

`useResource` isolates route queries and errors, ignores obsolete responses, and preserves the same-query data during revalidation. `LiveForm` reports server validation errors without closing failed forms. Mutation controls disable while pending. Catalog stock is available quantity at the active default fulfillment location; inventory pages show on-hand and reserved quantities separately.

## Route and API map

| Frontend                                            | API                                                                | Access                                     |
| --------------------------------------------------- | ------------------------------------------------------------------ | ------------------------------------------ |
| `/login`, `/register`                               | `/auth/login`, `/auth/register`, `/auth/me`, `/auth/refresh`       | Public entry; protected account afterwards |
| `/`, `/shop`, `/categories`, `/products/:variantId` | `/products`, `/categories`, `/products/:productId/reviews`         | Public reads                               |
| `/compare`                                          | Catalog API records + device-local variant IDs                     | Public                                     |
| `/cart`, `/wishlist`                                | `/cart`, `/cart/items/:variantId`, `/wishlist`                     | Authenticated owner                        |
| `/checkout`                                         | `/addresses`, `/store/config`, `/orders`                           | Authenticated owner                        |
| `/orders`                                           | `/orders`, payment requests, `/invoices/:id`                       | Owner or explicitly authorized staff       |
| `/account`                                          | `/users/me`, `/customers/me`, `/auth/change-password`              | Authenticated account                      |
| `/admin/products`                                   | `/admin/products`, `/admin/catalog-items`, `/categories`           | `catalog:manage`                           |
| `/admin/inventory`                                  | `/inventory`, `/locations`, `/inventory/adjustments`               | Read/manage separately                     |
| `/admin/orders`                                     | `/orders`, payment confirmation, fulfillment                       | Read/manage/payment permissions separately |
| `/admin/billing`                                    | `/admin/sales`, `/invoices`                                        | `payments:manage`                          |
| `/admin/customers`, `/admin/suppliers`              | `/customers`, `/suppliers`                                         | Corresponding read/manage permissions      |
| `/admin/users`                                      | `/users`, `/users/:id/roles`                                       | Roles require owner authority              |
| `/admin/analytics`                                  | `/analytics/sales`                                                 | `analytics:read`                           |
| `/assistant`, `/admin/recommendations`              | `/recommendations`, `/admin/recommendations`, optional explanation | Public rules; authorized staff model use   |
| `/admin/market/*`                                   | `/market/*`                                                        | Read/manage separately                     |
| `/contact`, `/admin/support`                        | `/support/requests`                                                | Account-owned; authorized staff reads      |

## Transaction and retry behavior

The catalog editor saves product, brand association, SKU, attributes and optional media in one idempotent transaction. It never changes stock. Inventory changes use a reasoned adjustment command. Category deletion refuses occupied/referenced groups. Renaming retains identifiers and product assignments.

Checkout uses a stable retry key, an owned saved address and the server's cart. The server snapshots prices/taxes/customer/address and reserves stock atomically. The frontend never submits order totals or payment success. A pending manual payment request is distinct from confirming actual received funds. Staff confirmation settles stock, payment and invoice atomically. The billing command similarly uses server prices and a required received-payment reference.

Financial command keys are scoped to the account, endpoint and payload and retained after uncertain responses. There is no automatic blind retry for mutation network failures. A successful command is shown as successful before any optional background reload. API errors are displayed as errors rather than replaced with mock success records.

## Deployment

Development uses Vite's same-origin `/api` proxy. Production must serve the built frontend and API on compatible same-site HTTPS origins, configure the API's exact CORS origins and proxy trust, and run its independent worker. Never place database credentials, token secrets or provider keys in Vite variables. The generated local `.env.local` and PostgreSQL files are ignored development artifacts. Public API documentation is at `/api/docs`.
