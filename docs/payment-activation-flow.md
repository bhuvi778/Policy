# Payment and membership activation

## Checkout and return

Membership plans, Buy Now, Upgrade and card booking remain available. Both
Android distribution channels and the shared iOS JavaScript code retain the
purchase routes. The `play` native constant no longer disables purchasing.
Version 49 supersedes the access-only v48 build; version 50 adds rejected-session recovery.

The official react-native-razorpay 3.0.0 SDK opens the backend-created order or
subscription. Its receipt is validated against that checkout and sent to the
existing authenticated verification endpoint. A fresh profile matching the
selected plan then confirms access. A URL or client callback alone does not
prove payment success. Confirmed payments show Payment successful and Continue
returns to Home, or registration onboarding.

On timeout, the screen says confirmation pending and asks the user to check
status before paying again. The minimal receipt and selected-plan context are
stored per account on device, without authentication tokens or customer prefill.
After reopening Membership Plan, Check payment status resumes that receipt
without reopening Razorpay or creating a second order. A fresh profile is read
before repeating verification, since the inspected backend does not provide an
idempotent payment ledger. An unchanged old plan does not prove that a renewal
was committed. Device storage failure does not block submitting verification.

## Inspected backend contract

Read-only source inspection: Policy_bhandar backend commit
9f2049b7735007b6aeb10d66856edba31971da93. This is source evidence, not proof
that the deployed server has the same version.

- POST /api/payments/create-order returns {success, data: order, key}, with
  order.id = order_..., amount in paise and currency. It does not return a Play
  Store URL. The app prioritizes this native checkout over any generic URL.
- POST /api/payments/create-subscription returns the same envelope with a sub_ ID.
- POST /api/payments/verify and verify-subscription receive the matching Razorpay
  reference, payment ID, signature, planId, selectedCategories, selectedAddons and
  couponCode. The backend validates HMAC and writes the user's activePlan and
  planExpiryDate. Subscription verification also sets subscriptionStatus.
- GET /api/auth/me populates activePlan. Admin assignment updates that field and
  expiry. Explicit activePlan=null revokes access even if a stale top-level
  subscriptionStatus says active. A cancelled recurring mandate does not revoke
  an independently paid unexpired activePlan.

A secure hosted URL remains a compatibility fallback if the backend supplies no
native order. WebView intercepts store URLs and intent browser fallbacks; only
supported installed UPI app schemes open externally. Hosted checkout requires
server callback/webhook processing and a fresh authenticated access check.

## Rejected-session recovery and device diagnosis (2026-12-01)

The connected moto g96 5G had the Play-installed v47 / 1.0.46 app, installed by
com.android.vending. Its profile request logged Not authorized to access this
route. The legacy checkout catch hides every exception behind Online checkout
is not available right now and a WhatsApp request message. This made rejected
login credentials look like a Razorpay outage. The exact generic message was
removed in commit f6da651 and is absent from the signed v49 APK.

Version 50 invalidates the current session on an authenticated profile/order/
verification HTTP 401 and shows a clear sign-in notice. It does not expire a
session for a timeout, 403 or server 5xx error. A profile cache without a token
cannot restore a signed-in app. Session epochs prevent a late old 401 from
signing out a newer login. New sign-ins wait for old auth-storage cleanup;
account-scoped pending payment receipts and profile edits are retained.

Physical QA used a separate debug app with the Razorpay 3.0.0 native module and
current JavaScript. Its authorized Health Agent order opened native Razorpay
checkout showing INR 3,539 and the Google Pay option. Checkout was cancelled
with Yes, exit, and returned to the app's retry/status screen. The Pay button
was not pressed; no charge, paid receipt verification or membership activation
was tested. The old Play-installed app was not replaced or uninstalled; its
app-signing certificate differs from the local upload certificate. After the user re-logged into the original app, its legacy generic popup was
reproduced again. The original order exception remains hidden; the earlier
profile 401 is confirmed but is not proof that every popup has that cause. The
user then logged into QA with the same affected account: native checkout again
opened for INR 3,539 and cancelled back to the app. Evidence is recorded under
outputs/payment-diagnosis-2026-12-01/diagnosis.json.

## Limits requiring server or transaction verification

No money movement or admin mutation was performed. The inspected backend has no
payment ledger/webhook and no backend changes were deployed. Full recovery when
the app is killed before the native receipt callback requires backend payment
reconciliation. Re-verification must be made idempotent on the server for strict
once-only processing; the client fresh-profile check reduces repeated writes
but cannot provide that server guarantee. Verify server-side ownership, amount,
plan and selected permissions against the originally created order before
production charging; the inspected source primarily checks receipt HMAC.

Plans use real API records only. A failed plan refresh retains previously loaded
real records and shows the error; first-load failure does not invent purchasable
plan IDs/prices. Inactive membership refresh runs on focus, foreground return
and every 15 seconds while visible. Personal profile edits cannot block it.

## Build and validation

Rebuild native apps; a JavaScript-only update cannot add the SDK. Android v50
includes all four ABIs and the original upload signature. On macOS run pod
install inside ios, then archive; no iOS native archive was produced on Windows.
Run node --test --test-concurrency=2 tests/*.test.cjs. Fixture tests cover native
receipt verification, cancellation, timeout recovery, account isolation, admin
activation/revocation, old-plan mismatch and purchase-route availability.

Use an authorized test account and a physical device to verify successful UPI
return, cancellation and delayed activation before production rollout. Payment
routing fixes do not establish store billing eligibility or guarantee approval.

Official integration guidance:
https://github.com/razorpay/react-native-razorpay
https://razorpay.com/docs/payments/payment-gateway/callback-url/
