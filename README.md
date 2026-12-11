# AFTERGLOW rave tickets

A responsive rave website with a password-protected organizer dashboard, editable event details and USD ticket prices, Stripe hosted checkout, required buyer names and emails, a printable guest list, personalized PNG email tickets, total ticket limits, and queued Resend purchase confirmations. AFTERGLOW, the $25 starting price, and event details are placeholders. Sales start closed.

## Run locally

Install Node.js 24, then run in this directory:

```powershell
npm.cmd ci
Copy-Item .env.example .env
# Edit .env: choose your own ADMIN_PASSWORD (16+ characters).
npm.cmd start
```

Open http://localhost:3000 and http://localhost:3000/admin. On macOS/Linux use `npm` instead of `npm.cmd`. Without Stripe credentials you can preview the site and edit settings, but cannot sell tickets.

## Event details TBD and free test mode

Both are checkboxes under **Event settings** in `/admin`; save changes to apply them. Both default to off, and older saved settings keep working.

- **Per-field TBD**: under **Show as TBD** in Event settings, check **Date TBD**, **Time TBD (doors and end)**, **Location / venue TBD**, **Age requirement TBD** or **Price TBD** individually, or **Mark everything TBD**. A checked field shows “TBD” everywhere and its input is greyed out but keeps its saved value. Example: the date can be announced while the time and location say TBD. Paid checkout is blocked only while **Price TBD** is on (and test mode is off). Settings saved with the old all-TBD option start with every field TBD. An optional **End time** can be added next to the doors time.
- **Event details TBD (older all-or-nothing option)**: date, time, venue and age become optional and show as "TBD" on the site, checkout, emails, ticket images, confirmation page and guest list. The ticket price is TBD as well: the public price, per-person label and total show "TBD", and the public API returns `price: null`. Your saved price is kept and restored when you uncheck TBD; in admin the price field is greyed out with a note, and an empty or invalid price is accepted while TBD is on. Paid checkout is blocked (button reads "Price TBD"; direct requests are refused) until TBD is off, but free test purchases still work with test mode on. The ticket limit and opening or closing sales all save without the details. Your previously saved details are kept, so unchecking TBD restores them.
- **Test mode (free tickets)**: ticket price is $0 and Stripe is skipped (no Stripe keys needed). Buyers still enter a name and email, the ticket limit is enforced, QR tickets are issued, and the confirmation email is queued (sent once Resend is configured), with a `[TEST]` subject. Orders are marked TEST in the admin order list and sandbox guest list (`/guest-list?mode=test`), and can only be scanned in the scanner's sandbox mode. Admin shows a yellow banner and the public site shows a yellow TEST MODE banner while it is on. Test orders count against the ticket limit only while test mode is on. Free tickets are impossible when test mode is off (checked on the server). Turn it off before real sales.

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
2. Attach a persistent volume at `/data` and set `DATA_DIR=/data`. Settings, admin sessions, orders, inventory holds, and the email queue live in SQLite on that volume. Use one replica and enable volume backups. Without the volume, deployments can lose all data.
3. Generate a Railway public domain. Set `APP_URL` to its exact HTTPS origin (for example `https://your-service.up.railway.app`). The server binds to `0.0.0.0` and uses Railway's `PORT`.
4. Set a strong, unique `ADMIN_PASSWORD` of at least 16 characters. Set `STRIPE_SECRET_KEY` privately in Railway variables. Do not put keys into the browser or source code.
5. In Stripe, create a webhook pointing at `https://YOUR-DOMAIN/api/webhook`. Subscribe to `checkout.session.completed`, `checkout.session.async_payment_succeeded`, and `checkout.session.expired`. Set its signing secret as `STRIPE_WEBHOOK_SECRET` in Railway.
6. Start with Stripe test keys and a test-mode webhook. Sign in at `/admin`, enter the actual name, date/time/time zone, full venue address, age policy, price, and total ticket limit, then open sales. Complete a test checkout and verify the named PNG email ticket, dashboard order, and sandbox printable list.
7. Close sales, replace both Stripe keys with the matching live-mode credentials, verify the live webhook is reachable, and reopen sales when the event is ready.

Railway volume documentation: https://docs.railway.com/volumes
Stripe checkout documentation: https://docs.stripe.com/payments/checkout

## Ticket behavior and operating notes

- The custom domains `https://nashvilleraves.com` and `https://www.nashvilleraves.com` are explicitly trusted for form requests alongside `APP_URL`. Set `APP_URL=https://nashvilleraves.com` in Railway. Checkout returns to the trusted domain the buyer used. HTTPS logins always receive Secure cookies, even if `APP_URL` still points to an old preview address.
- The admin login includes a Show password checkbox; the password is hidden and cleared after successful sign-in.

