# KrishiHaat Server

The KrishiHaat server is a modular Express and TypeScript API backed by MongoDB. BetterAuth manages cookie-based sessions and issues JWTs for protected API requests. Mongoose models handle the five application-data collections: `users`, `crops`, `batches`, `orders`, and `payments`. BetterAuth may maintain its own supporting authentication records.

## Features

- BetterAuth email/password authentication and JWT plugin.
- JWT verification and role middleware for buyers, operators, verified operators, and admins.
- Public crop and batch APIs with MongoDB search, filter, sort, and pagination.
- Buyer order creation, order/payment history, and ownership checks.
- SSLCommerz payment initiation and server-side validation callbacks. A validated payment is matched against its transaction, amount, and currency before an atomic conditional inventory decrement.
- Idempotent payment records and a `refund_pending` order result when validated payment arrives after stock is unavailable.
- Operator-owned batch CRUD and status transitions.
- Admin crop management, operator verification, statistics, batch oversight, and payment oversight.
- Protected Gemini Harvest Assistant using real crop and open-batch data.
- Idempotent seed script with open, sold-out, dispatched, delivered, and paid-order examples.

## Requirements and local setup

- Node.js and npm.
- MongoDB. Payment settlement requires a replica set/Atlas for multi-document transactions. `MONGODB_TRANSACTIONS=false` disables BetterAuth adapter transactions only; it does not enable payments on standalone MongoDB.

From PowerShell:

```powershell
Set-Location .\krishihaat-server
npm ci
Copy-Item .env.example .env
```

Set required values in `.env` before starting the API:

| Variable | Purpose |
| --- | --- |
| `PORT` | Express listening port |
| `MONGODB_URI`, `MONGODB_DB` | MongoDB connection and database |
| `MONGODB_TRANSACTIONS` | BetterAuth adapter transaction support |
| `BETTER_AUTH_SECRET` | High-entropy BetterAuth secret (at least 32 characters) |
| `BETTER_AUTH_URL` | Public origin used by BetterAuth and JWT issuer/audience |
| `CLIENT_ORIGIN` | Client origin used by CORS and BetterAuth trusted origins |
| `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET` | Required by the current BetterAuth Google provider configuration |
| `SERVER_PUBLIC_URL` | Public server origin used for payment callbacks |
| `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD` | SSLCommerz credentials; use sandbox credentials during testing |
| `SSLCOMMERZ_IS_SANDBOX` | Selects sandbox or live SSLCommerz host |
| `GEMINI_API_KEY` | Optional server-only Gemini credential |
| `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET` | Optional existing Stripe provider configuration |

Start the development API:

```powershell
npm run dev
```

The default local API origin is `http://localhost:5000`. The health endpoint is `GET /`.

## Admin-only provisioning

The standalone provisioner creates one Better Auth account from `ADMIN_SEED_EMAIL` and `ADMIN_SEED_PASSWORD`, then assigns the admin role only to that newly created account. It checks the configured MongoDB host and database against the approved KrishiKhaat target, verifies the linked credential record, and refuses to overwrite an existing non-admin account or create a second admin. It does not run the demo seed or touch business collections.

From the server project directory, run:

```powershell
npm run provision:admin
```

The provisioner uses a separate Better Auth instance with automatic sign-in disabled, so it creates no login session. It stores a database-enforced singleton lock and a hidden attempt marker on the newly created user; the raw one-time marker token is not stored or logged.

If execution stops during provisioning, the lock lease expires after two minutes without a heartbeat. Rerunning can resume only a user with the exact email and attempt marker recorded by this provisioner. The existing Better Auth credential must be complete and match the configured password; otherwise, the script stops for manual review without changing the user or password. An unmarked existing account is never promoted or removed.

## Seed data

Use only a dedicated development database. The script requires `NODE_ENV` to be explicitly set to `development`; it refuses to run when the value is missing, nonstandard, or production. In PowerShell, set it for the current session before running:

```powershell
$env:NODE_ENV = "development"
$env:SEED_TARGET = "development"
npm run seed
```

Set `SEED_TARGET` to exactly `development` only after independently verifying that the configured MongoDB target is the intended development database. The seed checks this confirmation before initializing database or BetterAuth modules; it does not verify the target itself.

