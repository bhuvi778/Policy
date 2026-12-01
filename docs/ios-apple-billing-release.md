# iOS Apple billing release — build 5 candidate

Status on 2 December 2026: source implementation and local automated tests only.
**Do not submit this checkout yet.** Apple products do not exist, the adapter has
not been deployed to the live API, and Mac/iPhone StoreKit testing is unavailable.
No App Store approval, archive, TestFlight upload or real payment is claimed.

## What changed

- iOS Membership Plans and the old PaymentWebView route resolve to
  `AppleMembershipScreen`. Buy Now remains available and uses StoreKit through
  react-native-iap 17.6.1; Restore Purchases and Apple subscription management are
  present. There is no iOS Razorpay, WhatsApp-payment or Play Store fallback.
- iOS native autolinking excludes Razorpay. Android excludes Apple IAP/Nitro and
  keeps its existing Razorpay checkout. These changes do not publish an Android
  update or modify the already generated v50 AAB.
- Price, subscription period and product title come from Apple's localized
  product metadata. Backend plan prices, coupons and invented trial offers are
  not used for iOS purchases. Each Apple product has fixed, disclosed categories.
- Only server-verified Apple JWS transactions grant backend plan/category access.
  The queue is finished after durable processing. Errors leave it restorable;
  cancellation/deferred purchases never grant access. Pending receipt IDs are
  account-scoped; signed receipts and authentication tokens are not persisted by
  the Apple recovery service.
- The adapter binds the original transaction to the app account, processes
  renewal/refund notifications, handles duplicate receipts without extending
  expiry, and preserves separately assigned/admin memberships. Existing members
  can continue using their current plan; `/begin` stops duplicate cross-provider
  purchases and asks them to contact support before changing billing.
- Account deletion remains available with an Apple subscription cancellation
  notice. NFC physical-card booking now saves a contact inquiry instead of
  reporting an order that was never created. Google Review no longer fabricates
  a Place ID or a generated QR image. Card sharing correctly says it shares text.

## 1. Create actual App Store Connect products

Use app bundle ID `com.policybhandar`. Record its **numeric Apple app ID** and
create one auto-renewable subscription group. Create actual auto-renewable
subscription products, then record their exact product IDs and numeric group ID.
All membership tiers belong to the same group so Apple manages upgrades and
downgrades instead of selling duplicate parallel memberships.

For each product choose its duration, storefront availability, localized name,
description, price, review screenshot and subscription level. Agree to Apple's
paid-app contract and complete banking/tax setup. Submit the first subscriptions
with the app version. Do not invent product IDs in code or advertise a free trial
unless that offer has actually been configured and tested in App Store Connect.

Map each actual SKU to one existing backend Plan ID and the exact category IDs it
unlocks. Category count must match `Plan.categoryCount`; IDs must exist in
Category/Subcategory. Keep retired products in the mapping with
`availableForSale: false` so historical purchases can still be restored. Do not
delete their backend Plan records. Current implementation uses fixed category
sets displayed before purchase; arbitrary category changes are not offered.

## 2. Integrate and deploy the backend adapter

This repository contains a drop-in CommonJS package in `server/apple-iap`.
It is **not** part of the mobile bundle and is **not yet in the deployed backend**.
The inspected backend repository is `prashant272/Policy_bhandar`, revision
`615f0fd2e9b55a27a72581f36220b112f87c1401`. Recheck that revision before applying
these edits. No SSH/deployment credentials were supplied.

1. Copy `server/apple-iap` to `backend/apple-iap`, excluding `node_modules` and
   tests if not needed at runtime. Run `npm ci --omit=dev --prefix apple-iap`
   from the backend directory on Node 20.19 or newer. Keep the package lockfile.
2. In `backend/models/User.js`, immediately **before**
   `module.exports = mongoose.model('User', UserSchema);`, add:

   ```js
   require('../apple-iap/user-schema.cjs')(UserSchema, mongoose);
   ```

   The field must exist before the User model is compiled. Do not alter the
   existing authentication, admin assignment or Razorpay handlers.
