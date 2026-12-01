# App Store listing worksheet — review current setup before use

This older worksheet contains draft listing fields and historical account setup.
Recheck every value, screenshot, public URL and privacy answer against the actual
build. Current payment setup and remaining release requirements are linked below.

## Current iOS payment status (2 December 2026)

The iOS subscription and legacy payment routes now use Apple In-App Purchase.
Purchase entry points remain available; Razorpay is excluded from iOS native
linking. Android continues to use its existing Razorpay flow. The Apple backend
adapter is source code in this repository, **not deployed to the live API**.
Products are not yet created and no native iOS purchase test has been performed.

Follow [Apple billing release setup](ios-apple-billing-release.md) before using
this older listing worksheet. A new archive is deliberately blocked until the
recorded release prerequisites are complete. Approval is decided by App Review.

## 1. Apple Developer Program — your action

You're already mid-flow on this (registering the App ID in the
screenshot). Continue there:

- **Bundle ID to register:** `com.policybhandar` (Explicit, not Wildcard)
  — this must exactly match `PRODUCT_BUNDLE_IDENTIFIER` in
  `ios/PolicyBhandar.xcodeproj/project.pbxproj`, which is already set to
  this value.
- **Description field:** `PolicyBhandar` (already filled in your
  screenshot — fine as-is).
- **Capabilities:** enable In-App Purchase for `com.policybhandar`. Do not enable
  unrelated capabilities without an implemented use case. Install pods on a Mac
  to update the native lockfile before making the new archive.

## 2. App Store Connect — app record

**My Apps → + → New App**, then:

| Field | Value |
|---|---|
| Platform | iOS |
| Name | `PolicyBhandar` |
| Primary language | English (India) — or English (U.S.) if not offered |
| Bundle ID | `com.policybhandar` (select the one you just registered) |
| SKU | `policybhandar-ios-001` |

## 3. Xcode signing — done

`DEVELOPMENT_TEAM = BZK2LA2C57` (the "Prashant Jha" team from your Apple
Developer screenshot) is now set in `project.pbxproj` — Xcode wrote this
when the project was open with your account signed in. Double-check in
**Signing & Capabilities** that **Automatically manage signing** is
checked and the Team dropdown shows your account; if so, Xcode will
create the certificate/provisioning profile automatically on first
Archive, no further action needed here.

### iPhone-only (iPad support dropped)

`TARGETED_DEVICE_FAMILY` changed from `"1,2"` (iPhone+iPad) to `1`
(iPhone-only) in the project. Removed the now-orphaned
`UISupportedInterfaceOrientations~ipad` key from `Info.plist` to match —
keeping it around with iPad support off is just confusing dead config.
Net effect: you no longer need iPad screenshots for §9, and the App Store
listing will only offer this app on iPhone. If dropping iPad wasn't
intentional, this is easy to revert — just say so.

## 4. Store listing copy — ready to paste

### App Name (30 char max)
```
PolicyBhandar
```

### Subtitle (30 char max)
```
Insurance Advisor Business Hub
```

### Promotional text (170 char max — editable without a new build)
```
Marketing content, digital visiting cards, prospect tracking, and training — everything an insurance advisor needs, in one app. New content added regularly.
```

### Description (4000 char max)
```
PolicyBhandar is India's complete business builder app for insurance advisors, mutual fund advisors, insurance leaders, agency managers, trainers, and business builders.

Whether your goal is to generate more business, recruit more advisors, improve your digital presence, or become a recognized industry expert, PolicyBhandar gives you the right knowledge, tools, and content in one place.

WHAT YOU GET
• Ready-to-use marketing materials, banners, and presentations organized by category
• WhatsApp-ready marketing content you can share in one tap
• A visiting-card scanner that auto-fills prospect names and numbers from a photo
• Prospect and client management, with reminders for renewals and follow-ups
• A premium calendar to track policy due dates
• Digital business cards to share your profile professionally
• Training resources and updated product knowledge
• A personal profile you control, with your own branding on shared content

BUILT FOR
Insurance advisors, mutual fund advisors, insurance leaders, agency managers, trainers, and anyone building an insurance or financial services business.

PolicyBhandar is designed to bridge the gap between traditional selling and modern digital business building — structured, mobile-first resources that save time, improve productivity, and help you grow.

Some features require an active subscription. Subscription plans, pricing, and validity are shown in the app.

Support: info@policybhandar.in
```

