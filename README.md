# आवाज़ दुकान · Awaaz Dukaan

Voice-first online shops for Uttar Pradesh's ODOP artisans. **Speak. Snap. Sell.**

One voice note and one photo become a Hindi + English product listing, a shareable shop page with a WhatsApp Order button,
and a QR card that links to a cryptographically signed proof of the record.

Built for **Hack Uttar Pradesh 2026** · Tracks: AI for Bharat & Vernacular Tech + ODOP & Cultural Heritage Tech.

## Run it in 2 minutes

```bash
npm install
cp .env.example .env.local     # add API keys if you have them (all optional)
npm run dev                    # http://localhost:3000
```

It works with **no keys at all** (fallback mode): you type the description instead of speaking, the listing is built from your own
words without AI translation, and every craft check is flagged for human review. Add keys to switch each service on:

| Service | Env var | What it does | Without it |
|---|---|---|---|
| Sarvam AI | `SARVAM_API_KEY` | Hindi speech-to-text | falls back to Whisper, then to typed text |
| OpenAI Whisper | `OPENAI_API_KEY` | speech-to-text fallback | typed text |
| Claude | `ANTHROPIC_API_KEY` | Hindi/English listing, price, craft confidence score (one call, photo included) | plain fallback listing, craft check flagged |
| Supabase | `SUPABASE_URL`, `SUPABASE_SERVICE_ROLE_KEY` | Postgres + photo storage + rate limiter shared across instances | local `.data/` folder, in-memory limiter |

`GET /api/health` shows which services are live.

## The flow

1. **Register** once: type a name and WhatsApp number, then tap a district and a craft. A UPI ID can be added later from the shop page. A secret token is kept on the phone; only its hash is stored.
2. **Speak** (big mic button, up to 30 s) or type, and **snap** one photo (shrunk on the phone to ≤1280 px).
3. The server transcribes (Sarvam → Whisper), then Claude writes the listing and scores the photo against the claimed craft (0–100, below 60 = flagged).
4. The artisan **reviews and edits every field**. Nothing is public until they press Publish.
   A **🔊 read-aloud** button reads the Hindi listing back using the phone's own voice, so an artisan who cannot read well can still check it.
5. The server signs the record (Ed25519) and publishes `/shop/<id>` with a WhatsApp order button, a **UPI pay button + QR** (if the artisan added a UPI ID) and a QR to `/verify/<id>`.
6. The artisan can later **edit** (the record is re-signed, so the proof always matches the shop) or **unpublish** (shop, photo and proof URLs return 404). The controls appear only on the artisan's own device.

Spoken prices work in words as well as digits: "अठारह सौ रुपये", "डेढ़ सौ", "साढ़े तीन सौ", "दो हज़ार पाँच सौ" are all read as numbers (unit tested).

**Offline:** if the phone has no network, the voice note and photo are saved in IndexedDB and uploaded automatically when it is back online.

## Dashboard, bot, buyer side (new)

- **`/dashboard`**: the artisan's own screen: products with views and WhatsApp inquiries, open/edit, unpublish, hangtag, and the Telegram connection.
- **Telegram bot**: connect once from the dashboard (one-time code), then send a photo and a voice note (or text). The bot replies with the listing and **Publish / Cancel** buttons; nothing goes public until Publish. Setup: create a bot with @BotFather, set `TELEGRAM_BOT_TOKEN`, `TELEGRAM_BOT_USERNAME`, `TELEGRAM_WEBHOOK_SECRET`, deploy, then `node scripts/telegram-webhook.mjs https://your-app`. The bot stays off unless token and secret are both set.
- **Hangtag `/tag/<id>`**: printable label (`?n=6` for six per sheet) with a QR to the item's signed proof. Print or Save as PDF from the browser.
- **Edit history is tamper-evident**: each edit moves the old signed version into history, and the new record carries the hash of the previous signature. Deleting, reordering or forging a past version flips the verify page to TAMPERED.
- **`/browse`**: search by word, filter by district and verified artisans. **Report this listing** on every shop page feeds a cooperative queue in `/admin` (dismiss or take down); 3 distinct reports auto-send a listing to craft review.
- **`/impact`**: live aggregate counts and a by-district bar chart. **WhatsApp link previews** (Open Graph) and resized, ETag-cached photos make shared links load fast on slow connections.

