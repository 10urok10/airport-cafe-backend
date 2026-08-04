# CLAUDE.md

This file provides guidance to Claude Code (claude.ai/code) when working with code in this repository.

## Project

Airport Cafe backend: a headless REST API (Node.js/Express/Prisma/PostgreSQL) for cafe order and inventory management. No frontend in this repo by design — `src/app.js` never renders HTML, only JSON, so any client (web, Electron, mobile) can consume it identically.

## Commands

```bash
npm install                          # install dependencies
npm run dev                          # start dev server (nodemon, auto-restart)
npm start                            # start production server
npm test                             # pretest (apply migrations to test DB) + full test suite
npx jest tests/orders.test.js --runInBand   # run a single test file
npx jest -t "test name" --runInBand          # run tests matching a name
npm run seed                         # seed dev DB (users, ingredients, products/recipes)
npx prisma generate                  # regenerate Prisma Client after schema.prisma changes
npx prisma migrate deploy            # apply pending migrations (non-interactive)
```

Requires a running PostgreSQL instance and `.env` / `.env.test` populated per `.env.example` / `.env.test.example` (`DATABASE_URL`, `JWT_SECRET`, `JWT_EXPIRES_IN`, `PORT`). Dev and test use **separate databases** so `npm test` never touches dev data.

### Migrations in this environment

`npx prisma migrate dev` requires an interactive confirmation prompt and fails in this non-interactive shell setup, including with `--create-only`. The established workaround used throughout this repo's history: write the migration SQL by hand under `prisma/migrations/<timestamp>_<name>/migration.sql`, then run `npx prisma migrate deploy`. For enum value removal, Postgres has no `ALTER TYPE ... DROP VALUE`; the pattern used here is: `UPDATE` affected rows to a valid remaining value first (while the old enum type is still active), then swap in a new enum type (`CREATE TYPE ..._new`, `ALTER TABLE ... TYPE ..._new USING (...::text::..._new)`, rename, `DROP TYPE` old) — see `prisma/migrations/*_merge_cashier_into_barista/migration.sql` for a worked example.

On Windows, `prisma generate` can fail with `EPERM` if a dev server process still has the query engine `.dll` loaded — stop any running `npm run dev` process (and kill lingering `node` processes) before regenerating the client.

## Architecture

### Request flow and route protection