### Keywords (100 char max, comma-separated)
```
insurance,advisor,LIC,agent,policy,mutual fund,CRM,recruitment,training,marketing,digital card
```

### Category
- Primary: **Business**
- Secondary: **Finance**

### Copyright (App Information page, required to submit)
```
2026 Policy Bhandar
```
Matches the live site's footer exactly (`© 2026 Policy Bhandar. All
rights reserved.`) — App Store Connect adds the `©` itself, don't type it.
Just the year + legal/brand name, no "All rights reserved" suffix needed.

### Content Rights (App Information page, required to submit)
Asks whether your app contains, shows, or accesses **third-party**
content you don't own the rights to. This is a business/legal call, not
something derivable from the code — I can't answer it for you:
- If every marketing banner/template/image in the app was created for or
  licensed to Policy Bhandar (including any insurer logos/brand names
  shown in the marketing materials, if those partnerships are real and
  authorized) → answer **"No, it does not contain, show, or access
  third-party content."**
- If any of that content is stock photography without a proper license,
  or another company's branding used without permission → answer **"Yes"**
  and Apple will ask you to confirm you have the rights to display it.
Get this right — it's a legal representation to Apple, not a formality.

### Age rating
Answer "None" to every content question (violence, mature/suggestive
content, gambling, horror, drugs) — this is a B2B business tool with no
such content. Note the app does let advisors enter their own clients'
contact details ("User Generated Content" in Apple's sense is more about
public UGC like comments/forums — this isn't that, but flag "no" to UGC
questions since there's no public posting/sharing between strangers).
Expected result: **4+**.

### Support URL (required)
```
https://www.policybhandar.com/
```
There's no dedicated `/contact-us` route (it redirects to home) — the
homepage itself has a **Support & FAQs** section, a "Contact Support"
button, and a contact form, which satisfies Apple's requirement that the
Support URL let a user actually get help. If you'd rather have a URL that
scrolls straight to that section, use `https://www.policybhandar.com/#faq`
(confirmed working).

### Marketing URL (optional)
```
https://www.policybhandar.com/
```

### Privacy Policy URL (required) — verified live
```
https://www.policybhandar.com/privacy-policy
```
Confirmed this is already live and real (not a placeholder) — it explicitly
covers the "Policy Bhandar iOS App and Website" and mentions Apple's App
Tracking Transparency framework. One thing to reconcile before submitting:
this app's current codebase has no analytics/ad-tracking SDK, so the ATT
mention is just generic boilerplate — don't let it push you into answering
the App Privacy questionnaire's "used to track you" questions as "Yes"
when nothing in the app actually does IDFA-based tracking today (see §6).

### Terms of Use / EULA URL — verified live, already Apple-formatted
```
https://www.policybhandar.com/terms-and-conditions
```
This page is already written as an Apple Standard EULA (explicitly names
Apple as a third-party beneficiary, disclaims Apple's warranty/support
obligations, etc.) — someone clearly prepared this with iOS submission in
mind already. You can paste this into App Store Connect's **App
Information → License Agreement → Custom License Agreement** field, and/or
just link it from your description.

### Note: Refund Policy link is currently broken
The footer's "Refund Policy" link (`href="#"`) doesn't go anywhere yet —
not required by Apple as a distinct field, but worth fixing on the
website since the footer promises it. Not a submission blocker.

### (Fallback) Self-hosted legal pages
`legal/privacy-policy.html`, `terms.html`, `support.html` were drafted
earlier in this repo as a backup, in case `policybhandar.com` URLs above
aren't your final answer — they're no longer needed now that the real
site has better versions live, but they're harmless to leave in the repo.

