# Orders, delivery, buyer protection and complaints

This extends the existing Awaaz Dukaan app (same Next.js project, same store, same artisan accounts and signed product records).
Nothing was replaced. Five existing files were touched (listed in section 2); everything else is new.

**Read section 9 (limitations) before a demo.** It is short and tells you exactly what is real, what was tested how, and what needs credentials.

---

## 1. What was built

| Area | What it does |
|---|---|
| **Checkout** `/checkout/[productId]` | Server-priced quote, delivery address with validation, payment options decided by the server, the buyer-protection rules shown before paying, sticky pay button on phones. |
| **Orders** | Unique order id, price/title/photo **snapshotted at order time**, idempotent creation (double-click safe), 21-status lifecycle enforced by a state machine, full history (who, when, from, to, why). |
| **Buyer: My Orders** `/my-orders`, `/my-orders/[id]` | Summary cards, filters/search, timeline, payment summary, tracking, cancellation, refund status, complaint entry. |
| **Artisan: Orders** `/dashboard/orders` | Summary cards, filters, accept (with a promised dispatch date) / reject (reason), prepare, ready, book courier or enter tracking, package photos, cancellation approvals, direct-UPI payment confirmation and manual refunds. |
| **Delivery** | Courier abstraction. `manual` always works (clearly labelled "seller-reported"). `shiprocket` books/tracks when configured. Signed/authenticated webhooks, duplicate-safe, stale events cannot move an order backwards. |
| **Payments** | Razorpay Payment Links through a provider interface; direct UPI (artisan confirms receipt); optional COD. Server-side verification only. |
| **Refunds** | Gateway refunds for gateway payments; for direct UPI the artisan sends and records the UTR (we cannot move that money). |
| **Buyer Protection Centre** `/buyer-protection` | 10 complaint categories, only the relevant questions, private evidence upload, complaint id confirmation. |
| **Complaints** `/complaints/[id]` | Automatic investigation, artisan response window, admin review, proposed or final resolution that actually executes (refunds, order effects), appeal/reopen, internal notes hidden from both parties. |
| **Government help** `/government-help` | Consumer Helpline 1915 / WhatsApp 8800001915 / consumerhelpline.gov.in; cybercrime.gov.in, 1930, 112. Rule-based "what next" guidance. Never calls a delay "fraud". |
| **Complaint report PDF** | Buyer previews exactly what will be included, approves, downloads. Verified platform records are separated from each party's statements. Not sent anywhere. |
| **Admin desk** `/admin/commerce` | Overview, order search/filters, shipments, complaint investigation, payments/refunds/settlement ledger, per-artisan and per-buyer counts, alerts. Every write is audit-logged. |
| **Notifications** `/notifications` + bell | In-app for buyer, artisan and admin on every event in the brief. External channels have a plug-in point but none is enabled (needs configured services and consent). |
| **Audit trail** | Append-only, hash-chained per order/complaint/day. Editing or deleting an entry is detectable (and blocked by a database trigger on Supabase). |
| **Deadlines** | Acceptance deadline (auto-cancel + refund), unpaid expiry, delay marking, cancellation auto-approval, auto-complete, appeal window, artisan complaint-response timeout, repeat-complaint alert. |

## 2. Existing files modified

| File | Change |
|---|---|
| `app/layout.tsx` | Notification bell, mobile bottom tabs, desktop links. Header links hidden on phones (the tabs replace them). |
| `app/shop/[id]/page.tsx` | "Buy now" button above WhatsApp. A note that paying outside checkout is not tracked or covered. WhatsApp and UPI are unchanged. |
| `app/dashboard/page.tsx` | One "Orders and complaints" card. |
| `app/admin/page.tsx` | One link to the new desk. |
| `package.json` | `pdf-lib` (runtime), `pg` + `@types/pg` (dev, only for the Postgres test run), script `test:pg`. |

Not touched: `lib/store.ts`, `lib/server.ts`, `lib/types.ts`, signing (`lib/crypto.ts`, `lib/keys.ts`), voice/AI routes, Telegram, offline queue, QR/verify, impact dashboard, the service worker (it already never caches `/api/*`, so private order data cannot be cached).

## 3. New pages and routes

`/checkout/[productId]` · `/my-orders` · `/my-orders/[id]` · `/refunds/[orderId]` · `/buyer-protection` · `/buyer-protection/new` · `/complaints/[id]` · `/government-help` · `/notifications` · `/dashboard/orders` · `/dashboard/orders/[id]` · `/dashboard/order-settings` · `/dashboard/earnings` · `/admin/commerce`

## 4. Database

Run **`supabase/commerce.sql`** once (after `schema.sql`). It is idempotent and touches no existing table.
It creates 17 tables with foreign keys and indexes, the atomic `commerce_batch()` function, row-level security with no public policies, an append-only trigger on `audit_logs`, a unique index on gateway payment ids, and a private `evidence` storage bucket.
Money is always integer paise. Local development needs no migration (JSON files under `DATA_DIR/commerce`).

