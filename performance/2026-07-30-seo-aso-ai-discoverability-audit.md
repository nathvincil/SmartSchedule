# Fasti SEO, ASO and AI-discoverability audit

Date: 2026-07-30
Markets: United States, Canada, India, Brazil and Spanish-speaking South America

## Executive diagnosis

Fasti does not currently look like a weak product. The strongest evidence says the product solves a real, specific problem: students use the import workflow, the class-schedule product pages are getting search visibility, and Apple Ads has already found a converting audience. The growth constraint is discoverability and accumulated trust, not a need to broaden the product into a generic planner.

The primary positioning should be:

> Fasti turns a class timetable, syllabus or work schedule into an editable calendar a student can actually use.

The current website is technically crawlable, but it is still a young site with little independent authority. Search systems have very little evidence outside Fasti-owned pages, App Store metadata and a few recent mentions. The name “Fasti” also collides with unrelated scheduling products, which makes entity recognition harder.

## What is already working

- `https://getfasti.com/robots.txt` returns `200` and allows crawling.
- `https://getfasti.com/sitemap.xml` returns `200` and lists the main public pages.
- Core pages are server-rendered HTML with unique titles, descriptions, canonicals, Open Graph metadata and visible text.
- The homepage has SoftwareApplication, WebSite, Organization and FAQ structured data.
- The strongest RespectASO opportunities are aligned with the product: `student timetable`, `school class schedule`, `study schedule planner`, `school timetable planner`, `class schedule planner`, `timetable app`, `course planner`, `weekly timetable`, `course schedule` and `import timetable`.
- Apple Ads evidence is strongest for the adjacent student-utility audience. `gradekit` is the only clear converting search theme so far, but it is not a reason to position Fasti as a grade or GPA app. It is a signal that Apple is finding students with an adjacent academic utility need.
- The recent App Store page copy and web pages already describe the most defensible differentiator: importing messy schedule sources and reviewing the proposed events before saving them.

## What is holding reach back

### 1. Too little external authority

Google, Bing and AI answer engines can crawl Fasti, but crawling is not the same as recommending it. There are few independent pages that describe, link to, or test Fasti. Competitors with more reach have accumulated app-store reviews, backlinks, directory/listicle mentions, school/community references, and years of query-level behavior.

The high-leverage work is therefore not publishing dozens of thin keyword pages. It is earning a small number of credible mentions around the exact workflow: importing a timetable, handling rotating weeks, and connecting classes with work shifts.

### 2. The entity is ambiguous

Search results contain unrelated “Fasti” scheduling products. A new product needs repeated, consistent identity signals: `Fasti: Class Schedule Planner`, the canonical domain, the App Store URL, the creator/support identity, the countries served, and the same short product description everywhere.

### 3. The site is broader than the proof

Fasti has a wide feature set: money, commute, sharing, AI planning and more. Those are valuable retention features, but the acquisition pages should lead with the one action a student can understand immediately: “import my class schedule.” Secondary features should support that story instead of competing with it.

### 4. ASO data is still too sparse for confident expansion

There are roughly dozens of installs, not enough volume to treat every non-converting Apple Ads term as a product verdict. Keep the listing aligned to timetable and class-schedule intent, then run controlled tests. Do not spend heavily on broad terms before a term or ad group has enough taps and installs to make the result meaningful.

### 5. “AI SEO” is not a separate metadata trick

Google’s official guidance says AI Overviews and AI Mode use the same foundational SEO requirements as normal Search. OpenAI says public pages can appear in ChatGPT Search when crawlers can access them, but there is no guaranteed placement. Bing is adding AI citation reporting and recommends clear, unambiguous content plus IndexNow for freshness.

`llms.txt` is useful as a compact product map for humans and tools, but it is not a substitute for indexable pages, links, citations, reviews, and a recognizable entity.

## Keyword and page strategy

### Tier 1: build and strengthen now

These match the product and the existing RespectASO evidence:

- student timetable
- class timetable app
- student schedule planner
- import class schedule
- school class schedule
- class schedule planner
- school timetable planner
- timetable app

### Tier 2: useful supporting intent

- study schedule planner
- weekly timetable
- course schedule
- college schedule planner
- syllabus to calendar
- university timetable app
- rotating class schedule
- A/B week timetable

### Tier 3: only test with evidence

- work schedule planner for students
- shift and class planner
- student calendar app
- academic planner
- schedule maker

Avoid using grade, GPA, grade tracker or study-life terms as core listing positioning. They describe adjacent demand, not Fasti’s primary promise. They can be tested in Apple Ads only when the landing experience makes the relationship clear.

### Page architecture

