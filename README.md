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
- MongoDB. Use a replica set/Atlas when `MONGODB_TRANSACTIONS=true`; standalone local MongoDB can use `false` for BetterAuth.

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

## Seed data

Use only a dedicated development or staging database. Set `ADMIN_SEED_EMAIL` and `ADMIN_SEED_PASSWORD` before running:

```powershell
npm run seed
```

The seed script creates or reuses demo records without deleting data. It logs seeded account email addresses but never prints passwords. Configure `OPERATOR_SEED_PASSWORD` and `BUYER_SEED_PASSWORD` separately when demo accounts should not share the admin seed password.

Default demo emails (override with the corresponding `*_SEED_EMAIL` settings):

- `operator@krishihaat.test` — verified operator
- `operator2@krishihaat.test` — verified operator
- `pending-operator@krishihaat.test` — unverified operator for testing admin verification
- `buyer@krishihaat.test` — buyer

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