## 5. API endpoints

Buyer headers `x-buyer-id` + `x-buyer-token`; artisan headers `x-artisan-id` + `x-artisan-token`; admin headers `x-admin-key` (+ `x-admin-name`).

| Endpoint | Who | Purpose |
|---|---|---|
| `POST /api/buyers`, `GET /api/buyers/me` | public / buyer | create / read buyer profile |
| `GET /api/checkout/quote` | public | server-computed prices, methods, rules |
| `GET, POST /api/orders` | buyer | list / create (idempotent) |
| `GET /api/orders/[id]`, `POST …/action`, `GET …/image`, `POST …/refresh-tracking` | buyer | detail, cancel, confirm receipt, retry payment, report UTR, snapshot photo, pull tracking |
| `GET /api/artisan/orders`, `GET /api/artisan/orders/[id]`, `POST …/action`, `POST …/package-photo` | artisan | list, detail, accept/reject/prepare/ready/cancel, payment confirm, quote/book courier, manual tracking, refunds |
| `GET, PUT /api/artisan/settings`, `GET /api/artisan/settlements` | artisan | pickup address, dispatch days, stock; settlement ledger |
| `GET, POST /api/complaints`, `GET /api/complaints/[id]`, `…/message`, `…/evidence`, `…/evidence/[eid]`, `…/respond`, `…/reopen`, `…/report`, `GET /api/complaints/config` | buyer / artisan / admin (decided from headers) | complaint lifecycle |
| `GET, POST /api/notifications` | buyer / artisan / admin | inbox, mark read |
| `POST /api/payments/razorpay/webhook`, `GET …/callback` | Razorpay / browser | signature-verified confirmation |
| `POST /api/shipping/webhook/[provider]` | courier | tracking events |
| `GET /api/cron/sweep` | scheduler (`CRON_SECRET`) | deadline checks |
| `GET, POST /api/admin/commerce` | admin | desk (views and actions; **no delete action exists**) |

## 6. Setting things up

### Payment gateway (Razorpay)
1. Create a Razorpay account; use **Test mode** keys first. Payment Links must be enabled on the account.
2. Set `RAZORPAY_KEY_ID`, `RAZORPAY_KEY_SECRET`.
3. Dashboard → Webhooks → add `https://YOUR-DOMAIN/api/payments/razorpay/webhook`, choose a secret, tick `payment_link.paid`, `refund.processed`, `refund.failed`; put the secret in `RAZORPAY_WEBHOOK_SECRET`. Without the secret, webhooks are refused (never accepted unsigned).
4. `/admin/commerce` → Overview shows whether the gateway is configured.

**How confirmation works:** an order is confirmed only by (a) a signature-verified webhook, or (b) the buyer's browser return **plus** a server-to-server lookup that says the link is paid for the right amount. A redirect alone never confirms anything. A payment of the wrong amount is held for review. A payment that arrives after cancellation, or a second payment, is recorded and refunded automatically.

**Escrow / holding money:** *not implemented, deliberately.* Razorpay Route can hold transfers, but it needs Route activation, KYC'd linked accounts and Razorpay's approval of the use case, and holding customer money has RBI implications. The app keeps a **settlement ledger** (what each artisan is owed and when it becomes eligible) and an admin "mark released" record. It never claims to hold funds.

### Courier (Shiprocket)
Set `SHIPROCKET_EMAIL`, `SHIPROCKET_PASSWORD` (an API user), `SHIPROCKET_PICKUP_LOCATION` (name as created in the Shiprocket panel), `SHIPROCKET_FALLBACK_EMAIL`. For webhooks set a token in Shiprocket and `SHIPROCKET_WEBHOOK_TOKEN`; point it to `https://YOUR-DOMAIN/api/shipping/webhook/shiprocket`. Artisans can also use **manual tracking** with no setup. Adding another courier means implementing the `CourierProvider` interface in `lib/commerce/couriers.ts`.

### Admin
Existing `ADMIN_KEY` (12+ characters). The officer types a name on the desk; it is recorded on every action. Set `CRON_SECRET` and call `GET /api/cron/sweep` hourly from any scheduler (a daily Vercel Hobby cron is not enough on its own; the app also runs the checks opportunistically when order lists load).

### Security settings
`DATA_ENCRYPTION_KEY` encrypts delivery addresses at rest (back it up). Policies are tuned with the `POLICY_*` variables in `.env.example`.

## 7. Testing

```
npm test            # 76 tests: 38 original + 38 for orders, payments, shipping, complaints, audit, PDF
npm run test:pg     # the 38 commerce tests against a REAL Postgres using supabase/commerce.sql
                    #   needs:  TEST_PG=postgres://user:pass@localhost:5432/dbname
npm run build && npm start        # with the env from docs, then:
node scripts/e2e-commerce.mjs     # 20 end-to-end HTTP checks against the running server (starts its own Razorpay mock)
```
`e2e-commerce.mjs` needs `RAZORPAY_API_BASE=http://127.0.0.1:4010/v1` on the server, plus matching `RAZORPAY_*` keys, `ADMIN_KEY`, `CRON_SECRET`.

