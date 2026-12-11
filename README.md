# AFTERGLOW rave tickets

A responsive rave website with a password-protected organizer dashboard, editable event details and USD ticket prices, Stripe hosted checkout, printable confirmation codes, and one-time order check-in. AFTERGLOW, the $25 starting price, and event details are placeholders. Sales start closed.

## Run locally

Install Node.js 24, then run in this directory:

```powershell
npm.cmd ci
Copy-Item .env.example .env
# Edit .env: choose your own ADMIN_PASSWORD (16+ characters).
npm.cmd start
```

Open http://localhost:3000 and http://localhost:3000/admin. On macOS/Linux use `npm` instead of `npm.cmd`. Without Stripe credentials you can preview the site and edit settings, but cannot sell tickets.

## GitHub

This folder is the repository root. No remote is configured yet. After creating an empty GitHub repository, run:

```sh
git init
git add .
git commit -m "Build rave ticket website"
git branch -M main
git remote add origin https://github.com/YOUR-ACCOUNT/YOUR-REPO.git
git push -u origin main
```

Authenticate using your GitHub credential manager when prompted. Never commit `.env`, database files, or API keys.

## Railway

1. Create a Railway service from the GitHub repository. The included Dockerfile installs from the lockfile and runs Node 24. If this folder is inside a larger repository, set its Railway root directory accordingly.
2. Attach a persistent volume at `/data` and set `DATA_DIR=/data`. Settings, admin sessions, orders, and check-in state live in SQLite on that volume. Use one replica and enable volume backups. Without the volume, deployments can lose all data.
3. Generate a Railway public domain. Set `APP_URL` to its exact HTTPS origin (for example `https://your-service.up.railway.app`). The server binds to `0.0.0.0` and uses Railway's `PORT`.
4. Set a strong, unique `ADMIN_PASSWORD` of at least 16 characters. Set `STRIPE_SECRET_KEY` privately in Railway variables. Do not put keys into the browser or source code.
5. In Stripe, create a webhook pointing at `https://YOUR-DOMAIN/api/webhook`. Subscribe to `checkout.session.completed` and `checkout.session.async_payment_succeeded`. Set its signing secret as `STRIPE_WEBHOOK_SECRET` in Railway.
6. Start with Stripe test keys and a test-mode webhook. Sign in at `/admin`, enter the actual name, date/time/time zone, full venue address, age policy, and price, then open sales. Complete a test checkout and verify the code, dashboard order, and single-use check-in.
7. Close sales, replace both Stripe keys with the matching live-mode credentials, verify the live webhook is reachable, and reopen sales when the event is ready.

Railway volume documentation: https://docs.railway.com/volumes
Stripe checkout documentation: https://docs.stripe.com/payments/checkout

## Ticket behavior and operating notes

- The custom domains `https://nashvilleraves.com` and `https://www.nashvilleraves.com` are explicitly trusted for form requests alongside `APP_URL`. Set `APP_URL=https://nashvilleraves.com` in Railway. Checkout returns to the trusted domain the buyer used. HTTPS logins always receive Secure cookies, even if `APP_URL` still points to an old preview address.
- The admin login includes a Show password checkbox; the password is hidden and cleared after successful sign-in.

- The server controls prices. Client price changes cannot change the charged amount. If the public price changed since the page loaded, the buyer must refresh.
- Existing Stripe checkout sessions keep their original price for up to 30 minutes. Pausing sales stops new checkouts; it does not cancel existing Stripe sessions.
- Only verified paid Stripe sessions issue ticket codes. Webhook deliveries are idempotent; returning from checkout can also recover the ticket directly from Stripe.
- Buyers must save/print the confirmation page. Custom ticket emails and QR scanning are not included. Enable Stripe receipt emails separately if desired. The admin dashboard can retrieve a buyer's confirmation code by email from the latest 500 orders.
- Each order admits its entire group together once. There is no partial group check-in.
- Refunds/disputes are managed in Stripe and do not automatically revoke codes in this version. Staff must check Stripe refund status before admitting a refunded order.
- This version does not enforce venue capacity. Keep sales closed until the event's capacity and sales process have been decided. There are no automatic taxes, discount codes, or added buyer fees.
- Login sessions last eight hours. A shared admin password and global request limits suit a small single-instance site; no multi-user roles or password-reset email is included.
- Add the organizer's contact details and applicable ticket/refund terms before public launch.

## Verification

Run `npm.cmd test`. Tests use an isolated local SQLite database and cover access control, origin checks, price validation, closed sales, invalid webhooks, duplicate payment fulfillment, and one-time check-in. Live Stripe checkout still requires your own test credentials and a test purchase.