3. In `backend/server.js`, after the existing `/api/payments` router and before
   the fallback error handler, mount:

   ```js
   app.use('/api/payments/apple', require('./apple-iap')({
     mongoose: require('mongoose'),
     User: require('./models/User'),
     Plan: require('./models/Plan'),
     Category: require('./models/Category'),
     Subcategory: require('./models/Subcategory'),
     protect: require('./middlewares/auth').protect,
   }));
   ```

4. Copy `catalog.example.json` to a private deployment configuration file. Set
   `enabled: true`, the real numeric `appAppleId`, group ID and product mapping.
   Each `products` entry is `{ productId, planId, categoryIds: [...],
   availableForSale: true }`. Use real values, not placeholders. Set
   `APPLE_IAP_CONFIG` to the **absolute path** of that file. Restart the server
   after a configuration change; validated configuration is cached per process.
5. `sandboxUserIds` must contain the app User IDs for your Sandbox testers and
   the review demo account. Sandbox transactions are rejected for other users.
   TestFlight uses Sandbox billing; use the designated app account for its paid
   flow. A new unlisted app account can register and use free features but cannot
   obtain production access through a free Sandbox transaction.
6. Create Mongo indexes for AppleBillingAccount (unique accountToken),
   AppleSubscriptionOwner and ApplePurchaseLedger before serving traffic. Their
   `_id` values provide transaction/original-transaction uniqueness. Use the
   deployed model's `createIndexes()` during the migration if production
   `autoIndex` is disabled. Back up the database first and verify on staging.

Endpoints:

| Endpoint | Authentication | Purpose |
|---|---|---|
| GET `/api/payments/apple/catalog` | Existing app bearer auth | Account UUID and mapped products |
| POST `/api/payments/apple/begin` | Existing app bearer auth | Confirm product and account before Apple sheet |
| POST `/api/payments/apple/verify` | Existing app bearer auth | Verify `{ signedTransactionInfo }`, persist receipt, update access |
| POST `/api/payments/apple/notifications` | Apple signed JWS | Verify `{ signedPayload }`, process renewals/refunds |

Configure **App Store Server Notifications V2**, for both Production and Sandbox,
to `https://<actual-api-host>/api/payments/apple/notifications`. Keep the existing
API hostname from the app configuration. Do not put bearer credentials in that
public webhook URL. The notification and nested transaction signatures are
verified with Apple's official server library and Apple root certificates.

Root certificate provenance and fingerprints are in
`server/apple-iap/certificates/README.md`. Untrusted JWT decoding only selects the
Production/Sandbox verifier; it never grants access. Missing configuration is a
503, and forged signatures are rejected before ledger or entitlement updates.
Do not log signed transactions or customer data. Keep ledger/ownership retention
and account deletion policy consistent with the published privacy policy.

Renewal/refund handling relies on verified notifications. Monitor delivery and
retries and reconcile missed events using App Store Server API operationally;
this package does not include a scheduled reconciliation worker or private
Apple API credentials. Do not mark refund/renewal tests complete without proving
delivery on the deployed environment. Billing grace-period extensions are not
implemented: access currently ends at the signed transaction's expiry date.

## 3. Build and test on a Mac

On the Mac, install JS dependencies with `npm ci`, run `pod install` in `ios`, and
open `ios/PolicyBhandar.xcworkspace`. Commit the actual updated `Podfile.lock`.
It must include NitroIap 17.6.1 and NitroModules and must not contain Razorpay.
The current Windows-generated source has **not** run CocoaPods or Swift/Xcode.

Confirm signing team, bundle ID and In-App Purchase capability. The project
currently proposes marketing version 1.0/build 5; use a higher build number if
App Store Connect has already received build 5 or higher.

