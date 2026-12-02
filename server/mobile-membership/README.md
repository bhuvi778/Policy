# Mobile membership API integration

Prepared against API commit `615f0fd2e9b55a27a72581f36220b112f87c1401`.
This package is **not deployed** by an Android build or an app repository push.
No website or Admin Panel UI files are changed.

1. Review on a staging API checkout and back up the database/source. Run
   `node integrate.cjs <backend-directory>` for a dry run, then `--apply` in that
   reviewed checkout. Changed upstream anchors abort before any file writes.
   Run `npm ci --omit=dev` inside the copied `mobile-membership` directory.
2. Use a MongoDB replica set (Atlas or equivalent). Initialize model indexes
   before enabling checkout; transactions save entitlement, unique receipt and
   invoice outbox atomically. Standalone MongoDB is unsupported.
3. Copy `config.example.json` outside source. Set the actual deployment cutoff
   `trial.eligibleAfter` (ISO UTC), intended daily allowance and enable trials.
   `MOBILE_MEMBERSHIP_CONFIG` points to this absolute path. Only verified new
   Agent/Leader accounts created after the cutoff, with completed profiles and
   no prior trial/paid membership, receive one 15-day trial. Old accounts are
   not mass-enrolled; reads/profile edits never extend trial dates.
4. Set existing `RAZORPAY_KEY_ID` and `RAZORPAY_KEY_SECRET`. Owned order,
   signature, provider captured status, amount and currency must match. Replays
   do not double-extend membership. Deploy before creating orders. Older orders
   have no owned ledger and need audited provider reconciliation/migration.
   Before switching download enforcement on, audit any historical paid accounts
   that only have a legacy subscriptionType label; backfill actual plan/expiry
   from trusted purchase records. An arbitrary legacy label is not payment proof.
5. Supply seller name/email/address and verified `MEMBERSHIP_EMAIL_FROM`
   (or the existing `BREVO_FROM_EMAIL`).
   Brevo SMTP uses `BREVO_SMTP_HOST`, `BREVO_SMTP_PORT`, `BREVO_SMTP_USER`,
   `BREVO_SMTP_PASS`. Missing setup leaves invoice queued, never falsely sent.
   Generated PDF is a payment receipt. A GST tax invoice needs actual supplier
   tax/accounting configuration. SMTP is at-least-once: stable Message-ID helps,
   but send-before-ack crashes can duplicate mail; use an idempotent provider
   adapter for stronger guarantees. No email is sent by tests.
6. WhatsApp requires `MEMBERSHIP_WHATSAPP_ADAPTER` exporting
   `sendConfirmation({user,receipt,template,idempotencyKey})`, a genuine approved
   template, and explicit user consent. Delivery retries separately and checks
   consent again. No mobile opt-in is offered until this setup exists.
7. Test new/existing accounts, expiry, paid/admin access, scoped categories,
   quota races, captured/pending/failed and replayed payments on staging before
   enabling the new trial. Existing recurring mandate routes remain unchanged;
   receipt automation covers owned order checkout, not unintegrated webhooks.

`npm ci` then `npm test` runs isolated MongoDB replica-set integration tests.
Tests never use a live database, charge money or send messages. Public legacy
CDN URLs are not protected by this module; private media requires signed URL
delivery/storage changes in the backend. Native Android QA is a separate layer.