- The server controls prices. Client price changes cannot change the charged amount. If the public price changed since the page loaded, the buyer must refresh.
- Existing Stripe checkout sessions keep their original price for about 31 minutes. Pausing sales stops new checkouts; it does not cancel existing Stripe sessions.
- Only verified paid Stripe sessions create paid orders and confirmation emails. Webhook deliveries are idempotent; returning from checkout can also recover the ticket directly from Stripe.
- Buyers can save/print the confirmation page and receive a confirmation email through Resend. QR scanning is not included. The admin dashboard shows email queue status and the latest 500 orders. Sent means accepted by Resend, not guaranteed inbox delivery; inspect Resend logs for delivery or bounce status.
- Door entry uses /scan with a separate staff password and one QR code per admission. The printable list remains an emergency backup; paper marks do not sync with digital check-ins.
- Refunds/disputes are managed in Stripe and do not automatically remove rows from the printed list. Review refunds in Stripe and mark them on the list before admitting guests.
- Set the total ticket limit in the admin dashboard. Paid tickets plus checkout holds cannot exceed that limit. Refunds do not automatically restore inventory. There are no automatic taxes, discount codes, or added buyer fees.
- Login sessions last eight hours. A shared admin password and global request limits suit a small single-instance site; no multi-user roles or password-reset email is included.
- Add the organizer's contact details and applicable ticket/refund terms before public launch.

## Verification

Run `npm.cmd test`. Tests use an isolated local SQLite database and cover access control, origin checks, price validation, closed sales, invalid webhooks, duplicate payment fulfillment, name/email validation, full guest-list exports, and personalized PNG email attachments. Live Stripe checkout still requires your own test credentials and a test purchase.

## Ticket inventory

The total limit counts individual tickets, not orders. A four-ticket order consumes four spots. Admin shows sold, held in checkout, and available quantities. Once all tickets are paid, the public page says Sold out. When the last tickets are held but not paid, it says All tickets currently held. Raising the limit makes more tickets available; lowering below sold plus held tickets is rejected.

Inventory is reserved atomically in SQLite before contacting Stripe. Holds persist across restarts and are released only after Stripe confirms expiration. Subscribe the existing webhook to `checkout.session.expired` for prompt release; the background reconciler also checks Stripe. A Stripe outage can keep inventory held longer, to avoid overselling. Ambiguous checkout creations are retried with the same idempotency key. If an unresolved creation exceeds 23 hours, its hold stays reserved for manual investigation rather than risking a duplicate checkout.

On the first upgrade of an existing installation, the limit starts at 0: set the actual capacity in admin before selling more tickets. If sales were open, new checkouts pause for 31 minutes to let older checkouts without reservations expire. Existing orders are preserved and count toward the limit, including test orders. Keep sandbox testing separate from the live production database. Pausing sales does not invalidate already-open, reserved checkouts.

## Resend setup

1. Sign in at https://resend.com/domains and add `nashvilleraves.com` (or select it if already verified).
2. At your DNS provider, add the exact sending verification records Resend displays. Keep existing website records and existing mailbox MX records. Do not enable inbound receiving just to send ticket confirmations. Wait for Resend to mark the domain Verified.
3. Create a Resend API key with Sending access for that domain. Add it privately in Railway as `RESEND_API_KEY`.
4. Add `RESEND_FROM=Nashville Raves <tickets@nashvilleraves.com>` in Railway. You do not need a separate mailbox to use that sender once the domain is verified. Optionally set `RESEND_REPLY_TO` to an existing inbox you monitor; sending configuration alone does not create an inbox for replies.
5. Deploy the Railway variables. The admin page reports whether both Resend variables are configured.
6. Make a Stripe sandbox purchase with an email address you control. Confirm the email contains the event details, ticket quantity, amount paid, buyer name, personalized ticket image, entry instructions, and venue rules. Confirm the admin email status is Sent and check actual delivery in Resend.

Confirmed purchases are saved and queued in the same database transaction. Webhook retries and the success-page fallback do not create duplicate emails. The queue runs every 15 seconds; failed sends retry after at least 60 seconds, using a stable Resend idempotency key and payload. Missing credentials leave messages queued until configured. Uncertain sends stop retrying after 23 hours and show Review in admin: inspect Resend logs before manually sending the existing payment confirmation. There is no automatic email delivery webhook or bounce handling in this version.

Keep the Railway volume mounted at `/data`, `DATA_DIR=/data`, and one service replica: orders, inventory holds, and the email queue must persist through deployments. Do not commit API keys to GitHub.