`src/server.js` validates required env vars (fail-fast) then starts `src/app.js`, which is otherwise never coupled to `.listen()` — tests import `app.js` directly via supertest without opening a port. Each domain has `routes/*Routes.js` → `controllers/*Controller.js`; all DB access goes through the single `src/lib/prisma.js` client instance (Node's `require` cache makes this a singleton).

Route protection is applied two different ways depending on whether *every* sub-route needs identical protection:
- Blanket at the `app.js` mount point (`/orders`, `/ingredients`): `app.use('/orders', authMiddleware, orderRoutes)`.
- Per-route inside the router file (`/products`, `/users`, `/reports`): lets some routes (e.g. `GET /products`) stay open to any authenticated role while others (`POST /products`) require `requireRole(Role.ADMIN)`.

`requireRole(...roles)` (`middlewares/requireRole.js`) is a middleware *factory* — it must run after `authMiddleware` since it reads `req.user.role`. Roles are `ADMIN` and `BARISTA` only (a `CASHIER` role existed early on and was merged into `BARISTA`; nearly all day-to-day operations, including order cancellation/refunds, are open to `BARISTA` — only product/recipe/user management and financial reports are `ADMIN`-only).

### Auth

PINs are bcrypt-hashed, never stored or returned in plaintext. Because hashes aren't directly queryable, `POST /auth/login` fetches all `isActive` users and loops `bcrypt.compare` until a match — acceptable given a cafe's small staff count. On success it issues a JWT (`{ id, name, role }`) that `authMiddleware` verifies and attaches to `req.user`; downstream code derives identity (`createdById`, `processedById`) from `req.user.id`, never from the request body, so a caller cannot act as another user.

### Money and quantity precision

All prices, stock quantities, and costs are Prisma `Decimal` (never plain JS numbers) to avoid floating-point rounding errors, arithmetic done via `.plus()/.minus()/.times()/.dividedBy()`. `Ingredient.costPerUnit` uses 4 decimal places (not 2) because small per-unit costs multiplied by large usage amounts would otherwise accumulate meaningful rounding error.

### Stock concurrency and the BOM

`utils/stockAdjust.js#adjustIngredientStock(tx, ingredientId, delta)` is the single choke point for changing `Ingredient.stockQuantity`. It issues one atomic raw SQL `UPDATE ... WHERE stock_quantity + delta >= 0 RETURNING ...`; the WHERE clause makes the "check stock is sufficient" and "apply the change" indivisible, so concurrent requests against the same ingredient can never drive stock negative. Returns `null` on failure (insufficient stock) instead of throwing, so callers decide how to react. Used for both decrements (sales) and increments (cancellations/restocks) — increments are unconditionally safe.

`utils/bom.js#aggregateIngredientUsage(items, productMap, variantMap)` multiplies each order item's quantity by its recipe (`Product_Ingredients`, or `ProductVariantIngredient` when the item has a `variantId` — see "Product variants" below) and sums by ingredient, so an ingredient shared across multiple items in one order is only touched once. This is shared verbatim between order creation (decrementing) and order cancellation (restoring) — don't duplicate this logic inline.

### Product variants (sizes)

A `Product` can optionally have `ProductVariant` rows (e.g. "Orta"/"Buyuk") — not separate `Product`s. Each variant has its own `price` and its own `ProductVariantIngredient` recipe, completely independent of the parent product's own `price`/`ingredients`. `POST /orders` items optionally carry a `variantId`; `orderController.js#createOrder` validates it belongs to the given `productId` (mismatched pairs are rejected with `400`), then uses the variant's price and recipe instead of the product's wherever one is given. Omitting `variantId` on a product that has variants still works and falls back to the product's own price/recipe — this keeps every existing non-variant product, and any test/client that predates variants, unaffected. Cancellation re-derives the same variant-or-product recipe choice from the stored `OrderItem.variantId` when restoring stock. Deleting a variant that's already been ordered is blocked by the same `ON DELETE RESTRICT` FK pattern used for `Product`/`Ingredient` (see "Known, deliberate gaps").

`reportController.js#getProductMargins` follows the same rule: a product's own price/recipe is unreachable once it has variants, so a single product-level margin row would always show `cost: 0, costDataComplete: false` (misleading). Instead the report `flatMap`s each variant-having product into one row per variant (named `"Product (Variant)"`, `variantId` set), reusing `computeProductCost` unchanged since `ProductVariantIngredient` has the same shape as `ProductIngredient`. Products without variants still produce exactly one row with `variantId: null`.

### Extras ("Ekstralar") are just Products, not a separate mechanism

An earlier iteration modeled extras (Ekstra Shot, Yulaf Sutu, etc.) as a dedicated `Modifier` system — its own table, its own multi-select join table on `OrderItem`, its own endpoints. That was fully removed (see `prisma/migrations/20260731100000_modifiers_to_products/migration.sql`, which converts the then-existing modifier rows losslessly into ordinary `Product` + `ProductIngredient` rows). Extras are now just `Product` rows with `category: "Ekstralar"` — no schema, controller, or route code treats them specially. This means the order-taking UI's category tabs, the BOM/stock deduction, staff-order pricing, and every other product code path apply to them automatically. An extra that should stack with a drink (e.g. an Americano plus an Ekstra Shot) is simply two separate `OrderItem` rows in the same order, not one item with an attached modifier.

### Product-extra catalog links (`ProductExtra`)

`ProductExtra` (`prisma/migrations/20260804070000_add_product_extras/migration.sql`) is a pure catalog pairing — "Americano can be ordered with Ekstra Shot" — managed via `POST/DELETE /products/:id/extras` (`addExtraOption`/`removeExtraOption` in `productController.js`, ADMIN-only). `addExtraOption` requires the linked product's `category` to be exactly `"Ekstralar"` and rejects self-linking. Deliberately **no `Order`/`OrderItem` ever references a `ProductExtra` row** — an order that includes both Americano and Ekstra Shot stores two independent `OrderItem` rows pointing straight at their own `productId`s, exactly as it would without any link existing. This is why `ProductExtra` uses `onDelete: Cascade` FKs and why `removeExtraOption` never needs a `P2003` catch the way `deleteVariant` does: the pairing carries no order history of its own, so it can always be unlinked, even for a product pair that has actually been ordered together in the past — this was a deliberate, explicit requirement (as opposed to `Product`/`ProductVariant`, which stay soft-delete-only once ordered).

`PRODUCT_INCLUDE` exposes this as `product.extraOptions: { productId, extraId, extra: Product }[]` — the frontend's `OrderPage.jsx` uses it to offer an product's linked extras right after it's added to the cart (see frontend `CLAUDE.md`); this include has no bearing on order creation/BOM at all, it's read-only catalog metadata.

`OrderItem.linkedToProductId`/`linkedToVariantId` (`prisma/migrations/20260804080000_add_order_item_linked_to/migration.sql`) is a separate, complementary concept: it's how a *specific order* remembers "this Ekstra Shot line was added for that Americano line," so `KitchenPage.jsx` can show the same "X icin" grouping the order-taking screen showed at cart time (see frontend `CLAUDE.md`) — `ProductExtra` alone can't do this, since it only says an extra *can* be offered for a product, not that a given `OrderItem` *was* added that way for a given order. Both fields are purely informational: `createOrder` accepts them optionally per item and self-heals rather than rejecting bad input — if `linkedToProductId` doesn't match another `productId` actually present among that same order's `items`, or `linkedToVariantId` doesn't match that sibling item's own `variantId`, it's silently stored as `null` instead of erroring (a stale link from, say, the client removing the base line from the cart after linking an extra to it, is a display-only inconsistency, not a real error). Both FKs use `onDelete: SetNull` rather than `RESTRICT` — unlike `OrderItem.productId`/`variantId` (which must never dangle, since they're the item actually sold), a `linkedTo*` value is just a hint; if its target were ever removed, the order record must stay intact with the hint silently gone, not be blocked or corrupted.

