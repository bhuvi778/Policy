# Payment return and trial/autopay fixes — 7 December 2026

The previous Android flow could display the SDK's generic failure description
after an external payment app returned, without automatically checking payment
status. Receipt recovery started only after the success callback. The v53 change
also removed the opt-in 15-day trial/autopay button while adding registration-trial
support. This change restores the separate offer and fixes the missing recovery
paths. It does not make a bank debit or a callback URL proof of payment.

## App behavior

- Persist the account-owned checkout reference before opening the native SDK.
  Storage failure blocks starting an untracked payment.
- Save a checkout even when its receipt callback never arrived. Home displays
  no saved-checkout notice or status action. The unused Home notice and its
  local-history hook were removed at the user's request. Membership/Profile
  remains the place to view plan details. Payment-screen receipt verification
  and membership refresh are unchanged.
- SDK error/cancellation, foreground return and a missing-callback watchdog check
  status. Pending confirmations use bounded polling and a manual recheck.
- A complete matching signed receipt contained in an SDK error is submitted to
  the normal verification endpoint. Incomplete metadata never invents a receipt.
- A new authenticated reconciliation response must match the reference and plan.
  An unchanged old plan cannot prove an unverified renewal succeeded. HTML or an
  unacknowledged verify response is not treated as successful verification.
- An unresolved payment is retained instead of overwritten. A user who confirms
  they did not pay can return to plan selection while the old reference remains
  saved on the device. A received receipt or verified payment cannot be deferred.
  History writes finish durably before releasing the active slot. Late receipts
  for older references update their own history entry, preserving a newer order.
  Recovery writes are serialized per account and cannot downgrade verified proof.
- Restore **Start 15 Days Free Trial** with Autopay terms and retain **Buy Now**.
  Remaining registration-trial days count toward the trial deadline. Review the
  actual recurring amount, authorization amount and first debit date in Razorpay.
- Add explicit Autopay cancellation. A known existing mandate blocks a separate
  Buy Now purchase until cancellation is confirmed; current access is retained.
  New cancellation/reconciliation functions require the new backend routes.
- The confirmation body scrolls within a bounded card; Buy Now and Trial remain
  in a fixed footer. A saved checkout no longer intercepts opening this popup.
  Closing payment or leaving plans returns an existing customer to Home instead
  of forcing payment again or logging them out. Registration gating is retained.
- Android 10 reel QA reproduced a Media3/R8 `LogSessionId` class-loading crash.
  Release rules now preserve transformer API boundaries while keeping the rest
  of the app optimized. QA-only rules retain the symbols called by native tests.

## Server integration

`server/mobile-membership` is now version 1.1.0. The installer supports fresh
installation and upgrading v1.0 against the inspected API source. It preserves
existing optional profile fields and does not change website/Admin Panel UI.

- Authenticated owned-order reconciliation fetches provider payment status and
  checks full captured amount/currency before atomically activating access.
- Signature-verified raw webhooks are durably enqueued before acknowledgement.
  The worker re-fetches provider state. Unique payment receipts prevent duplicate
  activation and repeated events do not extend a membership twice.
- Trial mandate authorization grants only a bounded trial deadline. A successful
  captured recurring invoice grants its actual billing period. Failed billing
  does not extend access, old invoices cannot unlock a later unpaid period, and
  delayed events do not shorten a newer admin extension.
- Recurring prices include selected addons/coupons. A coupon's purchase use is
  counted once. Trial authorization does not generate a paid-membership receipt.
- The account's verified provider subscription is cancelled only through an
  explicit authenticated user request. Existing access expiry is preserved.

See [deployment instructions](../server/mobile-membership/README.md), including
MongoDB replica-set requirements, original Razorpay credentials, the separate
webhook secret, subscribed webhook events, worker checks and old-order migration.

## Verification