Keep one canonical page per intent and strengthen internal links:

1. `/import-class-schedule`: conversion page for screenshot/PDF/pasted timetable import.
2. `/class-timetable-app`: class timetable, rotating weeks, labs and tutorials.
3. `/student-schedule-planner`: whole-week planning around class, work and travel.
4. `/class-schedule-planner`: college/university planning and recurring class structure.
5. `/syllabus-to-calendar`: deadline and syllabus import.
6. `/shared-student-calendar`: friend/group coordination.

Do not create country-specific duplicates until there is genuinely localized content, a localized store listing, and demand to support each page.

## ASO plan

### Keep the listing promise narrow

- Title: keep `Fasti: Class Schedule Planner`.
- Subtitle: keep the import/timetable promise while testing a variant such as `Import Your Class Schedule` against `Import Your Class Timetable` in a controlled product-page test.
- Keyword field: preserve high-intent academic terms and avoid repeating title/subtitle words. Add only terms supported by RespectASO and Apple Ads evidence.
- Screenshots: first screenshot must show import-to-calendar outcome, not a generic dashboard. The sequence should be import, editable weekly timetable, rotating-week/term handling, syllabus deadlines, then work/commute/money.
- Use custom product pages for search themes: timetable import, student schedule planning, and working-student planning. Measure tap-through and first-time downloads separately.
- Request ratings only after a successful import or schedule creation and after the user has had time to see value. Never request on launch.

### Paid discovery

Keep Apple Ads as a measurement instrument:

- Protect the converting campaign and cap spend.
- Create separate exact-match tests for `student timetable`, `class timetable`, `class schedule planner`, `import class schedule`, and `student schedule planner`.
- Keep search match discovery low-budget and harvest only terms with a plausible product fit.
- Treat `gradekit` as an adjacent audience signal, not a reason to buy unrelated grade-tracker traffic.

## Google plan

1. Verify `getfasti.com` in Google Search Console using the domain property.
2. Submit `https://getfasti.com/sitemap.xml`.
3. Inspect and request indexing for the six Tier 1 pages after deployment.
4. Check Page Indexing for duplicates, crawled-but-not-indexed pages, redirects, and soft 404s.
5. Use the Performance report to separate branded queries from timetable/class-schedule queries.
6. Add Search Console query data to the weekly growth log; do not judge SEO from one week of volatile data.
7. Earn links from student communities, university clubs, creator tutorials, and independent app roundups that genuinely discuss schedule import.

## Bing plan

1. Verify the domain in Bing Webmaster Tools.
2. Submit the sitemap.
3. Enable IndexNow with a real key generated in Bing Webmaster Tools; never commit a placeholder key.
4. Submit changed URLs after each meaningful content release.
5. Review Bing’s AI Performance report when available to see whether Fasti is being cited in Copilot/Bing answers.

## AI-search plan

- Keep `OAI-SearchBot` allowed. The explicit rule is now present in `robots.txt`.
- Make every core page answer one natural-language question in its first screen and in visible body text.
- State what Fasti is, who it is for, what inputs it accepts, what it produces, and where to download it.
- Use consistent entity data linking the website, app and publisher through stable `@id` values.
- Publish evidence pages that an AI system can cite: import accuracy methodology, rotating-week examples, privacy/data handling, and a short changelog with dates.
- Build third-party references. AI systems are more likely to trust a product that is discussed outside its own domain.
- Do not add fake reviews, fake comparisons, keyword-stuffed FAQ blocks, or pages written only to manipulate chatbots.

## Implementation status

Completed in this pass:

- Made Googlebot, Bingbot, OAI-SearchBot and OAI-AdsBot permissions explicit while retaining the public sitemap.
- Added stable `@id` links for the homepage’s software and website entities.
- Connected the three strongest timetable pages to those canonical entities in structured data.

Still requires account-level action:

- Google Search Console verification and indexing requests.
- Bing Webmaster verification, sitemap submission and IndexNow key creation.
- App Store Connect custom product-page experiments and any localized metadata.
- Outreach and independent mentions.

## Success measures

Review weekly, but use rolling 28-day windows:

- Google/Bing impressions for Tier 1 queries.
- Non-brand product-page views and first-time downloads.
- Apple Ads tap-through and tap-to-install by exact term.
- Successful imports per install.
- D7 retention after a successful import.
- Ratings and review rate after a successful import or schedule creation.
- Number and quality of independent pages that mention or link to Fasti.
- Bing AI citations and ChatGPT referral traffic when available.

The target is not “rank for everything.” The target is to own the specific journey from “I have a timetable screenshot” to “my week is already in my calendar.”