## 6. App Privacy questionnaire

Use the current [privacy and submission handoff](ios-apple-billing-release.md#privacy-and-review-information),
not historical answers. The app uploads profile information and photos, contact
inquiries and saved client records, and the Apple adapter stores account-bound
purchase history. `PrivacyInfo.xcprivacy` now declares those known categories as
linked to the account for app functionality, with no cross-app tracking.

Apple handles card/bank details for iOS IAP; this does not remove the need to
declare **Purchase History**. Distinguish uploaded client/profile text from the
on-device camera image used for scanning. Confirm actual server collection,
retention, all SDK privacy reports, the public policy and App Store Connect
labels together before submission. The release readiness record leaves privacy
review incomplete until the owner has checked them.

## 7. Archive & upload

See `docs/versioning-releases.md` for the full walkthrough:
bump `MARKETING_VERSION`/`CURRENT_PROJECT_VERSION` → select "Any iOS
Device (arm64)" → **Product → Archive** → Organizer → **Distribute App →
App Store Connect → Upload**.

### Export compliance — done, won't ask again

`Info.plist` now has `ITSAppUsesNonExemptEncryption = false`. Verified in
code before setting this: no crypto library anywhere in `package.json`, no
hand-rolled encryption/cipher code in `src/`, and the app's only network
traffic is standard `https://` calls (`api2.primeimpact.in`) through React
Native's normal networking, which rides on iOS's built-in `URLSession`/TLS.
The app doesn't implement or bundle any encryption algorithm itself, so it
qualifies for the standard HTTPS-only export compliance exemption. With
this key set, Xcode/App Store Connect will skip the encryption
questionnaire on every future upload instead of asking each time.

If you ever add a crypto library, client-side hashing, or anything beyond
plain HTTPS, revisit this — the exemption stops applying and the key needs
to change.

## 8. App icon — done

The iOS app had no icon at all (the asset catalog slots existed but no
image files were wired in — it would have shown a blank icon). Fixed:
`ios/PolicyBhandar/Images.xcassets/AppIcon.appiconset/AppIcon-1024.png` is
now a crisp 1024×1024, RGB (no alpha — Apple rejects icons with
transparency), redrawn at full resolution from the same design as the
Android launcher icon (red `#BF392B` background, white circle, "PB"
monogram) rather than upscaled from Android's small PNG, so it stays sharp
at every size. Wired up using Xcode's modern "single size" App Icon format
— `Contents.json` now just points at that one 1024 image and Xcode derives
every smaller size automatically at build time; no need to hand-generate
the old 9-file icon set.

Check it yourself: in Simulator, `Cmd+Shift+H` to go to the home screen
and look for the PolicyBhandar icon (I can't script this myself — Simulator
keystroke automation needs a macOS Accessibility permission I'm not going
to request on your behalf).

If you'd rather use the full marketing-lockup logo
(`src/assets/images/policybhandar_logo.png` — wings/flame/book emblem with
"PolicyBhandaar" text underneath) instead of the "PB" monogram, say so —
but note Apple's Human Interface Guidelines specifically discourage text in
app icons because it becomes illegible at small sizes (the 60pt icon on a
phone home screen, or the ~20pt icon in Settings/Spotlight) — the monogram
is the safer, more standard choice, which is presumably why the Android
launcher already uses it instead of the full lockup.

## 9. Screenshots

### Required sizes (as of this writing)
- **6.9" display** (iPhone 17 Pro Max / 16 Pro Max class) — **required**, 1320×2868px portrait
- **iPad** — not needed. `TARGETED_DEVICE_FAMILY` is now iPhone-only (§3),
  so skip iPad screenshots entirely.
- Apple auto-scales your largest uploaded size down to cover older/smaller
  device families in the listing — you don't need to shoot every size by
  hand, just the largest required one per family.
- Format: PNG or JPEG, RGB (no alpha channel), exact pixel dimensions
  above, portrait orientation, up to 10 images per size.

**Double-check the simulator device before capturing anything.** Plain
"iPhone 17" (no "Pro Max") outputs 1206×2622 screenshots, not the required
1320×2868. This isn't hypothetical: a batch
of otherwise-good screenshots taken during this project on plain "iPhone
17" had to be set aside for exactly this reason (kept locally at
`store-assets/screenshots/iphone-17-1206x2622-reference/` as content/
framing reference, not for upload). Verify with `sips -g pixelWidth -g
pixelHeight yourfile.png` before trusting any batch.