### Order lifecycle

`orderController.js` defines `ALLOWED_TRANSITIONS` (`PENDING → PREPARING|CANCELLED`, `PREPARING → COMPLETED|CANCELLED`, `COMPLETED`/`CANCELLED` terminal) and enforces it in `PATCH /orders/:id/status`. Status changes use optimistic concurrency: `tx.order.updateMany({ where: { id, status: <status read earlier> }, data: { status: newStatus } })` — if `count === 0`, another request changed the order first, and the handler returns `409` instead of proceeding. This exists specifically to prevent double stock-restoration if two requests race to cancel the same order.

Cancelling an order is one transaction that does three things atomically: CAS status update, BOM-based stock restoration (reason `CANCELLATION_REVERSAL`) via the same `adjustIngredientStock`, and `Invoice.status: PAID → REFUNDED` (orders are paid up-front at creation, so cancellation implies a refund).

`POST /orders` idempotency: `Order.idempotencyKey` is a unique, nullable column. A duplicate key is normally caught by a pre-check, but under a true race the DB unique constraint fires (`P2002`) inside the transaction; this is caught, converted to a sentinel `IdempotencyConflictError`, and the handler replays the existing order (`200`) instead of erroring.

`isStaffOrder: true` on `POST /orders` is the one exception to the flow above: item `unitPrice` is forced to `0` instead of read from `product.price` (so `Invoice.totalAmount` comes out `0` with no separate schema field or report branch needed), and the order is created directly with `status: COMPLETED` instead of `PENDING` — it never appears in the kitchen queue (`GET /orders?status=PENDING|PREPARING`). Stock still decrements through the identical BOM path as any other order. Trade-off: because it starts in a terminal status, it can't be cancelled/refunded via `PATCH /orders/:id/status` afterward — fixing a mistaken staff order means a manual stock correction (`POST /ingredients/:id/stock-adjustments`), not an order cancellation.

### Stock audit trail