- 182 app regression tests passed, including SDK generic errors, missing callback,
  foreground recovery, receipt-less restart, storage failure, account/logout
  boundaries, bounded polling, valid/invalid signed metadata, native Buy Now and
  restored trial/subscription checkout, nonblocking Home, user-confirmed unpaid
  checkout deferral, durable history failure, late receipts and account isolation.
- 22 membership API integration tests passed using an isolated MongoDB replica
  set and fake payment/email/WhatsApp boundaries. Tests include raw-body webhook
  signatures, durable queue/replay/outage retry, order ownership, pending/captured/
  refunded amounts, trial and recurring billing boundaries, cancellation and
  protection of existing paid/admin access.
- 11 existing Apple-server tests passed. iOS JavaScript bundled successfully;
  this is not an Xcode archive, iPhone run or App Store readiness confirmation.
- Fresh and v1.0-upgrade installers applied to isolated API fixtures; all five
  affected API source files parse. Repeated dry run also succeeds.
- Android signed candidate: **54 / 1.0.53**, `com.policybhandar`. Original upload
  certificate, APK/AAB signatures, bundletool, four ABIs, 16 KB alignment, native
  symbols and 88 current bundled app source files verified after removing the
  Home notice and its hook. All 194 remaining app tests passed; the two tests
  specific to the removed Home feature were deleted.
- AAB SHA-256:
  `bf7f9a9eb0499609bdbe9155adfe24c46a29e3cde9c1fe1c71bfb28b8cf03e01`.

## Still required before claiming a live fix

The backend package is prepared and tested locally, **not deployed to the live
API**. It must be deployed and the Dashboard webhook configured for automatic
recovery when a phone returns no usable receipt at all. The existing receipt
verification path remains compatible, but a frontend-only update cannot replace
missing server reconciliation.

An Infinix X682C running Android 10 was connected. The signed v54 candidate was
installed and retained login. Follow-up QA reproduced a regression: the saved
checkout took over Home and intercepted opening plan confirmation. This is now
fixed with an optional Saved checkouts notice and a fixed action footer. The
notice was subsequently removed entirely at the user's request; the fixed
checkout action footer remains.

On the revised signed build, Home displays its Motor Insurance content despite
saved checkouts. Opening plan confirmation displays Trial and Buy Now together
without scrolling. Buy Now responds with the saved-checkout choices when an
earlier transaction needs checking. Both the old Buy Now and newer Trial setup
references remain individually accessible in the history list. The Trial setup
opened Razorpay, was exited before authorization, and its status screen closed
back to Home. Force-stop/relaunch and foreground return after more than 15 seconds
both retained Home, without a forced payment screen or loss of login. No payment
or mandate was authorized by this test; activation after a real debit remains
unverified. Screen XML and screenshots are under the payment-fixes output folder.

The final notice-removal build passed signing/source/bundle/alignment checks.
Its device update attempt failed when USB disconnected; `adb devices -l` then
returned an empty list. The final Home device recheck is pending reconnection.
Evidence for this change is under `outputs/home-payment-notice-2026-12-07/`.

All **10 native instrumentation tests passed** on the separate optimized QA app
after the Media3 and test-symbol keep fixes. These cover watermark pixels, logo
placement, photo/footer rendering, small banners, cropping/transparency, ticker
movement, portrait reel dimensions and video audio retention. The initial crash
log and final passing log are retained separately. USB authorization/connection
was intermittent; this does not establish cross-phone payment reliability.

No customer payment, real mandate authorization, invoice delivery, cross-phone
UPI test or Play upload/publication was performed.
Test the new APK on affected phones and in the configured provider environment.
Check that Play's highest uploaded versionCode is below 54 before upload. Old
paid orders without an owned ledger require an audited import; do not retry
charging such customers just to establish their status.

Logs: `outputs/payment-fixes-2026-12-07/`. Signed Android files and binary
verification: `outputs/playstore-v54/`. These generated outputs are not source.