### Before you shoot: clean up what's visible

1. **Log in with a populated demo account first.** Empty states
   (no materials, no clients, no due dates) read as a broken/unfinished
   app to anyone browsing the App Store. Use the same demo account you'll
   give App Review (§10).
2. **Set a clean status bar.** Simulator shows your Mac's real time/battery
   by default, which looks inconsistent across screenshots taken minutes
   apart. Override it to Apple's standard marketing status bar before
   capturing:
   ```bash
   xcrun simctl status_bar booted override \
     --time "9:41" --dataNetwork wifi --wifiMode active --wifiBars 3 \
     --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100
   ```
   `9:41` is Apple's own marketing-screenshot convention (it's the time in
   basically every Apple keynote screenshot) — using it isn't required, but
   it signals you know what you're doing and keeps every screenshot's
   status bar identical.
3. **Don't ship the dev banner.** Every screenshot taken so far in this
   session shows a yellow "Open debugger to view warnings" banner at the
   bottom — that's Metro's debug-mode LogBox indicator and must not appear
   in App Store screenshots. Either dismiss it (tap the ✕ before each
   screenshot) or, better, build in **Release** configuration for the
   screenshot pass so dev-only UI doesn't render at all:
   ```bash
   npx react-native run-ios --simulator "iPhone 17 Pro Max" --mode Release
   ```

### Capture

```bash
xcrun simctl boot "iPhone 17 Pro Max"
npx react-native run-ios --simulator "iPhone 17 Pro Max" --mode Release
xcrun simctl status_bar booted override --time "9:41" --dataNetwork wifi --wifiMode active --wifiBars 3 --cellularMode active --cellularBars 4 --batteryState charged --batteryLevel 100

# log in, navigate to each screen, then:
xcrun simctl io booted screenshot ~/Desktop/01-home.png
xcrun simctl io booted screenshot ~/Desktop/02-materials.png
xcrun simctl io booted screenshot ~/Desktop/03-scan.png
xcrun simctl io booted screenshot ~/Desktop/04-clients.png
xcrun simctl io booted screenshot ~/Desktop/05-profile.png
```

Suggested 5 screens (in this order, tells a story a browsing user can
follow at a glance): Home/dashboard → material browsing → visiting-card
scan → prospect/client management → profile/digital card.

### Optional polish
Plain device screenshots (exactly what the commands above produce) are
fully accepted by Apple and are literally what Apple's own guidelines
recommend leading with — you do **not** need device-frame mockups or
marketing text overlays. If you want them anyway for a more "designed"
look, that's a separate design pass (e.g. Figma/Canva templates) — say the
word and I can help with layout, but it's not required for submission.

## 10. Demo account for review

Apple's reviewer needs to log in. In App Store Connect's **App Review
Information** section, provide a working mobile number + credentials for
an account with real (or realistic seeded) content visible — an empty
account reads as a broken app to a reviewer who has no context.

## 11. Submit

**Add for Review → Submit to App Review**, only once:
- ✅ The build is attached and finished processing
- ✅ Privacy Policy URL and Support URL are live (test them yourself in an
  incognito window first)
- ✅ App Privacy questionnaire is filled in
- ✅ Demo account credentials are provided
- ✅ The Guideline 3.1.1 payment question above is resolved one way or another

Typical review turnaround: 24–48 hours.