## Screens and demo mode

- **Registration is taps, not a form:** name and WhatsApp number, then tap a district and a craft (any other district or craft via "अन्य / Other"). The UPI ID is added later from the shop page ("बदलिए / Edit").
- **Photo coach:** before upload, the phone checks the photo for darkness, glare, blur and small size and says so in Hindi ("रोशनी कम है…"). It is advice only and runs entirely on the phone. The thresholds were calibrated on synthetic images only. Run `npm run eval:coach` on your labelled photos (or `scripts/photo-coach-report.mjs --dir <folder>` on any phone photos) to see its false-alarm rate and tune `THRESHOLDS`; plain, textureless products (smooth brass, white pottery) can look "blurry", and clean white-backdrop photos can read as "too bright".
- **No-AI honesty:** when no AI key is configured the review screen says "AI is not connected", and the fallback listing uses the artisan's own first phrase as the title. It never adds claims such as "handmade" that the artisan did not say.
- **Presenter mode:** `/verify/<id>?present=1` shows the attack buttons (needs `ENABLE_TAMPER_DEMO=true` and the admin key typed on the page) and, once tampered, a red "What does not match" table (signed versus current photo/listing hashes, plus the original and new price in the demo). The public verify page never shows the buttons. Hashes and the signature sit under "For technical reviewers".
- **Homepage discovery:** a search box and browse-by-craft and browse-by-district chips lead into `/browse`. Product cards show the district and a ✓ verified badge for cooperative-verified artisans.
- **Missing price:** when no price was heard, the review screen asks "What is the price of this product?" in Hindi instead of guessing; it cannot be published without one.
- **Certificate (`/certificate/<id>`):** a printable summary of the signed record with a QR to the live check. It says plainly what it shows (record, photo and price unchanged since signing) and what it does not (that the item is handmade or the maker genuine), and prints a red "does NOT verify" banner if the record no longer matches.
- **Buyer pages:** a new listing waiting for the cooperative shows a neutral "Awaiting cooperative review" note, not a warning; the UPI QR is collapsed behind "Pay by UPI".

## Security and accessibility checks

