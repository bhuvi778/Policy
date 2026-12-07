# Mobile content filters — 7 December 2026

## Reference and behavior

The authenticated library at https://www.policybhandar.com/category/all and its
Agent / General Insurance / Motor Insurance / School Bus section were inspected.
The website separates Banner, Reel/Video, AI Reels, PDF/Brochure and PPT, with
language, text search and category-specific tags such as Ai and Special.
The website and Admin Panel were read for reference; their code was not changed.

Mobile changes:

- Home has Search & Filters for the current nested category scope. Format
  shortcuts open the same library; AI Reels is separate from ordinary reels.
- View All and menu content share search, format, language, tag, count and reset
  controls. Search results use the same facets; selecting a content facet hides
  app-tool shortcuts. Training adds search and module selection while preserving
  existing membership checks.
- Scoped results use the website API's categoryId/subcategoryId/type/language/
  tag/search parameters, with 60-item pages and additional results on scrolling
  or Load more. Empty formats are still selectable to find uncached content.
- Existing content is filtered immediately while matching server results load.
  Network errors retain saved matches. Manual retry bypasses the public GET
  failure cache. Initial search is debounced; an empty list cannot bypass it.
- Responses from older queries or sessions are ignored. Server material records
  retain the existing role normalization. Preview thumbnails never override an
  authoritative PDF/PPT/AI media type, and unknown language is not guessed.
- Hindi search retains Devanagari letters and vowel marks. Bilingual (`Both`)
  records match either Hindi or English. Internal seed tags are excluded from
  the filter choices.

## Verification

- 196 app tests passed, including 14 filter tests for combined facets, Hindi,
  media classification, nested scope, pagination, cached partial updates, retry,
  out-of-order responses, rendering and protected training access.
- A live public API read for the School Bus section with Reel + Special + Hindi
  returned matching Hindi Reel records and correct pagination metadata.
- Signed Android candidate: versionCode 54 / versionName 1.0.53,
  `com.policybhandar`. Original upload certificate, APK/AAB signatures,
  bundletool validation, four ABIs, 16 KB alignment, native symbols and 88
  current bundled source files passed verification. APK/AAB JavaScript matches.
- AAB SHA-256:
  `bf7f9a9eb0499609bdbe9155adfe24c46a29e3cde9c1fe1c71bfb28b8cf03e01`.
- On the connected Infinix X682C / Android 10, Home's filter entry opened the
  complete modal. AI Reels + Hindi + Ai returned 10 matching items. Searching
  School with that tag correctly returned zero: School AI records have no Ai
  tag. Removing the tag returned four matching School records. Clear all
  restored the unfiltered library (423 cached results), and Back returned Home.
- Training's module and text filters narrowed to the Star category while
  retaining the existing plan lock. No upgrade or payment was authorized.
- The final bilingual candidate was installed with `adb install -r` successfully
  and retained login. A force-stop/relaunch returned to Home with scoped content.
  AI Reels + Hindi returned the first 60 matching records. Clear all removed
  both facets and loaded the first unfiltered page; more records remain paged.
  Training module selection narrowed to one category, and Clear restored all
  four categories with their locks. The temporary USB stay-awake setting was
  restored to its original value of zero, and the app was left on Home.

This is local build/device verification; no Play upload or publication was
performed. Check that Play's highest uploaded versionCode is below 54 before
upload. An iOS native build was not run.

Subsequent Home cleanup removed the saved-payment notice and its hook. The
current build retains these filter changes; 194 remaining tests pass after
removing the two obsolete notice tests. Its device reinstall was interrupted
by USB disconnection, so the device observations above refer to the preceding
filter build. See `docs/payment-recovery-2026-12-07.md` for the current status.

Artifacts and evidence: `outputs/content-filters-2026-12-07/`.
The separate payment backend/webhook deployment remains outside this UI change.
