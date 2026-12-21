# BrandMart transaction boundaries

| Operation           | Atomic writes and invariant                                                                                                                                                           |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Register            | User, customer, role grant, session/token hash and audit event commit together. No client role field is accepted.                                                                     |
| Refresh             | Previous token use and replacement token commit together. A reused token revokes the whole session in a committed transaction before the API rejects the request.                     |
| Adjust stock        | Guarded balance update, immutable movement, idempotency result and audit commit together. `onHand >= reserved >= 0` also has a database constraint.                                   |
| Receive purchase    | Receipt lines, received counts, stock movements, purchase state, idempotency and audit commit together. Over-receipt rolls everything back.                                           |
| Checkout            | Address/line snapshots, order totals, reservations, ledger movements, cart removal, idempotency and audit commit together.                                                            |
| Expire/cancel       | Each reservation release, line reservation state, terminal order state and audit commit together. Repeated sweeps do not release twice.                                               |
| Capture             | Evidence validation, stock consumption, payment/order state, invoice sequence, invoice and audit commit together.                                                                     |
| Refund allocation   | Payment serialization, outstanding-allocation check, refund, optional job/credit note, idempotency and audit commit together. Provider requests happen outside database transactions. |
| Signed webhook      | Deduplication evidence and domain changes commit together. Failed validation never records an event as processed.                                                                     |
| Research request    | Quota check, research record, durable job, idempotency and audit commit together. Provider access occurs in the worker.                                                               |
| Research completion | Retained source/evidence records, report state and audit commit together. Completion is replay-safe.                                                                                  |
| Alert evaluation    | New active alerts and resolved conditions commit together. Partial unique indexes protect active alert identities.                                                                    |
| Job claim           | PostgreSQL `FOR UPDATE SKIP LOCKED` plus lease/attempt assignment commit together. Completion checks current lease ownership.                                                         |

Commerce mutations use PostgreSQL serializable transactions and bounded retries for serialization conflicts. Reporting uses a repeatable-read snapshot. External API calls never run inside commerce transactions. All instants use timezone-aware columns. Historical financial, address, movement, evidence and audit records have explicit immutability protection where appropriate.

The API cannot make a remote gateway and PostgreSQL commit as one distributed transaction. Durable records, provider idempotency keys, signed events, retained uncertain refund allocations and reconciliation alerts handle that boundary. At-least-once worker execution is expected; consumers must remain idempotent.