Use a Debug development build and an Apple Sandbox tester against the deployed
adapter first. Then test the actual Release/TestFlight build on a physical iPhone.
Use two distinct app accounts to verify ownership isolation. Record results for:

- Product loading in a real storefront, localized price/period, Apple pay sheet.
- New subscription, cancellation, deferred approval and interrupted app/network.
- Restore after reinstall, expired authentication and app-account switching.
- Duplicate receipt, renewal, upgrade/downgrade, expiration and refund/revocation.
- Admin/Razorpay existing membership and an admin override after an Apple plan.
- Actual paid downloads and category/leader restrictions on the backend.
- Free registration/login, profile edit, camera/Photos permissions and deletion.
- Physical card inquiry success/failure without falsely showing an order.

No test here charges a real customer automatically. Use Sandbox; do not use a
real payment as a substitute for a configured testing environment.

## 4. Privacy and review information

The manifest now declares known uploaded categories (name, email, phone,
professional/contact text, profile photos, support inquiries, client content,
account ID, purchase history and client financial information) linked to the
account for app functionality. This replaces an inaccurate empty collected-data
array. On-device camera images that are never uploaded differ from profile
photos that are uploaded. Verify actual backend fields and retention; do not
claim “no data collected” or omit Purchase History merely because Apple handles
card/bank details. Review SDK manifests in Xcode's generated privacy report.

The owner must reconcile App Store Connect privacy labels, public privacy/terms
URLs, data retention/deletion and all SDK behavior. The code declares no
cross-app tracking; do not add tracking SDKs without revisiting that declaration.

Supply an accessible review demo account, working live APIs and truthful notes:
the app provides marketing content/tools for insurance advisors; it does not
sell insurance policies or act as an insurer. Paid iOS digital memberships use
Apple IAP; physical NFC card inquiries are separately fulfilled physical goods.
Document actual content licenses and business rights as requested by review.

The historical build-1 review requested **Guideline 2.1 information**, including a
physical-iPhone screen recording, tested device/iOS versions, setup credentials,
external services, regional behavior and content rights. Make that recording
after the new build works; do not invent credentials, device results or video
links. Recheck the current App Store Connect rejection before replying to Apple.

## 5. Release check and evidence

Run `npm test` for app regression tests and `npm ci --prefix server/apple-iap`
followed by `npm run test:apple-server` for isolated MongoDB tests. Server tests
download a local MongoDB test binary and use a temporary local database; they
do not use the live customer database or real Apple transactions.

`npm run check:ios-release` currently **must fail**. Fill
`ios/apple-billing-release.json` only with real product mappings and completed
verification results. Product statuses must be READY_TO_SUBMIT or APPROVED; the
date must be recent. The Xcode Release phase runs the same check, including the
native pod lockfile. Keep flags false while setup/testing is incomplete. These
records prevent accidental incomplete submissions; they do not guarantee Apple
approval and do not replace physical testing.

Local automated evidence: 144 app tests and 11 isolated backend tests passed.
Both production JavaScript bundles (iOS and Android) generated successfully;
React Native autolinking and Xcode project syntax were checked.
Tests validate receipt processing behavior and
forged-signature rejection; they do not prove real Sandbox purchase, native Swift
compilation, webhook delivery or production deployment.

Policy references checked for this work:

- [Apple App Review Guidelines, 3.1.1](https://developer.apple.com/app-store/review/guidelines/#in-app-purchase)
- [Apple server SignedDataVerifier](https://apple.github.io/app-store-server-library-node/classes/SignedDataVerifier.html)
- [Apple privacy manifests](https://developer.apple.com/documentation/bundleresources/describing-data-use-in-privacy-manifests)
- [Expo v56 docs required by repository instructions](https://docs.expo.dev/versions/v56.0.0/) — this checkout itself is bare React Native.

Regional external-purchase exceptions require their own eligibility and setup;
none has been assumed for this app. App Review makes the final decision.