Provide `ADMIN_SEED_EMAIL`, `ADMIN_SEED_PASSWORD`, `OPERATOR_SEED_PASSWORD`, and `BUYER_SEED_PASSWORD` before running. All three password values are required, must be nonblank, must be distinct, and must each contain at least 6 characters with one uppercase and one lowercase letter; the operator password is shared by the two verified and one pending operator accounts, and the buyer password is shared by both buyers. Admin credentials are supplied at runtime and are never given a default. The same password rule is enforced by the BetterAuth hashing hook for all newly created accounts. The seed script creates demo records without deleting data and reuses only records carrying its ownership marker; unmarked collisions stop the run. It logs seeded account email addresses but never prints passwords.

Before creating seed records, the script awaits unique sparse ownership indexes for all five application collections. Index conflicts stop the run; the script never drops or replaces an existing index. If a run is interrupted, rerun it in the same development database to complete missing fixtures and reconcile available stock from paid orders. Keep the application from accepting orders on demo batches until that rerun completes.

### Recovering an interrupted demo account

BetterAuth creates the user before the seed can save its ownership marker. If the process stops in that gap, the next run refuses the unmarked account. Do not adopt it based on matching email alone:

1. Keep the seed stopped and take a database backup.
2. Use trusted pre-run records or audit logs to establish that the specific user ID was created by this seed run; verify the associated BetterAuth account record is present and linked to that user. Email and creation time alone are not sufficient proof.
3. Confirm the corresponding stable user marker is not already assigned. Only after ownership is established, have an authorized database maintainer set `seedKey` on that exact user record to its marker:
   - Admin: `krishihaat-demo-seed-v1:user:admin`
   - First operator: `krishihaat-demo-seed-v1:user:operator-1`
   - Second operator: `krishihaat-demo-seed-v1:user:operator-2`
   - Pending operator: `krishihaat-demo-seed-v1:user:pending-operator`
   - Buyer: `krishihaat-demo-seed-v1:user:buyer`
   - Second buyer: `krishihaat-demo-seed-v1:user:buyer-2`
4. If ownership cannot be proven, leave the account unchanged and configure a different, unused seed email instead.
5. Rerun with the same verified seed configuration and explicitly set `NODE_ENV=development`.

Default demo emails (override with the corresponding `*_SEED_EMAIL` settings):

- `operator@krishihaat.test` — verified operator
- `operator2@krishihaat.test` — verified operator
- `pending-operator@krishihaat.test` — unverified operator for testing admin verification
- `buyer@krishihaat.test` — buyer
- `buyer2@krishihaat.test` — second buyer

The generated open batch harvest dates are relative to the seed date so at least one seeded batch remains orderable. Do not use demo credentials in production.

## API outline

| API | Access |
| --- | --- |
| `GET /api/crops/active` | Public |
| `GET /api/batches` and `GET /api/batches/:id` | Public |
| `POST /api/orders`, `GET /api/orders/my`, `GET /api/payments/my` | Buyer |
| `POST /api/payments/initiate` | Buyer; server computes and validates amount |
| `POST /api/ai/harvest-assistant` | Buyer; Gemini is called only by this server |
| `GET /api/batches/mine`, `POST/PATCH/DELETE /api/batches` | Operator; mutations require verification |
| `GET /api/batches/:id/orders` | Owner of the batch |
| `GET /api/users/dashboard/*`, `GET/PATCH /api/users/me` | Authenticated role as appropriate |
| `GET /api/users/admin/overview`, `GET/PATCH /api/users/:id/verification` | Admin |
| `POST/PATCH/DELETE /api/crops`, admin batch/payment routes | Admin |
| `/api/payments/ssl/*` | SSLCommerz callbacks; validated server-to-server with the provider |

Application API responses use `{ success, data, message? }`; errors use `{ success: false, message, errors? }`. Public batch pagination returns `items`, `total`, `page`, `totalPages`, and `limit`.

## Payment and security notes

- SSLCommerz is the required payment flow; configure sandbox credentials for local testing.
- `SERVER_PUBLIC_URL` must be externally reachable over HTTPS for provider callbacks outside local testing.
- The browser redirect does not confirm a payment. The server validates SSLCommerz transaction details and changes the order only after validation.
- Stock is decremented with one conditional MongoDB update, never by client-provided totals or a read/subtract/save sequence.
- Valid payment record creation, stock reservation, and order confirmation/refund-pending updates commit in one MongoDB transaction. If a callback is retried after a crash, the transaction either safely replays or observes the completed order without decrementing stock twice.
- A correct production payment test requires valid sandbox credentials and a reachable callback URL. No live payment or deployment is claimed by this repository.
- Never commit `.env`, secrets, or real account passwords. `.env.example` contains placeholders only.