Purchase emails include a View confirmation & tickets button and a plain-text link to `/success?session_id=...`. Set `APP_URL=https://nashvilleraves.com` in Railway so email links use the public domain. Opening the link retrieves the paid ticket and never charges again. Keep confirmation links private. Existing queued messages retain their original payload to preserve retry safety; the new template applies to newly queued purchases.

## Valentine's edition design

The public site uses a black, red, and pink flyer theme with a fractured-heart illustration, mobile layouts, reduced-motion support, a copy-event-link button, and expandable entry FAQs. Actual event name, date, venue, age policy, and price remain controlled in admin; the theme does not set an event date or age requirement. New confirmation emails contain a complete ticket in the email body: event details, paid amount, guest count, and buyer name, with a link to the matching printable ticket page. Emails use inline styles and presentation tables with a plain-text alternative. No PDF attachment is needed to show the ticket at the door. Existing queued messages keep their original template for safe retries.

## Paper guest-list entry

Checkout requires a full name (2?100 characters) and a valid email before creating a Stripe session. The name is saved in signed Stripe session metadata so the guest-list name does not depend on the cardholder name. The supplied email is passed to Stripe; the confirmed checkout email is stored with the paid order. Name, email, quantity, and paid amount appear on the emailed PNG ticket and in text. Guests are told to show their confirmation email at the door. All guests on an order enter together under the buyer's name.

Open **Admin ? Printable guest list ? Open / print live guest list**. This prints all orders, not just the dashboard's latest 500, sorted by buyer name. Each row has a paper checkbox, buyer name, email, guest count, amount paid, and notes. Sandbox orders have a separate list. Legacy orders whose payment mode was not recorded are included with a warning to verify them in Stripe; missing names are marked for email matching. No existing orders are deleted by this update.

Refresh and print the list close to doors opening. A printed copy will not include later purchases. Staff cross names off by hand; software no longer checks guests in or rejects duplicate codes. Existing internal legacy code fields are retained only to preserve older data. New orders do not generate entry codes. Test orders still affect inventory counts if tests and live sales share the same database; use separate databases before launch.

Ticket images are rendered locally using resvg, attached inline as PNGs with a Content-ID, and referenced in the email HTML. No external image host is required. The Dockerfile installs DejaVu fonts for Linux rendering. The image, HTML, and plain-text payment confirmation are frozen in the queue for safe retries. The new template applies to newly queued purchases; previously attempted messages keep their exact payload to avoid duplicate sends or idempotency errors. Verify actual delivery through Resend after deploying.

## Saving event changes

Admin saves return the stored event and the browser verifies it against the public API before reporting success. Errors appear next to Save changes. Admin and the public page share the same ticket-availability labels. Enable Tickets available for purchase and save to open sales; saving prices/details alone does not open sales. Public tabs refresh on an admin-save notification, when focused again, and every five seconds while visible. Fetches bypass caches.

If settings revert after a Railway deployment, verify that a volume is mounted at /data and DATA_DIR=/data. The admin screen warns when Railway is detected but the configured database path is outside its declared volume. Keep one replica. Existing settings cannot be recovered from deleted ephemeral storage by this application.


## Single-use QR tickets and door scanner

Set `SCAN_PASSWORD` in Railway to a unique password of at least 16 characters. Staff open `https://nashvilleraves.com/scan`, sign in, and allow camera access in Safari or Chrome. Add the page to the home screen for quick access. Staff sessions last 12 hours and cannot access admin settings. Use a different password from ADMIN_PASSWORD.

Each paid admission receives a random QR token, an individual PNG ticket in the email, and a QR on the confirmation page. One order of three tickets gets three independent codes. The first successful online scan atomically records admission; subsequent scans return the original check-in time. Keep codes private: screenshots cannot be prevented, and the first person to present the code can use it. Sandbox practice is explicitly separate from live admission. Legacy orders without a recorded Stripe mode are not accepted by the scanner.

Existing paid orders receive codes automatically on deployment; existing emails are not edited or resent. Their confirmation-page links display the new QR tickets. Frozen queued emails retain their old content, but their confirmation pages show codes. Name/email lookup supports existing paid orders at the door.

Use one Railway replica with the persistent /data volume and DATA_DIR=/data. Internet is required for admission; no offline acceptance or check-in caching is used. Do not run disconnected replicas with separate databases. Printed lists are an emergency fallback and do not synchronize with QR check-ins. Refunds currently require organizer review; Stripe refunds do not automatically revoke these tickets.

Before opening doors: use sandbox practice to scan a sandbox ticket, verify a repeat scan is rejected, verify the same result on a second phone, then turn practice mode off. Physical camera and email-client rendering must be tested on the staff phones; automated tests cover QR decoding, duplicate check-ins, authentication and email payloads.