Every stock mutation writes a `StockTransaction` row. `SALE` and `CANCELLATION_REVERSAL` are system-generated only (order flow); `RESTOCK`/`WASTE`/`MANUAL_ADJUSTMENT` are the only reasons acceptable from `POST /ingredients/:id/stock-adjustments`, with sign validated per reason (`RESTOCK` must be positive, `WASTE` must be negative). This table is append-only and is the ledger financial reports would reconcile against.

### Reports treat `Order.status` as the source of truth

`reportController.js` deliberately branches on `Order.status === CANCELLED`, not `Invoice.status`, to decide whether an order counts toward revenue. These normally move together (see cancellation transaction above), but historical data drift is possible, and a financial report must never count a cancelled order as revenue even if its invoice record is stale — this was a real bug caught during development (see `getDailySummary`'s comments).

### Validation gotchas (apply these everywhere, not just where already used)

- `typeof x === 'number' && x > 0` is **not sufficient** — `Infinity` passes it and then blows up in the Prisma/Decimal layer as an uncaught error. Always add `Number.isFinite(x)`.
- `Number.isInteger(x)` is **not sufficient** for anything that becomes a Postgres `Int` column (any `id`, `quantity`) — `Number.isInteger(1e20)` is `true` in JS but overflows Postgres's 32-bit `Int`. Use `isValidPositiveInt()` from `utils/validation.js` instead of raw `Number.isInteger`.
- There is no request-validation library (zod/joi) in use — validation is manual, per-field, at the top of each controller function.

### Error handling

Every async Express handler must be wrapped in `utils/asyncHandler.js` — Express 4 does not catch rejected promises from async handlers on its own, so an unwrapped handler that throws will hang the request instead of erroring. Synchronous middleware (`authMiddleware`, `requireRole`) doesn't need it since Express catches synchronous throws natively. Throw `AppError(message, statusCode)` for expected/operational failures; `middlewares/errorHandler.js` also has a catch-all for unhandled `PrismaClientValidationError` / `PrismaClientKnownRequestError` / `PrismaClientUnknownRequestError` that downgrades them to `400` rather than leaking a `500` — added after several validation gaps were found this way.

### Reverse proxies and tunnels

`src/server.js` sets `server.keepAliveTimeout = 65000` (and `headersTimeout = 66000`, which Node requires to be larger) instead of leaving Node's 5s default. Connection-pooling reverse proxies (tunnel tools like `localtunnel`/`cloudflared`, or a production load balancer) reuse a keep-alive socket across requests; if the origin server closes it after 5s of idle time, the proxy's pooled connection gets torn down mid-use, which was observed to crash `localtunnel`'s client process outright. Raising the timeout above whatever the proxy's own idle window is prevents that.

### Testing

Tests hit a real (separate) database rather than mocking Prisma, because the things worth testing are the transaction/concurrency guarantees themselves. `tests/setupEnv.js` (Jest `setupFiles`) loads `.env.test` before a test file's own `require('../src/app')` chain runs, so `src/lib/prisma.js` connects to the test DB. `tests/helpers/lifecycle.js#useCleanDatabase()` wipes all tables (`deleteMany`, in FK-safe order) before every test — this does **not** reset autoincrement sequences, so tests must never assume a specific ID and should always use the ID returned by whatever fixture created the row. `tests/helpers/fixtures.js#createOrderWithInvoice()` bypasses the real `POST /orders` flow to construct an order/invoice with a specific `createdAt`, needed for date-scoped report tests. The suite runs with `--runInBand` because all test files share one database — parallel workers would race on `useCleanDatabase()`.

### Known, deliberate gaps

No login rate limiting, and CORS currently allows all origins — both are accepted trade-offs for now (LAN-first deployment, security hardening explicitly deferred to a later pass), not oversights. There is no hard-delete for `Product`/`Ingredient`; deactivate via `isActive` instead — the FK constraints are `ON DELETE RESTRICT`, so a hard delete of anything referenced by an order would fail anyway. `ProductVariant` has no `isActive` at all (unlike `Product`) — an unused variant can be hard-deleted freely, and one that's been ordered is simply blocked by the same FK restrict, surfaced as a generic `400`.