## Build and run

```powershell
npm run build
npm start
```

`npm run build` runs the TypeScript compiler. There is no configured server test script or existing automated test suite in this repository; verify auth roles, order ownership, payment sandbox callbacks, duplicate callbacks, overselling, and all dashboard flows before release.

## Production deployment

1. Provision MongoDB Atlas or another replica-set deployment, restrict network access, and create a dedicated database user.
2. Set production secrets through the hosting provider's secret manager; do not copy `.env` into an image or repository.
3. Set `BETTER_AUTH_URL` and `SERVER_PUBLIC_URL` to the HTTPS API origin. Set `CLIENT_ORIGIN` to the exact HTTPS client origin.
4. Configure the Google OAuth authorized callback as `https://<api-origin>/api/auth/callback/google` and the matching client origin as a trusted origin.
5. Configure SSLCommerz sandbox credentials first, expose the callback routes, and complete success, failure, cancellation, and stock-race checks before any live-payment configuration.
6. Configure `NEXT_PUBLIC_API_URL` and `NEXT_PUBLIC_APP_URL` in the client deployment, then verify registration, login, direct nested-route reloads, buyer ordering, operator verification, admin operations, and payment reconciliation.
7. Run `npm run build` and `npm start`; check the deployed health endpoint and browser flows. A successful build alone does not verify production authentication or payment.

## Submission

- Live URL: add deployed client URL after Vercel deployment.
- Client repository: add client GitHub repository URL.
- Server repository: add server GitHub repository URL.

### Demo credentials (safe handling)

The assignment requests admin/operator/buyer credentials, but real passwords must not be committed to this repository or README.

- Admin: provisioned server-side with `ADMIN_SEED_EMAIL` / `ADMIN_SEED_PASSWORD` env vars (`npm run provision:admin`). Share the deployed admin email/password through the agreed submission channel only.
- Demo operator/buyer accounts: created by `npm run seed` using `*_SEED_EMAIL` / `*_SEED_PASSWORD` env vars (no default passwords). Share deployed demo credentials through the agreed submission channel only.

### AI feature

- Feature: **Harvest Assistant** chatbot for buyers.
- Endpoint: `POST /api/ai/harvest-assistant` (protected by `verifyToken + verifyUser` by default; `CHATBOT_REQUIRE_AUTH=false` is an explicit opt-out only).
- How it works: the client sends the chat message/history to the KrishiHaat API. The server loads real active crops and open batches from MongoDB, builds a KrishiHaat-specific system instruction, then calls Google Gemini (`GEMINI_MODEL`, default `gemini-3.5-flash-lite`) using `GEMINI_API_KEY` from server env only.
- Safety/UX: no Gemini key in client code; provider errors are returned as friendly messages; the assistant is instructed not to invent stock/prices and not to expose secrets.

### Key packages

- Express 5, TypeScript, tsx
- Better Auth + Mongo adapter (`better-auth`, `@better-auth/mongo-adapter`)
- MongoDB driver + Mongoose
- `jose` / JWT verification support
- `cors`, `dotenv`, `bcryptjs`

### Environment variable names (no values)

See `.env.example`. Includes: `PORT`, `MONGODB_URI`, `MONGODB_DB`, `MONGODB_TRANSACTIONS`, `BETTER_AUTH_SECRET`, `BETTER_AUTH_URL`, `CLIENT_ORIGIN`, `SERVER_PUBLIC_URL`, `GOOGLE_CLIENT_ID`, `GOOGLE_CLIENT_SECRET`, `GEMINI_API_KEY`, `GEMINI_MODEL`, `CHATBOT_REQUIRE_AUTH`, `IMGBB_API_KEY`, `SSLCOMMERZ_STORE_ID`, `SSLCOMMERZ_STORE_PASSWORD`, `SSLCOMMERZ_IS_SANDBOX`, `STRIPE_SECRET_KEY`, `STRIPE_WEBHOOK_SECRET`, and seed/provisioning `*_SEED_*` variables. Never commit real values.
