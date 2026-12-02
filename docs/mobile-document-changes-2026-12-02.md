# Mobile changes and verification — 2 December 2026

Source brief: `Policy_Bhandar_Developer_Changes_Hinglish (1).docx`.
User explicitly excluded website and Admin Panel UI changes, and requested
code/build tests now with physical phone checks later.

| Brief point | Implementation | Verification / remaining dependency |
| --- | --- | --- |
| 01 Admin list/search/trial dashboard | Excluded as requested | No Admin Panel UI edits |
| 02 LIC-free registration | LIC input, required validation and submitted field removed; optional legacy profile value retained | Agent and Leader, duplicate submits, authoritative trial vs missing trial tested; inspected upstream User schema has no required LIC field |
| 03 Automatic 15-day trial | Bounded server-issued trial parsing, expiry prompt, download limits and registration routing; no locally fabricated entitlement | Isolated backend tests cover single grant, cutoff, verification, old/paid accounts, expiry and quota races. **API package must be deployed/configured before live users get new trials.** |
| 03 Paid activation and confirmation | Existing Android Razorpay/return recovery retained; prepared backend owned-order, captured-payment verification, atomic activation/receipt, replay protection, coupon count and email outbox | Pending/failed/cross-account/invalid payment tests; same-plan renewal and duplicate payment tests. **Backend deployment, provider credentials, verified email sender and legal seller details still required.** PDF is a payment receipt, not a configured GST tax invoice. WhatsApp stays off without real consent and approved template/adapter. |
| 04 Category editor parity | MediaViewer opens the same RecipientSheet editor used by Home | Health, Life, Motor, Non-Motor, Mutual Fund and mixed brochure folders tested; real PDFs keep their file action |
| 05 Browser redirect | Banner/reel header action now says Edit Banner/Edit Reel and opens the editor inside the app | Screen handler tests confirm no external link call for posters; PDF external-open remains intentional |
| 06 App analytics and reporting access | Pending company Firebase/store account setup | No Firebase project/config or reporting connector found. Company email/project ID unknown. No account grants or live analytics claimed; no website analytics changes |
| 07 Personal watermark | Name/mobile autofill; position/size/color/opacity; poster static, reel static/ticker; independent footer; Android native export and generated MP4 preview | Controls, payload/cache and geometry tests pass. Bottom 20% reserved for source disclaimer band. Pixel/ticker device tests compile but await physical execution. Custom online link/iOS rendering requires backend renderer v2 acknowledgement; old renderers produce a clear error instead of silently ignoring settings |

## Automated checks

- App suite: 167 tests passed, including existing content loading/cache, profile
  persistence, payment return, Play routes, iOS billing isolation and media tests.
- New membership API package: 10 isolated MongoDB replica-set integration tests
  passed. Payment provider, SMTP and WhatsApp boundaries use fake transports;
  no customer account, live payment or message is changed by tests.
- Existing Apple server suite: 11 tests passed.
- Android release unit task: 2 watermark geometry tests passed; native Kotlin
  compiled. Android instrumentation Kotlin compiled successfully; 10 device
  export/crop/ticker/pixel tests are available, **not executed this turn**.
- iOS production JavaScript bundle generated. This is not an Xcode archive,
  simulator run or App Store validation.
- Backend installer applied to an isolated checkout of API commit
  `615f0fd2e9b55a27a72581f36220b112f87c1401`; all 5 changed backend files pass
  Node syntax checks. Website/Admin Panel UI files untouched.
- Public API smoke checks: categories, plans and a one-item material-list request
  returned HTTP 200 / valid success JSON in approximately 2.66s, 1.63s and 1.84s
  from this laptop. These are current samples, not a latency guarantee or proof
  of authenticated trial/payment/email behavior.

## Android candidate

- Application ID `com.policybhandar`, versionCode **53**, versionName **1.0.52**.
- Signed AAB: `outputs/playstore-v53/policybhandar-v53-1.0.52-playstore.aab`.
- Test-install APK: `outputs/playstore-v53/policybhandar-v53-1.0.52-release.apk`.
- Original upload certificate verified. APK/AAB signatures, four ABIs,
  16 KB alignment, bundletool validation, matching APK/AAB JavaScript bytecode,
  native symbols and 85 bundled app source files passed verification.
- AAB SHA-256:
  `42e221b97b6c19487e669ae7de3a2b5acc037918df35261060aa266f6e2aff74`.
- Physical testing, Play Console upload and publication are pending. The new
  trial/receipt automation and advanced online renderer do not become live just
  by uploading this AAB.

See [backend installation and limitations](../server/mobile-membership/README.md).
API deployment and custom online watermark rendering are separate from installing
an Android update. Store submission/publication and a paid production transaction
have not been performed.

## Phone checks before production rollout

1. Existing account: profile values, cropped photo/logo and admin-activated plan
   survive restart; no registration trial is added to old accounts.
2. Staging eligible new account: register without LIC, confirm real server trial,
   reopen and test expiry using a staging clock/fixture rather than altering a
   customer's live membership.
3. Open each of the five categories and a nested folder. Edit, move app logo,
   set personal text/color/opacity/position, inspect generated output, save and
   share the exact poster/reel file. Check audio, portrait framing, ticker and
   disclaimer readability. Do not send messages to contacts during QA.
4. Payment test environment: native Razorpay opens, cancellation/retry is safe,
   pending capture remains pending, verified capture returns to the app with
   matching plan; invoice SMTP retry and approved consented message delivery.
5. Slow/offline connection: cached content stays visible; an unavailable response
   is not presented as confirmed empty content. Reconnect and refresh.
6. Confirm highest uploaded Play versionCode is below 53 before uploading the new
   candidate; this account state has not been checked in the Play Console.
