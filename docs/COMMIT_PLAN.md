# Commit plan

A guide for turning this project into a readable git history, written to be **honest about what the history is**. Verified mechanically: the 16 slices below were applied one by one in a scratch repository and `tsc --noEmit` passed after every commit (builds and tests were not run at every step, only the type-check; the final tree builds and passes all suites). Every file is in exactly one slice, and none of the slices tracks `.env`, `.data/`, `node_modules/`, or evaluation recordings/photos.

## Read this first: what a commit history can and cannot say

- **Commit with real timestamps. Never backdate, never rewrite dates, never script 16 commits in one minute.** A history that does not match when the work happened is worse than a short one, and a burst of commits in seconds is exactly what reviewers treat as a bulk dump.
- **If the work was done earlier or with AI help, say so.** This codebase was developed with Claude (an AI assistant). Many hackathons require code to be written during the event and some require disclosing AI assistance. Read your event's rules, disclose in the README and in the first commit body, and ask the organisers if you are unsure. This guide cannot decide that for you.
- **You must be able to explain every file.** Before each commit, open the files in it and read them. If you cannot explain a file, do not claim it in a demo.
- The slices below describe the code that exists **now**. If you commit them today, the timestamps will show today. That is honest: a first commit body such as *"Import of the project built over several sessions with AI assistance; split into slices for review"* says exactly that.

## The 16 commits (in order)

Run each block when you have actually reviewed that slice, then `npm test` (and `npx tsc --noEmit`) before moving on. Quote paths with `[brackets]`.

### 1. chore: scaffold Next.js app with Tailwind, TypeScript config, security headers and env template

```bash
git add package.json package-lock.json tsconfig.json next.config.ts postcss.config.mjs .gitignore .env.example app/globals.css
git commit -m "chore: scaffold Next.js app with Tailwind, TypeScript config, security headers and env template"
```

### 2. feat(crypto): Ed25519 signing, canonical hashing, edit-history chain, key ring and tamper verification

```bash
git add lib/crypto.ts lib/keys.ts scripts/keygen.mjs tests/crypto.test.ts tests/keyring.test.ts
git commit -m "feat(crypto): Ed25519 signing, canonical hashing, edit-history chain, key ring and tamper verification"
```

### 3. feat(listing): listing validation, no-invention fallback, Hindi spoken-price parser, UPI helpers

```bash
git add lib/listing.ts lib/crafts.ts lib/upi.ts tests/listing.test.ts tests/upi.test.ts tests/photocoach.test.ts
git commit -m "feat(listing): listing validation, no-invention fallback, Hindi spoken-price parser, UPI helpers"
```

### 4. feat(store): artisan, product, stats and report storage with local-file and Supabase backends

```bash
git add lib/types.ts lib/store.ts lib/server.ts lib/ip.ts supabase/schema.sql
git commit -m "feat(store): artisan, product, stats and report storage with local-file and Supabase backends"
```

### 5. feat(ai): speech-to-text with fallback, Claude listing and craft check, shared draft/publish pipeline

```bash
git add lib/ai.ts lib/sign.ts lib/pipeline.ts lib/verify.ts
git commit -m "feat(ai): speech-to-text with fallback, Claude listing and craft check, shared draft/publish pipeline"
```

### 6. feat(api): register, draft, publish, edit/unpublish, photo and proof endpoints

```bash
git add app/api/health/route.ts app/api/artisans/route.ts app/api/draft/route.ts app/api/publish/route.ts "app/api/image/[id]/route.ts" "app/api/verify/[id]/route.ts" "app/api/product/[id]/route.ts"
git commit -m "feat(api): register, draft, publish, edit/unpublish, photo and proof endpoints"
```

### 7. feat(sell): Hindi-first voice-and-photo sell flow with offline queue, installable shell and service worker

```bash
git add lib/i18n.ts lib/image.ts lib/photoCoach.ts lib/offline.ts components/LangProvider.tsx components/SellFlow.tsx components/SwRegister.tsx app/sell/page.tsx app/layout.tsx app/manifest.ts public/sw.js public/icons/icon.svg public/icons/icon-192.png public/icons/icon-512.png public/icons/maskable-512.png instrumentation.ts
git commit -m "feat(sell): Hindi-first voice-and-photo sell flow with offline queue, installable shell and service worker"
```

### 8. feat(shop): public shop, storefront and proof pages with share previews, UPI pay, reports and view counters

```bash
git add app/page.tsx "app/shop/[id]/page.tsx" "app/s/[artisanId]/page.tsx" "app/verify/[id]/page.tsx" components/ProductCard.tsx components/OwnerControls.tsx components/ShopTracker.tsx components/ReportButton.tsx components/TamperPanel.tsx app/api/track/route.ts app/api/report/route.ts "app/api/demo/tamper/[id]/route.ts"
git commit -m "feat(shop): public shop, storefront and proof pages with share previews, UPI pay, reports and view counters"
```