- **Photos are judged by content, not by the browser's claim.** The server decodes every uploaded image (JPEG, PNG or WebP only, 100 megapixel cap against decompression bombs) and stores and serves the *detected* format. A text file or SVG labelled `image/png` is rejected with 415.
- **Security headers on every page:** a strict Content-Security-Policy (the app loads nothing from other origins, so `connect-src`/`img-src` are `'self'`: injected script could not send an artisan's token to another site), `frame-ancestors 'none'`, `X-Content-Type-Options`, `Referrer-Policy`, a Permissions-Policy that allows only this site's camera and microphone, and HSTS in production. Scripts still allow `'unsafe-inline'` because Next.js inlines its hydration data; a nonce-based policy is the next step.
- **Accessibility:** `python3 scripts/a11y_audit.py` runs axe-core (WCAG 2.1 A/AA) in Chromium at phone size over 13 page states, including the tampered verify page. It found one real issue (amber status text at 3.8:1 contrast); fixed, and the audit now reports 0 violations. Automated checks catch only part of what a screen-reader and keyboard pass by a person would, so do that pass too.
- **Why the artisan token is still in `localStorage`, not an HttpOnly cookie:** a cookie would stop script from *reading* the token, but injected script could still make authenticated requests from the page, and the CSP above already blocks sending the token elsewhere. Moving to cookies also needs CSRF protection and changes to four client files and the offline queue. It is a sensible hardening for production, not done here.

## Safety, privacy and recovery (v4)

- **The tamper demo is locked.** `POST /api/demo/tamper/<id>` needs `ENABLE_TAMPER_DEMO=true` **and** the admin key (the verify page asks the presenter for it). Turn the flag off after the demo.
- **Privacy by default.** Drafts nobody publishes are erased after 7 days, unpublished products after 30 days (housekeeping runs on draft creation, or on demand with the admin action `purge_stale`). "Delete permanently" erases a product, its photo, history and counters at once. The registration screen says what is kept.
- **Lost phone.** The artisan's login token lives only on their phone. After checking identity in person, a cooperative officer presses *New recovery code* in `/admin`, gives the code to the artisan, and the artisan signs in on **My shop**. The code replaces the old token, so the lost phone stops working.
- **Key rotation.** Every product stores its `keyId`. After generating a new key pair, list the old public key in `RETIRED_PUBLIC_KEYS` so older proofs and edit history still verify.
- **Offline.** A service worker lets `/sell` and `/dashboard` open with no network, so the offline upload queue works from a cold start; installable from the browser menu (manifest + icons). It never caches `/api/*`.
- Dependencies: `npm audit` reports 0 vulnerabilities (sharp 0.35.6).

## Provenance

The signed record contains: product id, artisan id + name + identity-verified flag, district, craft, title, price, **SHA-256 of the photo**, **SHA-256 of the listing text**, timestamp.
`/verify/<id>` recomputes both hashes from what is stored *right now* and checks the signature against the server's trusted public key.

- **Proves:** record, photo and price are unchanged since publishing, and the platform signed them.
- **Does not prove:** the item is handmade. That is what the cooperative identity check (`/admin`) and craft review are for.
- Anyone can check a proof with any Ed25519 library: `GET /api/verify/<id>` returns the record, signature and public key.
  Message = canonical JSON of `record` (keys sorted, no whitespace, UTF-8). This was cross-checked with Python's `cryptography` package.
- **Live tamper demo:** with `ENABLE_TAMPER_DEMO=true`, the verify page has buttons that raise the price ×10 or alter the photo,
  and the page flips to **Tampered**. "Restore original" reverses it. Keep this off outside demos.

## Cooperative desk (`/admin`)

Enter `ADMIN_KEY` (**required: 12+ characters, not a default word**; with a missing or weak key the desk is locked and a production server refuses to start). A cooperative or district officer can verify an artisan's identity (shown on the shop and in the signed record)
and mark flagged craft checks as reviewed. Set `REQUIRE_VERIFIED_ARTISAN=true` to block publishing until verified.

## Project map

```
app/                 pages (/, /sell, /shop/[id], /s/[artisan], /verify/[id], /admin) and API routes
  api/draft          audio+photo -> transcript -> listing + craft check (saved as a private draft)
  api/publish        artisan-approved listing -> sign -> public
  api/verify/[id]    public proof bundle
  api/product/[id]   PATCH edit (re-signs, keeps history) / DELETE unpublish, owner only
  api/telegram       bot webhook (+ /link for the one-time connect code)
  api/track, report  view/inquiry counters, buyer reports
  api/my/products    artisan dashboard data
  dashboard, tag/[id], browse, impact   new pages
lib/pipeline.ts      draft + publish pipeline shared by web and bot
lib/telegram.ts      Telegram Bot API client
lib/sign.ts          builds and signs the record (publish + edit)
lib/upi.ts           UPI ID check and pay link
instrumentation.ts   refuses to start in production with a weak ADMIN_KEY
lib/crypto.ts        canonical JSON, SHA-256, Ed25519 sign/verify (unit tested)
lib/ai.ts            Sarvam, Whisper, Claude calls with retry + validation + fallbacks
lib/listing.ts       output validation, price extraction, fallback listing (unit tested)
lib/store.ts         local-file store and Supabase store behind one interface
components/SellFlow  the artisan UI (Hindi-first, offline queue)
scripts/             keygen.mjs, eval.mjs (evaluation harness), seed.mjs (demo shops), e2e.mjs (end-to-end test), telegram-webhook.mjs
supabase/schema.sql  tables, RLS, private photo bucket
tests/               node:test unit tests (npm test)
```

## Deploy (Vercel + Supabase)

1. Create a Supabase project, run `supabase/schema.sql` in the SQL editor.
2. `npm run keygen` and keep both lines. **Back up the secret key.** Losing it means old proofs can no longer be verified.
3. Import the repo in Vercel and set the env vars from `.env.example` (`SIGNING_*` are mandatory on Vercel; `SUPABASE_*` are needed because Vercel's disk is not persistent).
4. Set `NEXT_PUBLIC_BASE_URL` to your live URL so QR codes point to it, and change `ADMIN_KEY`.

## Demo data

```bash
npm run dev
npm run seed     # BASE=https://your-app ADMIN_KEY=... node scripts/seed.mjs for a deployed copy
```

Creates four shops (Lucknow, Varanasi, Moradabad, Khurja) through the real API, so the homepage is not empty. They are labelled **(demo)** and use generated pattern photos. Do not present them as real artisans.

## Evaluation (get your real numbers)

No numbers are bundled: they must come from your own recordings and photos, collected with consent. The **evaluation kit** (`eval/kit/`) lays it out:

```bash
npm run eval:init     # folders, recording script (30 scripted sentences + natural prompts), dataset.json
# record notes and take photos following eval/kit/RECORDING_SCRIPT.md and PHOTO_PROTOCOL.md
npm run eval:scan     # builds the craft list from eval/craft/<craft>/{handmade,machine,borderline,unusable}/
npm run eval:check    # lists exactly what is still missing
npm run dev           # with real API keys (REGISTER_LIMIT_PER_HOUR=200 on this LOCAL server)
npm run eval          # prints the report and saves eval/results-<time>.json
```

What it reports, and the two cautions built in:

- **Scripted and natural speech are reported separately.** Reading a sentence aloud is easier than speaking naturally, so scripted accuracy is labelled an *upper bound*; quote the natural number.
- **Craft labels must come from a cooperative member** (`labelledBy`); photos without one are skipped. The report leads with the **false-flag rate on genuine handmade work** (each one is a real artisan sent to review), with 95% intervals, per-craft rates, and a flag-threshold sweep to calibrate the cut-off of 60 from data.
- Hindi WER both raw and with numbers masked (so "1800" vs "अठारह सौ" is not counted as an error), **spoken-price accuracy** (including that a note with no price yields 0, never an invented one), breakdowns by audio format (WebM vs OGG), environment and dialect, plus time, tokens and ₹ cost per listing.

`node scripts/eval-selftest.mjs` checks the kit and harness themselves against mocks (no keys or real data needed). See `eval/kit/README.md` and `eval/kit/RESULTS_TEMPLATE.md`. A suggested git history is in `docs/COMMIT_PLAN.md`.

## Tests

`npm test` runs 38 unit tests (signing, tamper detection, key ring, price parsing incl. Hindi number words, output validation, UPI validation, WER and eval statistics, the eval kit's own ground-truth prices). The edit, re-sign, unpublish, UPI and admin-lock paths were also exercised end to end against a running server (24 checks, including another artisan trying to edit or delete your product). `node scripts/e2e.mjs` runs 74 more checks against a live server with a mock Telegram API: bot linking and publishing, redelivered updates, spoofed chats, previews, image resizing, hangtags, history tampering, reports and takedown, browse filters and the impact page. `node scripts/eval-selftest.mjs` adds 36 checks of the evaluation kit and harness (synthetic data and mocked speech/Claude, with statistics engineered in advance). `python3 scripts/browser_test.py` runs 58 checks in real Chromium (needs `ENABLE_TAMPER_DEMO=true`).

## Honest limitations

- **Sarvam, Whisper, Claude and Supabase were not exercised against live accounts** while building this (no keys available). The code follows their published APIs and every failure path falls back safely, but run `/api/health` and one real voice note before the demo.
- The original flow was tested end to end in fallback mode in a real browser (register → record → review → publish → shop → verify → tamper → offline queue → auto-sync). The owner controls, dashboard, hangtag, report form, recovery sign-in and offline mode are covered by `python3 scripts/browser_test.py` (58 checks in real Chromium, needs `ENABLE_TAMPER_DEMO=true` on the production server). The read-aloud button and a real phone are still untested.
- Dialects: speech is configured for `hi-IN`. Awadhi, Bhojpuri and Braj are untested.
- The craft confidence score is a screening aid, not a verdict. Its accuracy is unmeasured until you run the evaluation.
- **Telegram bot** was tested end to end only against a local mock of the Telegram API (`scripts/e2e.mjs`), never against real Telegram. Voice notes arrive as OGG/Opus; whether Sarvam accepts that format is untested, so confirm with one real voice note (Whisper handles OGG). If speech fails the bot asks the artisan to type instead.
- Edit history is verified inside this app. A person with direct database access could still delete the *newest* edit history together with the current record, because there is no external anchor. Deleting anything in the middle is detected.
- Views and inquiries are simple counters, not unique-visitor analytics. A tap on the WhatsApp button is counted as an inquiry whether or not a message is sent. Local-mode counters can occasionally lose an increment under heavy concurrency; the Supabase counters are atomic.
- Browse search is in-memory over the latest 300 products. Move it to SQL full-text search before the catalogue grows.
- Not built: voice-driven editing, voice registration, batch listing, playing the artisan's own voice on the shop page (needs a consent flow; audio is not stored), a share-card image, multiple photos per product, named officer accounts, pricing assistant, and order-status tracking.
- Recovery depends on the cooperative officer checking identity properly; there is still no OTP. The admin key is a single shared secret.
- The offline shell caches only `/sell` and `/dashboard`. A first-ever visit still needs a network.
- The impact page leaves out shops named "(demo)" but counts any test accounts you create by hand; delete those before quoting figures.
- Price must be above 0 on purpose (the WhatsApp message, UPI link and signed record all use it). "Price on request" is not supported.
- The craft suggestion list covers 12 ODOP districts as a convenience; any district and craft can be typed. Measure the craft check's false-flag rate with the eval harness before relying on it: a model that wrongly flags a genuine artisan is a fairness risk, so keep human review fast.
- The rate limiter is shared across instances only when Supabase is configured (run the updated `schema.sql` for the `rate_hits` table). Without Supabase it is per instance.
- **Registration has no OTP**: anyone can register with someone else's phone number. Adding it needs an SMS provider and key. Until then, the cooperative identity check (`/admin`) is the real gate; use `REQUIRE_VERIFIED_ARTISAN=true` for anything public.
- UPI: the pay button is a standard `upi://pay` link and QR. Money goes directly to the artisan; the platform does not see, confirm or reconcile payments, and does not verify that the UPI ID belongs to the artisan. It is shown publicly.
- Edit re-signs with a new timestamp and keeps every earlier signed version in a hash-linked history (see Provenance).
- Read-aloud uses the phone's built-in Hindi voice. If the device has none installed, the button does nothing.
- The seed shops are fake demo data (see above).
- A published shop shows the artisan's WhatsApp number (inside the order link). The register screen says so.
- The ODOP craft suggestions in `lib/crafts.ts` are a small sample, not an official registry.

## Hackathon rules checklist

- Commit regularly to your public repo. The rules reject a single bulk dump, so do not push this folder as one commit; commit it in logical pieces and keep committing as you change it.
- Open-source packages used (cite in your submission): Next.js, React, Tailwind CSS, tweetnacl, qrcode, @supabase/supabase-js. APIs: Sarvam AI, OpenAI Whisper, Anthropic Claude.
- Rules require code authored during the hackathon period. Review and own every file you submit.
- A live deployment and a 2–3 minute demo video are required for the final submission.


## Orders, delivery, buyer protection and complaints

Buyers can now check out, pay, track a shipment and raise complaints; artisans manage orders; officers investigate from `/admin/commerce`.
Setup, endpoints, tests and limitations: **[docs/COMMERCE.md](docs/COMMERCE.md)**.