**Acceptance scenarios**: 1 purchase · 2 missed dispatch · 3 rejection+refund · 4 lost parcel · 5 wrong product · 6 suspected fraud · 7 duplicate webhook · 8 unauthorized access are each covered in `tests/` and (1, 3, 5, 6, 7, 8) again in `e2e-commerce.mjs`. Scenario 2's time-based parts use injected clocks in unit tests. Scenario 9 (mobile) was run in headless Chromium at 360×740 touch: 29 screens, no horizontal overflow, no console or CSP errors.

## 8. Windows 11 local setup

1. Install Node 22 LTS: open PowerShell and run `winget install OpenJS.NodeJS.LTS`, then reopen PowerShell. Check `node -v` (22 or newer).
2. Unzip the project, then `cd` into the `awaaz-dukaan` folder.
3. `npm install`
4. `copy .env.example .env.local`, open `.env.local` in Notepad and set at least:
   `ADMIN_KEY=` (12+ characters), `NEXT_PUBLIC_BASE_URL=http://localhost:3000`. Leave the rest empty to start.
5. `npm run keygen` (creates the signing key the first time; the app also does this itself in dev).
6. `npm run dev`, open http://localhost:3000.
7. Demo data (second PowerShell window): `$env:ADMIN_KEY="your-key"; node scripts/seed.mjs`
8. Try it: open a shop → **Buy now** → pay "directly by UPI" → on the artisan side sign in at **My shop** (use a seeded shop's artisan, or register one at `/sell`) and open **Orders**.
9. Tests: `npm test`.
10. To receive real Razorpay/Shiprocket webhooks on your laptop you need a public tunnel (for example `ngrok http 3000`) and then use the tunnel URL in their dashboards and in `NEXT_PUBLIC_BASE_URL`.

Data lives in the `.data` folder (delete it to start over). File names never contain characters Windows disallows.

## 9. Known limitations (honest list)

**Tested for real here**
- All order/payment/refund/complaint/shipping logic: unit and integration tests on the local store **and** on Postgres 16 (the SQL file, foreign keys, atomic function, unique constraints, append-only trigger).
- The whole system over HTTP against a built server, in a real browser on a phone-sized screen.

**Not tested against live third parties, because no credentials were available**
- **Razorpay**: implemented from Razorpay's documentation; verified with a local mock of its API and with signatures computed using the documented HMAC scheme. Not run against a Razorpay account. Do a test-mode payment and refund before relying on it.
- **Shiprocket**: written from Shiprocket's public API docs; unit-tested with a fake HTTP layer. Not run against a live account. Courier status is matched by wording, so an unfamiliar status is stored as "unknown" and never guessed. Shiprocket authenticates webhooks only by a static token, which is weak; the "Refresh tracking" button also pulls from their API. Per-artisan pickup locations must exist in the Shiprocket panel (one default via env). The package is assumed to weigh 0.5 kg per item.
- **Hosted Supabase**: the Postgres path is tested through a shim that stands in for the Supabase HTTP client, using real SQL. Run `commerce.sql` and one test order on your Supabase project first.

**Not built / by design**
- No escrow or fund holding (see 6). No Cashfree (the interface is ready).
- Buyer identity is a profile on the phone (name + mobile, no OTP: no SMS provider exists in the project). A lost phone means contacting support; there is no self-service recovery. Mobile numbers are not verified.
- Only in-app notifications. Email/SMS/WhatsApp need configured services and consent; a plug-in point exists in `lib/commerce/notify.ts`.
- No antivirus scanning. Uploads are type-sniffed by content, size-limited, and images are re-encoded (this strips GPS/EXIF); PDFs are stored as-is and shown as "not virus-scanned" to officers.
- The PDF report is Latin-only (no Devanagari font bundled): Hindi text shows as `?` with a note in the PDF. The complaint itself keeps the original text.
- Admin uses the one shared `ADMIN_KEY`; officer names are self-declared, not verified. There are no per-officer roles.
- Deadline checks need a scheduler on serverless hosts (see 6).
- COD is behind `COD_ENABLED` but cash-collection reconciliation is not built.
- A replacement or reshipment decision is recorded in the complaint; it does not create a new shipment.
- Stock is decremented when an artisan accepts, with no reservation, so two buyers can briefly order the last item; the artisan can reject.
- Checkout shipping is a flat configured amount. Real courier rates are shown to the artisan at booking.
- Dispatch dates are interpreted as end of day in India (IST).
- The local file database and in-memory rate limiter are for development; use Supabase for more than one server instance.
- Only Chromium emulation was used for mobile checks; try a real low-end Android phone and iOS Safari.
- Policy text is bilingual for key actions; some long explanations are English-first, and the admin desk is English only.
- Buying through the old WhatsApp/UPI links still works but is outside tracking and the Buyer Protection Centre. The product page now says so.