### 9. feat(telegram): bot intake with photo plus voice note, one-time link code and Publish/Cancel buttons

```bash
git add lib/telegram.ts app/api/telegram/route.ts app/api/telegram/link/route.ts scripts/telegram-webhook.mjs
git commit -m "feat(telegram): bot intake with photo plus voice note, one-time link code and Publish/Cancel buttons"
```

### 10. feat(dashboard): artisan dashboard, printable hangtag and certificate, and recovery sign-in

```bash
git add app/dashboard/page.tsx app/api/my/products/route.ts "app/tag/[id]/page.tsx" "app/certificate/[id]/page.tsx" components/PrintButton.tsx
git commit -m "feat(dashboard): artisan dashboard, printable hangtag and certificate, and recovery sign-in"
```

### 11. feat(admin): cooperative desk with verification, review queue, buyer reports, takedown and recovery codes

```bash
git add app/admin/page.tsx app/api/admin/route.ts
git commit -m "feat(admin): cooperative desk with verification, review queue, buyer reports, takedown and recovery codes"
```

### 12. feat(discovery): buyer browse with search and filters, and aggregate impact page

```bash
git add app/browse/page.tsx app/impact/page.tsx
git commit -m "feat(discovery): buyer browse with search and filters, and aggregate impact page"
```

### 13. test: seed script, end-to-end suite with mock Telegram, real-browser test and accessibility audit

```bash
git add scripts/seed.mjs scripts/e2e.mjs scripts/browser_test.py scripts/a11y_audit.py
git commit -m "test: seed script, end-to-end suite with mock Telegram, real-browser test and accessibility audit"
```

### 14. feat(eval): evaluation harness with scripted/natural split, price accuracy and craft-check fairness metrics

```bash
git add scripts/eval.mjs scripts/eval-lib.mjs scripts/photo-coach-report.mjs scripts/hindi-number-words.mjs tests/eval.test.ts
git commit -m "feat(eval): evaluation harness with scripted/natural split, price accuracy and craft-check fairness metrics"
```

### 15. docs(eval): data-collection kit with recording script, photo protocol, consent text and results template

```bash
git add scripts/eval-kit.mjs scripts/eval-selftest.mjs eval/README.md eval/dataset.json eval/kit/README.md eval/kit/PHOTO_PROTOCOL.md eval/kit/CONSENT.md eval/kit/RESULTS_TEMPLATE.md eval/kit/sentences.json tests/evalkit.test.ts
git commit -m "docs(eval): data-collection kit with recording script, photo protocol, consent text and results template"
```

### 16. docs: README with setup, architecture, honest limitations and commit/eval guides

```bash
git add README.md docs/COMMIT_PLAN.md
git commit -m "docs: README with setup, architecture, honest limitations and commit/eval guides"
```

**Shared files.** `lib/types.ts`, `lib/store.ts`, `lib/server.ts`, `lib/ai.ts` and a few components were built up across several features, so each is committed once, in full, in the first slice that needs it (for example the store already contains the report and stats methods that the shop pages use later). That is a compromise for a short history. For a finer one, use `git add -p` on those files and split hunks by feature, committing each feature's hunks with the feature's message.

## Before the first push

```bash
git status --short            # nothing unexpected
git ls-files | grep -E '^\.env$|\.data/|eval/voice|eval/craft|CONSENT_LOG'   # must print nothing
git log -p | grep -iE 'api[_-]?key|secret|token' | grep -vE 'x-artisan-token|ADMIN_KEY|TOKEN=|_KEY=$' | head   # eyeball anything that looks real
npm test && npx tsc --noEmit && npx next build
```

`.env.example` must contain names only, never real values. If a key ever reached a commit, **rotate the key**; deleting the commit is not enough.

## From now on

- Commit **small and often**, as you work: one idea per commit, tests with the code they test.
- Message format: `type(scope): what changed and why` with types `feat`, `fix`, `test`, `docs`, `chore`, `refactor`.
- Put the evidence in the message when it matters: `fix(listing): read "डेढ़ सौ" as 150; added 3 test cases`.
- Record real-world findings as they happen (`docs(eval): natural-speech WER 14% on 20 notes, 3 speakers`). That, plus the saved `eval/results-*.json`, is what shows the work was tested.
- Keep recordings, photos and the consent log out of git (they are already in `.gitignore`).
- Tag the demo build: `git tag demo-v1` so the deployed version can be reproduced.
