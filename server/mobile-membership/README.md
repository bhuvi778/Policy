# Mobile membership API integration

Version 1.1.0, prepared against API commit `615f0fd2e9b55a27a72581f36220b112f87c1401`.
This package is **not deployed** by an Android build or an app repository push.
No website or Admin Panel UI files are changed.

1. Review on a staging API checkout and back up the database/source. Run
   `node integrate.cjs <backend-directory>` for a dry run, then `--apply` in that
   reviewed checkout. Changed upstream anchors abort before any file writes.
   Run `npm ci --omit=dev` inside the copied `mobile-membership` directory. The
   installer supports a fresh API checkout and upgrading the earlier v1.0
   integration. Back up the source/config/database first. It validates all
   expected source anchors before writing controller changes, and replaces only
   this package's files when upgrading. Restart the API after installation.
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
7. Configure `RAZORPAY_WEBHOOK_SECRET` with the actual secret for the Dashboard
   webhook endpoint `https://<api-host>/api/payments/webhook`. This secret is
   separate from the API key secret. Subscribe to `payment.captured`, `order.paid`,
   `subscription.authenticated`, `subscription.charged`, `subscription.activated`,
   `subscription.pending`, `subscription.halted`, `subscription.cancelled`,
   `subscription.paused` and `subscription.completed`. The installer mounts this
   raw-body route before the global JSON parser. A valid signature is required
   before an event is durably enqueued; provider work happens in the worker.
   Signature failure never activates anything. Replays use the same durable job;
   unique payment receipts and transactions prevent double activation.
8. `POST /api/payments/reconcile` is authenticated and accepts only `reference`
   and `mode` (`direct` or `trial`). It reads our owned ledger and fetches provider
   status; client plan IDs, amounts and claimed success are not authority. A
   failed authorisation/absent receipt remains pending without a new charge.
   `POST /api/payments/cancel-autopay` is an explicit authenticated user action;
   it fetches the account's own mandate, confirms provider cancellation and
   preserves current paid access. Separate Buy Now is blocked while an active
   mandate could create another future debit.
9. The restored trial/autopay flow is separate from the optional automatic
   registration trial. Provider authorisation grants at most the 15-day deadline,
   including any remaining registration trial; it does not grant a free paid
   month. The captured recurring invoice grants the provider's actual billing
   period. Coupon-inclusive recurring prices are bound before authorisation.
   Trial replay cannot move its deadline; old invoices cannot unlock a later
   unpaid period. Late events preserve newer paid/admin extensions. Failed
   recurring billing never extends access. Trial cancellation stops future debits
   and keeps the existing access deadline. Inspect real customer authorisation
   amounts and first debit dates in the provider checkout during staging QA.
10. If a provider create request times out before returning a reference, the
    Autopay setup lock is deliberately retained to prevent creating a second
    unknown mandate. Reconcile that provider attempt before clearing its lock;
    a definite provider 4xx rejection with no known reference can release it.
    Old orders/subscriptions created before this ledger existed require an audited
    ownership/plan import from trusted records. Do not bind them using arbitrary
    client-supplied plan IDs or a bank-debit screenshot alone.
11. Test on staging before rollout: fresh and v1.0-upgrade installation, signed
    raw webhooks, provider outage/retry/replay, missing SDK callback, restart,
    cancelled checkout, pending/captured/refunded status, trial expiry, subsequent
    recurring invoice, cancellation, scoped categories and quota races. Check
    notification worker health and pending/unknown-order jobs. Tests use fake
    provider boundaries, not a successful live payment. Native Android QA and
    actual Razorpay account/mandate eligibility remain separate release checks.

`npm ci` then `npm test` runs isolated MongoDB replica-set integration tests.
Tests never use a live database, charge money or send messages. Public legacy
CDN URLs are not protected by this module; private media requires signed URL
delivery/storage changes in the backend. Native Android QA is a separate layer.
