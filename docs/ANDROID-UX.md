# Apex Velo for Android: phone UX proposal

Status: **implemented** (five tabs, simple ride view by default, phone only, "You" plus 3-step onboarding). Sections 1–4 are the original approved UX proposal, Section 5 records the implemented design, and **Section 6 is the current structure**: where it differs from the sections above it, Section 6 is right.

The owner's brief: the look is fine, but the app is hard to use on a phone. Too much happens on each screen, finding
tabs and sections takes too much scrolling, and moving around is hard. Make it simpler and easier to browse without
making it unclear where things live. Keep the visual style.

- Mock-ups: [`docs/ux/mockups.html`](ux/mockups.html). Open it in a browser and click through. On a wide screen a
  phone frame shows with a list of screens beside it. It uses `css/style.css` and `css/fonts.css`, so it looks like the app.
- Screenshots: `docs/ux/before/` (current app), `docs/ux/after/` (mock-ups), and `docs/ux/compare-*.png` (side by side).

| Before → after | |
|---|---|
| First screen | ![](ux/compare-first-screen.png) |
| History | ![](ux/compare-history.png) |
| Settings › Health → You › Connections | ![](ux/compare-settings-health.png) |

---

## 1. Audit

**Method.** Playwright and Chromium at 393×852 (Pixel-like, touch, `isMobile`), on the built mobile web bundle
(`cd mobile && npm run build`, serving `www/`), with `?apexDemo=1` (104 synthetic rides). Settings were captured with
`mobile/tests/fake-native.js` loaded, so the Android layer is active (`.apex-native`): the Strava, Ride files, Import,
Health Connect and About sections appear, and the PC-only items are hidden. Raw numbers are in `docs/ux/before/audit.json`.

### 1.1 Measurements

| Screen | Page length (screens of 852 px) | Visible controls | Controls under 44 px |
|---|---|---|---|
| Cockpit | 4.7 | 79 | 64 |
| Workouts | **19.4** | 166 | 166 |
| Coach | 2.2 | 61 | 55 |
| Ask | 1.8 | 61 | 61 |
| Analytics (Overview panel; 6 more panels) | 3.3 | 74 | 51 |
| Calendar | 2.1 | 50 | 50 |
| History | 2.6 | 373 | 372 |

| Settings section (modal, Android build) | Content height (px) |
|---|---|
| Rider | 720 |
| Strava | 816 |
| Ride files | 363 |
| Import | 467 |
| AI engine | 1101 |
| Health (intervals.icu + Health Connect) | **2512** |
| Training guide | 1464 |
| About | 759 |

- The global header is **189 px tall on every tab** (22 % of the screen). It wraps into four rows: logo; rider picker and
  Devices; Sim and Zen; then the tab capsule.
- The tab capsule scrolls sideways. At 393 px **only Cockpit, Workouts and Coach are visible**. Ask, Analytics, Calendar and
  History are off-screen, and nothing shows they exist.
- On the first screen, **Start workout is at y = 984 px**, below the fold, under the welcome card, the smoothing pills and the gauge.
- On History, the **ride list starts at y = 1219 px**, under three import cards. The list is a wide table
  (Date / Rider / Workout …) that is cut off sideways.
- No page scrolls sideways, which is good. Only inner tables and the tab capsule do.

### 1.2 Feature and setting inventory (Android build, today)

Taps count from app launch. "Swipe" means scrolling the tab capsule sideways. "Scroll" means screens of vertical scrolling.

| Feature | Where it lives today | To reach today | Proposed home | To reach after |
|---|---|---|---|---|
| Start the planned or loaded workout | Cockpit, below the gauge | 1 tap + 1 scroll | Ride › **Start ride** | **1 tap** |
| Pick a workout from the library | Workouts tab (19 screens), then back to Cockpit | 3+ taps + up to 18 scrolls | Train › Workouts (filter chips, short list) | 3 taps (Train, Workouts, workout), 0–1 scroll |
| Describe a workout to AI | Workouts (top) and Coach "More options" | 1–2 taps | Train › Workouts › Describe a workout | 3 taps |
| Connect / pair devices | Header Devices button, a long modal (per-device repeated controls) | 1 tap + scroll | Ride › devices chip (sheet), also You › Devices | 1 tap |
| Calibrate, PowerMatch, rename, fan | Devices modal, per device (repeated 4×) | 1 tap + 1–2 scrolls | Device details (tap a device) | 2 taps |
| Simulator on/off | Header "Sim" pill | 1 tap | You › App settings › Advanced (and offered when no trainer) | 3 taps (rare) |
| Audio cues, Zen | Header icons | 1 tap | Ride screen › ⚙ (during a ride) | 2 taps while riding |
| Smoothing (1s/3s/…), ERG response | Cockpit, always visible | 0–1 scroll | Ride › ⚙ › Show all metrics | 2–3 taps (rare) |
| Today's readiness | Analytics overview card | swipe + 1 tap | Ride (top card) | **0 taps** |
| AI coach plan (week, block) | Coach tab | 1 tap | Train › Plan | 1 tap |
| Calendar | Calendar tab (off-screen) | swipe + 1 tap | Train › Plan (week strip, Month view) | 1–2 taps |
| Ask the AI | Ask tab (off-screen) | swipe + 1 tap | Train › Ask coach, plus "Ask about this ride" in ride detail | 2 taps |
| Last ride details | History (off-screen), scroll past import cards, tap a table row, modal | swipe + 2 taps + 1.5 scrolls | Ride › "Last ride" row, or History › row | **1–2 taps, 0 scroll** |
| Ride list | History table | swipe + 1 tap + 1.5 scrolls | History (grouped by month, cards) | 1 tap |
| Import history | History (top) **and** Settings › Import **and** Settings › Ride files | 2–3 taps | History **+**, which opens You › Your data | 2 taps |
| Export / backups | History (bottom of the log) / Settings | swipe + tap + scrolls | You › Your data | 2 taps |
| Fitness / fatigue / form | Analytics › Fitness & load | swipe + 2 taps | Progress (top card) | 1 tap |
| FTP, power curve, records | Analytics › FTP / Power & CP | swipe + 2 taps + scroll | Progress › Power & FTP | 2 taps |
| Health trends (HRV, sleep, weight) | Analytics › Health (11 cards) | swipe + 2 taps + 3+ scrolls | Progress › Health & recovery | 2 taps |
| Rider profile | Header picker, Settings › Rider, profile modal | 1–2 taps | You (top card) › Edit | 2 taps |
| Switch rider | Header dropdown | 1 tap | You › Switch rider | 2 taps (rare) |
| Strava | Settings › Strava | 2 taps + scroll | You › Connections | 2 taps |
| Health Connect | Settings › Health, below intervals.icu | 2 taps + ~2 scrolls | You › Connections | 2 taps |
| intervals.icu | Settings › Health (top) | 2 taps + scroll | You › Connections | 2 taps |
| AI engine / API keys | Settings › AI engine (1101 px), Ask's engine chip | 2 taps + scroll | You › Connections › AI coach (keys under Advanced) | 2–3 taps |
| Training-load options (strength) | History › "Training load" card | swipe + tap + scroll | You › Your data › Advanced | 3 taps |
| Training guide / glossary | Settings › Training guide, Coach "Training terms explained" | 2 taps | You › Help, plus inline "?" on terms | 2 taps |
| About, licences, privacy | Settings › About | 2 taps | You › Help | 2 taps |

### 1.3 Problems

1. **Navigation is hidden.** Seven top-level tabs sit in a sideways-scrolling capsule at the top of the screen. Four are
   off-screen, and all are out of thumb reach. There is no bottom bar.
2. **The header eats the screen.** At 189 px, it repeats on every tab and mixes global, ride-only and desktop-only
   controls: rider picker, Devices, Sim, Zen, audio and settings.
3. **Pages are too long.** Workouts is 19 screens, and Cockpit is nearly 5 with the Start button below the fold.
   Analytics has a range bar, seven sub-panels and up to 11 cards per panel. History puts import tools above the rides.
4. **Controls overlap or repeat:**
   - Coach, Ask and Calendar are three places for planning and AI.
   - Import appears in History, Settings › Import and Settings › Ride files.
   - Devices appear both as header badges and in a Devices modal.
   - The AI engine can be reached from Ask's chip and from Settings.
   - The glossary is in Settings and in Coach.
5. **Settings is a modal with 8 pill tabs on two rows.** It mixes configuration with help (Training guide, About). The
   Health section is 2512 px because two unrelated services are stacked in it. Strava, Health Connect, intervals.icu and
   AI are all "connections" but sit in three sections.
6. **Too much jargon up front:** Cockpit, ERG response, W′bal, CTL/ATL/TSB, IF, EF, Pw:HR decoupling, Baevsky SI,
   CP model, PowerMatch, "Zero-offset calibrate" and "Sim". Desktop wording leaks into the phone app: keyboard hints like
   "(H)" and "(Z)", "HealthFit folder… on this PC", "Merge local archive".
7. **The main action on each screen is unclear.** The first screen leads with a welcome card and smoothing pills.
   History leads with import. Analytics leads with a range picker.
8. **Touch targets are too small.** 80–100 % of the controls on every tab are under 44 px: icon buttons are 38 px,
   `icon-btn-sm` 28 px, `btn-sm` 30 px, `btn-xs` 24 px, and table rows and pills are small too.
9. **History's ride log is a desktop table:** 373 controls, columns cut off, sort headers as tap targets.

---

## 2. Proposal

### 2.1 Information architecture: five bottom tabs

```
┌──────────────────────────────────────────────────────────────┐
│  Ride        Train          History        Progress    You    │
│  (today)     Plan           ride list      overview    profile│
│              Workouts       ride detail    › Fitness   devices│
│              Ask coach                     › Power/FTP connect│
│                                            › Intensity data   │
│                                            › Health    app    │
│                                            › Records   help   │
└──────────────────────────────────────────────────────────────┘
```

| Tab | Rider's question | Contains (from today's app) | Primary action |
|---|---|---|---|
| **Ride** | "What do I do today, and go." | Readiness card, today's planned workout, device status, last ride and week summary. Starting opens the full-screen **ride screen** (today's Zen cockpit as the phone default). | **Start ride** |
| **Train** | "What's my plan, and what else could I ride?" | One segmented control: **Plan** (Coach + Calendar: week strip, block, re-plan), **Workouts** (library with filter chips, Describe a workout), **Ask coach** (today's Ask). | **Ride it today** (Plan) / pick a workout (Workouts) / ask (Ask coach) |
| **History** | "What did I ride?" | Ride list grouped by month, with filters and search. Ride detail with an inline coach take, sync status and "Ask about this ride". **+** to import. | Open a ride |
| **Progress** | "Am I getting fitter? Am I healthy?" | Today's Analytics. A one-card answer (fitness, fatigue, form), then five rows that open detail pages: Fitness & load, Power & FTP, Intensity, Health & recovery, Records. One range chip in the top bar. | Open a topic. On Power & FTP, **Update FTP** when an estimate is ready. |
| **You** | "Me, my gear, my accounts." | Profile, Devices, Connections, Your data, App settings, Help. It replaces the Settings modal, the header rider picker and the profile modal. | Edit profile |

**Why these five.** They follow what riders do, in the order they do it: ride today, plan, look back, check the trend,
and adjust the setup. It is also the pattern riders already know from Strava, TrainerRoad and Zwift Companion. Five fits
393 px at about 78 px per tab with labels. Each of today's seven tabs maps to exactly one place:

- Cockpit → Ride
- Workouts, Coach, Calendar and Ask → Train
- History → History
- Analytics → Progress
- Settings → You

AI moves into the screens it serves (Plan, Ask coach, the ride detail's coach take) instead of having its own tabs.

**Global rules:**

- **No global header.** Each screen has a 56 px top bar with its title and at most two 44 px actions.
  - Ride: a device-status chip.
  - History: search and +.
  - Progress: the range chip.
- **The bottom bar is always visible** except during a ride and onboarding. Tapping the active tab again returns to that
  tab's root and scrolls to the top.
- **One level of drill-down**, opening a page with a back arrow, and **sheets** for quick tasks (devices, ride options,
  import). Nothing goes deeper than tab › page › sheet.
- The **ride screen is full-screen**, with large controls: End, Pause or Resume, and Skip, each 64 px tall. Everything
  else is under ⚙ ("During this ride"): audio, intensity ±, ERG or resistance mode, devices, and "Show charts & all
  metrics", which gives today's full cockpit.
- **Android back** follows the same stack: sheet › page › tab root › Ride › exit. During a ride, back asks before ending.

### 2.2 Progressive disclosure

| Screen | Always visible | Behind "More", a sheet or a detail page |
|---|---|---|
| Ride | Readiness, today's workout, Start, Change workout, Free ride, last ride | Smoothing, ERG response, simulator, W′bal, L/R, live graph (the ride screen's ⚙ › Show all metrics) |
| Ride screen | Power vs target, interval and time left, HR, cadence, elapsed, End/Pause/Skip | Audio, intensity ±, mode, devices, charts |
| Train › Plan | Week strip, today's or next session, block summary, Re-plan | Month view, block editor, "The science behind this" |
| Train › Workouts | Category chips, list (name, duration, TSS) | Workout editor, save, assessments |
| History | Month groups, ride rows (name, date, duration, NP, TSS, synced tick) | Search, filters, bulk actions |
| Ride detail | 6 KPIs, chart, coach take, sync status | Zones, laps, best efforts; More: edit, export FIT, delete |
| Progress | One answer card + 5 topic rows | Each topic page; tables under "More" (CP model, L/R balance, supporting calculations) |
| You › Connections | Each service: one row, one switch or Connect | Advanced: API keys, own Strava app, broker details |
| You › Your data | Import rides, Watch a folder, Back up, Export | Advanced: training-load options, Replace or Clear history |

Jargon rule: the first view of each screen uses plain words ("Fitness", "Fatigue", "Form", "Good to train"). Expert terms
(CTL/ATL/TSB, IF, EF, W′bal, CP) stay on the detail pages, each with an inline "?" that opens its glossary entry
(`js/velo-glossary.js` already has these).

### 2.3 Simplified Settings ("You")

Today there are 8 modal sections. The proposal has 6 rows, each opening one short page.

| New page | Contents | Moved from |
|---|---|---|
| **Profile** | Name, weight, FTP, max HR, zones; switch, add or delete a rider | Settings › Rider, profile modal, header picker |
| **Devices** | Paired list with status; Pair a new device; per-device details (calibrate, PowerMatch, rename, replace, forget); fan | Header Devices modal and badges |
| **Connections** | *Send my rides to:* Strava, Health Connect, intervals.icu. *Recovery data from:* Health Connect / intervals.icu. *AI coach:* on this phone, your Claude/ChatGPT account (MCP). *Advanced:* API keys, own Strava app | Settings › Strava, Health, AI engine |
| **Your data** | Import rides (files, zip), Watch a folder, Back up, Export; *Advanced:* training-load options, replace or clear history | Settings › Ride files, Import; History's import, export and training-load cards |
| **App settings** | Units, audio cues, keep screen on, ride-screen metrics; *Advanced:* simulator | Header Sim, audio and Zen |
| **Help** | Training guide (glossary), About, licences, privacy | Settings › Training guide, About |

Each service row shows its state in words ("Connected · uploads new rides") and has a single switch or Connect button. Long setup
instructions (intervals.icu API key steps, Health Connect permissions) move to that service's own page and are no longer
stacked on one screen.

### 2.4 First-run onboarding

It runs on first launch, when `needsSetup` is set (it replaces today's welcome card). It has three steps with a progress bar, and **every step can be
skipped**. Anything skipped can be done later from You.

1. **About you**: name, weight, FTP (default 200), and max HR (optional). One line explains that a ramp test can set FTP later.
2. **Pair your devices**: a live scan list using the existing chooser (`native-ble.js`), with tips for waking each device.
   Skipping leaves the simulator on.
3. **Connect (optional)**: Strava (upload only), Health Connect (permissions), and Import my history (opens the
   import picker; the job runs in the background). A note says that everything stays on the phone unless the rider connects it.

It ends on **Ride** with **Start ride** as the next step. "Explore a demo" stays as a link on step 1 for people who want to look around first.

### 2.5 Live ride screen: examples

The owner asked for more examples before the ride screen is built. All are in `docs/ux/mockups.html` (the "Live ride"
group) and in `docs/ux/after/` at 393×852 (landscape is 852×393). The rules they follow:

- **One number is the hero.** In ERG it is power against the target. With no power source it is heart rate, with a zone strip.
- **The countdown and the next step are always visible.** The background takes the colour of the interval's zone.
- **Three thumb-sized controls (64 px).** End stays on the left, away from Pause, so it is hard to hit by accident.
  A ramp test swaps them for Pause and a large **I'm done**.
- **Device problems are a banner, not a modal.** If a device drops out, the ride pauses, a banner shows that it is
  reconnecting, and the rider can resume on another power source.
- **Ending a ride goes to the summary:** name, Send to Strava, Save to Health Connect (both switches default to the
  rider's Connections settings), an optional "How did it feel?", then **Save ride**.

| | Screen | File |
|---|---|---|
| a | VO2 interval, 12 s left, next step shown | `ux/after/live-a-vo2.png` |
| b | Recovery step | `ux/after/live-b-recovery.png` |
| c | Ramp test in progress | `ux/after/live-c-ramp.png` |
| d | Free ride, HR only (no power) | `ux/after/live-d-free.png` |
| e | All metrics (⚙ › Show all metrics): step strip, live power/HR/cadence graph over the workout profile, 12 tiles, no scrolling. Everything else is in the Controls sheet. | `ux/after/live-e-full.png`, `ux/after/live-e-full-landscape.png` |
| f | Landscape | `ux/after/live-f-landscape.png` |
| g | Paused, a device reconnecting | `ux/after/live-g-paused.png` |
| h | End-of-ride summary | `ux/after/live-h-summary.png` |

### 2.6 Desktop: keep the current layout (recommended)

**Recommendation: keep the desktop layout as it is, and turn on the new shell only in the Android app (`.apex-native`).**

- Lower risk. The desktop app is used at the trainer with a keyboard and a large screen, where the top tab capsule
  works. Root `index.html`, `js/` and the desktop tests stay unchanged (roadmap principle 4).
- The shell **moves existing DOM nodes** (`#view-*` sections, cards, modals) into the new destinations at start-up instead
  of copying them. All the existing ids and `js/app*.js` bindings keep working. New phone-only parts (Today, the
  ride-list cards, the You pages, onboarding) are built in `mobile/src/`.
- Later and optional: the same IA as a desktop left rail, once the phone version has proven itself. It would be a
  separate decision.

---

## 3. Build plan

### Shared contracts (Workstream U1 lands these first; everything else builds on them)

- **Shell API** in `mobile/src/native-shell.js`, exposed as `window.ApexNative.shell`:
  - `registerTab(id, { label, icon, root })`, where the ids are `ride | train | history | progress | you`
  - `go(route)`, with routes such as `ride`, `ride/live`, `train/workouts`, `history/<rideId>`, `progress/power`, `you/connections`
  - `openSheet(el, { title })`, `closeSheet()`, `back()`
  - `onRoute(fn)`
- The route lives in `location.hash`, so a deep link opens the right screen. Android back is wired through `@capacitor/app` `backButton`.
- The shell calls `app.switchTab(...)` when a destination hosts an old view, so existing lazy rendering still runs.
- **Layout primitives** in `mobile/web/apex-shell.css`, using `style.css` tokens only:
  - `.av-topbar`, `.av-tabbar`, `.av-page`, `.av-sheet`
  - `.av-row` (a 56 px list row), `.av-seg` (a 44 px segmented control), `.av-more`
  - `.apex-native` overrides that raise `.btn-sm`, `.btn-xs`, `.icon-btn`, `.chip` and `.cat-pill` to 44 px minimum hit areas, using padding or `::after` so they look the same.
- **Ownership rule:** a workstream edits only its own files. Root `index.html`, `js/` and `css/` are not edited.
  If a screen needs a hook in `js/`, it goes in a small, separate PR reviewed for desktop safety.

### Workstreams

| ID | Workstream | Owns | Depends on |
|---|---|---|---|
| **U1** | Nav shell + Ride | `mobile/src/native-shell.js`, `mobile/web/apex-shell.css`, `mobile/src/native-today.js`, shell wiring in `mobile/src/index.js` and `native-app.js` (hide the old header and tab capsule under `.apex-native`) | none (lands first) |
| **U2** | Train | `mobile/src/native-train.js` (mounts Coach, Calendar, Workouts and Ask views under one segmented control; short workout list with filter chips) | U1 contracts |
| **U3** | History + ride detail | `mobile/src/native-history.js` (month-grouped card list over `app.history`, ride detail page, + → import sheet) | U1 |
| **U4** | Progress | `mobile/src/native-progress.js` (overview card, 5 topic pages that host the existing Analytics panels by `data-panel`, range chip) | U1 |
| **U5** | You + onboarding | `mobile/src/native-you.js`, `mobile/src/native-onboarding.js`. Re-homes Settings sections, profile modal and Devices modal content into pages, and splits Health into two services. Coordinates with roadmap J (onboarding), which it replaces for UI. | U1 |

U2–U5 run in parallel once U1's contracts are merged. Each opens its own PR into `claude/android-apk-poc`.

### Acceptance criteria (every workstream)

- **Taps to reach, measured from launch at 393×852:**

  | Task | Max taps | Max scrolls |
  |---|---|---|
  | Start today's ride | 1 | 0 |
  | Open the device sheet | 1 | 0 |
  | Open the last ride | 2 | 0 |
  | Pick and start a library workout | 4 | 1 |
  | Ask the coach | 2 | 0 |
  | See FTP | 2 | 0 |
  | See HRV trend | 2 | 0 |
  | Connect Strava or Health Connect | 3 | 0 |
  | Import history | 2 | 0 |
  | Edit FTP or weight | 2 | 0 |

- **No horizontal page scroll** on any route: `scrollWidth <= innerWidth`. Chip rows can scroll sideways inside themselves.
- **Touch targets ≥ 44×44 px** for every visible control on the workstream's routes. Inline text links in prose are exempt.
- **Root pages** (each tab's first screen) fit in ≤ 1.5 screens at 393×852. Detail pages have no limit, but their primary action is above the fold.
- **The bottom bar is visible** on every tab route, and hidden on the ride screen and during onboarding. Android back follows the stack.
- **Tests:** extend `mobile/tests/native-browser.cjs`, or add `mobile/tests/phone-ux.cjs` (U1 creates the helper):
  - a Playwright flow per task in the table above at 393×852, `isMobile`, `hasTouch`, with demo data, asserting the tap count and the end screen
  - a sweep over all routes asserting no horizontal scroll and no controls under 44 px
- The existing suites stay green: `npm test` at the root, and `cd mobile && npm test && npm run test:browser`.
- **The desktop is unchanged.** No diff to the root `index.html`, `css/` or `js/` beyond any agreed hook.
- Each PR includes before and after screenshots of its routes in `docs/ux/after/` and updates `mobile/README.md`.

---

## 4. Decisions for the owner

1. **Five bottom tabs: Ride · Train · History · Progress · You.** Coach, Calendar, Workouts and Ask all go into Train.
   Is that grouping right, or should "Coach" (Plan + Ask) be its own tab and Workouts stay separate?
2. **On the phone, the ride screen is the simple full-screen (Zen-style) view by default**, with the full cockpit under
   ⚙ › Show all metrics. Should it go the other way round?
3. **Settings moves into "You"**, with six pages: Profile, Devices, Connections, Your data, App settings, Help.
   Strava, Health Connect, intervals.icu and AI sit together under Connections. Expert options (API keys, simulator,
   training-load options) go under "Advanced".
4. **Desktop keeps its current layout.** The new IA ships only in the Android app for now.
5. **Onboarding has three skippable steps** (profile → devices → connections and import) and replaces the welcome card.
   "Explore a demo" moves to a link on step 1.

---

## 5. Shell contract (U1, implemented)

Status: **built in `feat/ux-shell`** (workstream U1). U2–U5 code against this section. Code: `mobile/src/native-shell.js`,
`mobile/web/apex-shell.css`, tests in `mobile/tests/phone-ux.cjs`. Android app only: the desktop page never loads them.

### 5.1 Layout

```
html.apex-native body.av-shell[data-av-route][data-av-tab][data-av-host="page|view"]
  header.app-header        hidden (its controls keep their ids and bindings; use them, don't copy them)
  header.av-topbar         back arrow (when the page has a parent) · h1.av-title · .av-actions (≤ 2 × 44 px)
  div.av-seg.av-subnav     optional segmented sub-navigation (page option `seg`)
  main
    #avPages > .av-page    pages that bring their own element (`el`); one visible at a time
    section.tab-view       the existing views; the active one shows when the page hosts a `view`
  nav.av-tabbar            Ride · Train · History · Progress · You (hidden on `fullscreen` pages)
  div.av-sheet-bg > .av-sheet   bottom sheets, on top of everything
```

### 5.2 API: `window.ApexNative.shell`

| Call | What it does |
|---|---|
| `registerTab(id, { label, icon, root })` | `id` is `ride \| train \| history \| progress \| you`. `icon` is a sprite id from `index.html` (`i-play`, `i-calendar`, …). `root` is the route the tab opens. Defaults: `ride`, `train/plan`, `history`, `progress`, `you`. |
| `registerPage(pattern, opts)` | Registers a screen. `pattern` is a route with optional `:params` (`history/:rideId`). Registering the same pattern again **replaces** the page, which is how U2–U5 take over U1's interim pages. Options below. |
| `go(route, { replace })` | Opens a route. Unknown routes open Ride. |
| `back()` | Android back: sheet › page's `onBack()` › parent › Ride › leave the app. |
| `openSheet(el, { title, onClose, className })` | Shows `el` in a bottom sheet. If `el` already lives in the page, it is **moved** in and put back on close, so existing nodes keep their ids and bindings. Returns the `.av-sheet`. Pages' sheets close on navigation. |
| `closeSheet()` | Closes the top sheet. |
| `onRoute(fn)` | `fn({ route, tab, params, page })` after every navigation. Returns an unsubscribe function. |
| `current` | `{ route, tab, params, page }`. |
| `mapView(view, route)` | When the app calls `app.switchTab(view)` itself (e.g. "Load into cockpit" → `cockpit`), the shell opens `route`. Pages with a `view` map themselves (first registration wins); `cockpit` maps to `ride`. |
| `button({ icon, label, onClick, id })` | A 44 px top-bar icon button. |
| `row({ icon, title, sub, end, onClick, id })` | A 56 px `.av-row`. With `onClick` it is a `<button>` with a chevron; `end` (text or a Node) replaces the chevron. |
| `more(items, { title })` | The **More** pattern for actions: a top-bar button that opens a sheet of rows (`[{ icon, title, sub, onClick }]`). |
| `whenApp(fn)` | Runs `fn` once `window.app` exists (it is created after the saved data loads). |

**Page options** (`registerPage`):

| Option | Meaning |
|---|---|
| `title` | String or `(params) => string`, shown in the top bar. |
| `view` | Key of an existing view (`cockpit`, `workouts`, `ai-coach`, `ask`, `analytics`, `calendar`, `history`). The shell calls `app.switchTab(view)`, so the view's lazy rendering runs as on the PC. |
| `el` | The page's own element, built by the workstream. The shell moves it into `#avPages` and adds `.av-page`. |
| `mount(el, params, route)` / `unmount(el)` | Called on enter and leave. Render here (data can change between visits). |
| `parent` | Route (or `(params) => route`) that back and the top bar's back arrow go to. Default: the tab's root. `null` makes the page root-level (back goes to Ride), e.g. the segments of a tab. |
| `actions` | `(params) => Node \| Node[]` for the top bar's right side; at most two 44 px buttons. |
| `seg` | `[{ route, label }]`: a 44 px segmented control under the top bar for sibling pages of one tab. |
| `fullscreen` | Hides the top bar and the tab bar (ride screen, onboarding). |
| `onBack()` | Return `true` when the page handled Android back itself (e.g. "End this ride?"). |
| `tab` | The tab it belongs to. Default: the route's first segment. |

### 5.3 Routes

Routes live in `location.hash` as `#/<route>`, so a deep link (or `location.hash = '#/progress/power'`) opens the screen.
Owners register their own routes; U1 registers interim pages so everything stays reachable until they land:

| Route | Owner | Interim page in U1 |
|---|---|---|
| `ride`, `ride/live` | U1 | built: Today (`native-today.js`) and the ride screen (`native-ride-view.js`; one screen since 5.8) |
| `train/coach` (the Train home: the AI Coach chat under a Today line; Workouts and Plan in its top bar), `train/plan` (week, day, the plan, what the coach reads), `train/workouts`, `train/calendar`, `train/builder`; `train/ask` and `train/block` open their new homes | U2 | the one AI Coach chat (questions, workouts, plans) as the tab's home, with the Workouts and Calendar views and the plan one tap away |
| `history`, `history/:rideId` | U3 | the History view; `history/<id>` opens the existing ride summary |
| `progress`, `progress/<topic>` | U4 | the Analytics view |
| `you`, `you/<page>` | U5 | rows that open the existing Settings sections, rider profiles and Devices |
| `onboarding/<step>` | U5 | none (the welcome card stays on Today until U5) |

Links into other workstreams' screens: Today uses `go('train/workouts')` (Change workout), `go('history/' + id)`
(last ride) and `go('train/plan')` (this week).

### 5.4 CSS primitives (`mobile/web/apex-shell.css`)

`.av-topbar`, `.av-tabbar`, `.av-page`, `.av-page-body`, `.av-sheet`, `.av-list` + `.av-row` (56 px), `.av-seg` (44 px),
`details.av-more > summary` (the **More** pattern inside a page: fold less-used content behind a 44 px "More" summary),
`.av-switch` (`<button role="switch" aria-checked>`), `.av-label` (section label), `.av-note`, `.av-big` (56 px primary button).
Use `style.css` tokens and components (`.card`, `.btn`, `.chip`, `--cyan`, `--zone-a`, …); no new colours.

Under `.apex-native`, `.btn-sm`, `.btn-xs`, `.icon-btn`, `.icon-btn-sm`, `.chip`, `.cat-pill`, `.smooth-pill` and `.ble-badge` get a
44 × 44 px hit area through `::after`, so they look the same and pass the touch-target check. Don't put another `::after` on them.

### 5.5 Rules for U2–U5

- Edit only your own files (table in §3). Shell changes go through U1 (or a small PR that keeps this contract).
- Re-use existing DOM: host a view with `view`, or move existing nodes into your `el` / a sheet. Never copy markup that has ids.
- Register pages from your module at import time, before `DOMContentLoaded`; the shell installs after the page's
  `DOMContentLoaded` handlers and opens the URL's route.
- Tests: `require('./phone-ux.cjs')` gives `openPhone(browser, { route })`, `tap(page, selector, counter)`, `route(page)`,
  `back(page)` (fires Android back), `sweep(page, { ignore })` (controls under 44 px and sideways overflow) and `screenshot(page, name)`.
  Add your flows to `FLOWS` in `mobile/tests/phone-ux.cjs` (`npm run test:phone`).

### 5.6 Ride tab (U1)

> The two ride views, Customise and the Zen / Focus entries described in 5.6 and 5.7 were replaced by the one ride
> screen in **5.8**. Today, the devices sheet, the banners and the ride summary are unchanged.

- `ride`: Today (`mobile/src/native-today.js`). The app's recovery and first-run cards move here (ids kept). The
  devices chip opens the devices sheet, `ApexNative.rideTab.today.openDevices()`.
- `ride/live`: the simple ride screen (`mobile/src/native-ride-view.js`). It reads the outputs `js/app.js` keeps up to date
  and presses the app's own buttons, so it computes nothing itself. The workout profile is the cockpit's own
  `#intervalTrackWrap`, moved in while the screen is open.
- `ride/cockpit`: all metrics. This is the cockpit view itself, flattened (`display: contents`) into one grid, so each part
  can be shown, hidden and ordered.
- Controls sheet: every ride control. The smoothing pills and ERG response control are moved in while the sheet is open.
- Customise: `RideLayouts`, kept in localStorage `apex_ride_layout_v1` and keyed by `app.activeProfileId`. It stores
  `{ simple: [{id,on}], full: [{id,on}], lines: {power,target,cadence,hr} }`, with the presets `minimal`, `standard`
  and `everything`. Reset goes back to Standard. New catalog items are added switched off.
- Parity: `PARITY` in `mobile/tests/phone-ux.cjs` lists every cockpit, Zen and Devices feature and where it lives.
  The test opens each location and checks the feature is visible.

### 5.7 Ride polish (phase 2)

- All metrics opens compact (mock-up e): the interval strip, the ride graph and 12 tiles, then the cockpit's controls.
  The ride graph is drawn by `drawRideGraph` in `native-ride-view.js` (power, HR and cadence over the workout profile).
  Every cockpit part is still in Customise; *Everything* shows them all.
- With no power source (simulator off, no fresh pedal or trainer reading, but heart rate), heart rate becomes the hero
  (mock-up d). A banner opens the devices sheet.
- When the pedals drop but the trainer is still connected, *Use trainer power instead* calls `app.setDeviceSource('power', 'trainer')`
  and resumes the ride (mock-up g).
- After End, `ride/summary/<rideId>` replaces the desktop deep-dive dialog (mock-up h). It shows KPIs and the graph, and
  offers a name (saved to history), Strava and Health Connect, Full analysis (`history/<id>`) and Discard (it asks first).
  The ride is already saved when the page opens.
- Live HR drift is a tile. It uses `VeloInsight.hrDrift`: 20 steady minutes with heart rate, or matching efforts of an interval ride.
- On step changes the screen flashes the zone colour, and the countdown pulses in the last 3 s. The app's own audio cues play.
  A deviation bar shows the ±5 % band and where power is.

### 5.8 One ride screen (replaces the two views)

The owner's brief after riding with it: too many ride screens. One focused screen, switches for the extra metrics,
live telemetry that zooms, and a graph that can never rewind or fast-forward the workout when touched.

- **One route, `ride/live`.** `ride/cockpit` (all metrics), the Zen cockpit, Focus mode, the Mini-HUD and the
  Customise sheet are no longer offered on the phone (the PC keeps them). A link to `ride/cockpit` opens Today.
- **Always on the screen:** the step chip, **Metrics** and **Controls**; elapsed, the workout's progress and time
  left on one line; the hero (target, power, deviation, step countdown); End / Pause / Next interval, fixed to the
  bottom so they stay in reach when the screen scrolls.
- **Live graph** (`drawRideGraph`): power, heart rate and cadence over the power targets. Ridden targets come from
  the samples (each records its second's target) and coming targets from the plan as it stands now
  (`pastSegments`, `futureSegments`), so the picture stays right after a skip, a restart or a changed step length.
  The graph is one button (`#avGraphZoom`): a tap steps the zoom, whole ride > 10 min > 3 min > 1 min > whole ride
  (`ZOOMS`), shown in its corner. There is no separate zoom bar. A zoomed window follows the ride with three
  quarters behind and a quarter ahead (`graphWindow`) and has a time grid.
- **No accidental seeking.** A tap on the graph only changes the zoom; the cockpit's tap-to-jump workout profile
  (`#intervalCanvas`) and interval queue are not on the phone's ride screen. **Next interval** takes two taps
  (the first arms it for 3 s, "Tap again to skip"). Otherwise the workout moves only from Controls: the step
  length and **Restart workout** (which asks). There is no jump to an earlier or chosen interval.
- **Metrics sheet** (`openMetrics`): a grid of `role="switch"` buttons (56 px), each with its live value, for the
  panels (`PANELS`: graph, next step, coach tips), the graph's lines (`LINES`) and the tiles (`TILES`, grouped by
  `TILE_GROUPS`). A tap applies and saves at once; the sheet stays open. Values the hero already shows (power,
  target, step countdown, elapsed) are not tiles.
- **Fit.** Items show in catalog order (no reordering). `#avRide` carries `data-cols` (2, or 3 with three or more
  than four tiles) and `data-density` (`roomy`, `dense` from 4 tiles, `packed` from 7): the hero, graph and tiles
  tighten so the default screen and up to six tiles fit 393×852 without scrolling.
- **Saved per rider** in `apex_ride_layout_v1`: `{ items: [{id,on}], lines, zoom }`. A layout saved by the two-view
  screen (`simple`, `full`) keeps its tiles; its workout profile panel becomes the live graph.
- **Tests:** `mobile/tests/native-ride-view.test.mjs` (layouts, window, targets) and the ride flows in
  `mobile/tests/phone-ux.cjs` (parity, one screen only, graph zoom and touches, Metrics switches).

| | |
|---|---|
| The ride screen | ![](ux/after/ride-one-screen.png) |
| Tapped to 3 minutes | ![](ux/after/ride-graph-zoom.png) |
| Metrics | ![](ux/after/ride-metrics-sheet.png) |
| Six tiles on | ![](ux/after/ride-more-metrics.png) |

## 6. One app for every sport (current structure)

The owner's brief: the app feels outdated, should fit the rest of the setup better, and should be as intuitive as the
best apps in the store. The setup is a home server (iPhone health data, Hevy, Strava), a smart trainer and the phone.

### 6.1 Tabs

| Tab | Root route | What it answers |
|---|---|---|
| Today | `ride` | How am I, and what do I do now? |
| Train | `train/plan` | What does my week look like, and what can I pick? |
| Coach | `train/coach` (its page has `tab: 'coach'`) | Ask, build a workout, build a plan |
| Activity | `history` | What did I do? Every sport, one list |
| Progress | `progress` | Is it working? |

- **You** (`you/...`) is behind the avatar on every tab root (`shell.avatar()`), and goes back to Today. Settings are
  opened rarely; the coach is used daily, so it has the tab.
- `train/ask` opens `train/coach` and `train/block` opens `train/plan`. Routes and ids are otherwise unchanged.

### 6.2 Every sport reads the same way

`src/native-sport.js` is the one place that decides an activity's sport, icon, colour and figures: NP or average
watts for a ride, sets and volume for a lift, distance and pace for a run. Today, Train, Activity and the detail page
use it. An empty figure ("--") is left out, and a lift shows no cycling analysis.

### 6.3 The setup is visible

- Today ends with the home server's last sync; a tap syncs now, and a failed sync says so in amber.
- You > Connections says what each source brought last ("HRV, resting HR · today", "Last lift yesterday") and marks
  recovery data older than two days.

### 6.4 Look

A landscape stands behind the top of every page, and the whole app takes its colours from that sky: dawn, day, dusk or
night by the clock, or one of them always (You > App settings). It is data, not decoration:

| Page | The landscape shows |
|---|---|
| Today | front ridge: six weeks of load and the planned week, the rider on today; the sun is readiness, higher when readier |
| Train | one peak over each day of the week, as high as the day is long, with the athlete of today's sport on today |
| My Training | one summit a week, lower in the lighter weeks, a flag on the last; the athlete stands on this week |
| Activity | a tree for every activity of the last 30 days: colour = sport, height = time |
| Progress | fitness over six months, a flag on its highest day |
| An activity | the sky at the hour it started; a ride's ridge is its power. A lift shows its bar with the plates that were on it |
| Ride screen | the zone's colour fills the screen; the power stands in a sun that reaches further with the effort; a rider turns the cranks at the live cadence |

- `src/native-scene-draw.js` draws and knows nothing of the app; `src/native-scene.js` decides what is drawn and sets the
  colours (`skyTokens`). A page marks its text block with `data-av-hero="<ridge height>"` and, for the sun's place,
  `data-av-sun`; it calls `ApexNative.scene.refresh()` after its text and `.update()` after its data changed. Without data
  the ridge is plain hills.
- A headline that stands low or in the middle of the picture (`headline` in the page's spec) gets part of the shade that
  small text has: the hills differ per day, so check a change over several days (`scene.seed`), not only today.
- The picture is drawn once per page, because drawing costs a slow phone several frames. Only the sunrise when the app
  opens on Today is animated on the canvas. With reduced motion nothing moves.
- Text on the landscape needs 4.5:1 (3:1 from 24 px) under all four skies; `tests/phone-ux.cjs` measures it on the canvas.
- `web/apex-scene.css` is loaded after the shared styles, then `web/apex-training.css` (My Training) and
  `web/apex-activity.css` (one activity). A new style file also goes into `scripts/build-web.cjs`, and at the root into
  `scripts/iphone-page.cjs` and `sw.js`.
- Big Shoulders is for verdicts, titles and figures, Figtree for reading. Big Shoulders has no figures of one width, so
  live numbers go through `digits()` in `native-ride-view.js`.
- The ride screen measures itself and steps down (`data-fit` 0 to 5) until it fits the phone without scrolling.
- The page reaches under the system bars (`viewport-fit=cover`, set by `scripts/build-web.cjs`): anything fixed to an
  edge adds `env(safe-area-inset-*)`.
- Android's own colours (launch screen, icon, widget) are in `res/values/colors.xml`. Never name a token `--accent`:
  `css/style.css` has one.

### 6.5 My Training on the phone

One plan for lifting, riding and running. Its rules, saved state and `data-tr` actions are the desktop's
(`js/velo-training.js`, `js/app-training.js`); `src/native-training.js` replaces only the functions that draw, so a change
to the plan needs no phone code and the desktop looks as before.

- The page has four short parts behind one segmented control (`seg` of the shell), so no screen shows everything at once:
  **Today** `train/my` (headline, today's sessions, what the coach asks, the check-in), **Week** `train/my/week` (the days,
  tiredness), **Plan** `train/my/plan` (the coach and the year; only with a dated plan) and **Goals** `train/my/goals`.
  `MY_PARITY` in `tests/phone-ux.cjs` lists what each part must hold: add to it when the page gets something new.
- Whatever opens a session or a week (the Calendar, the year, a review in the chat) goes to Week. Back goes to Train.
- The check-in is one line once both questions are answered, from the next visit on. A list of more than two automatic
  changes, and the coach's points that need no attention, are folded.
- `train/my/settings` is the plan's form (also shown on `train/my` before there is a plan).
- With a plan running, Today and Train show its sessions in place of a loaded workout: a ride starts from there, a lift or
  a run opens. The coach's top line and the widget show them too. Without a plan, Train offers
  My Training first and the coach's cycling plan ("Only cycling?") below it.
- Every sport has its colour everywhere (`src/native-sport.js`): lifting pink, riding blue, running orange.
- The coach's lifting card draws its exercises with the same functions.
- A limit in hours is optional and stands behind "Limit the hours".
- With a dated plan of the rider's own ([YEAR-PLAN.md](YEAR-PLAN.md)) the headline is the block, or the event on its day.
  The landscape shows the weeks of the current block, each summit as high as its training time, and rises to
  the right so the athlete never stands behind the headline. A long headline gets a darker sky behind it.
- `mobile/my-plan.json` (ignored by Git) is built into a home-made APK and offered on the setup page.

### 6.6 Outside the app

- **Widget** `home/TodayWidget.kt`: the page sends `glanceData()` after each change; `TodayGlance.kt` picks the day's
  part, so a widget drawn tomorrow shows tomorrow's session and asks to open the app for readiness. Of My Training only
  rides get the Start button. Demo data is never sent.
- **Links** `apexvelo://open/{today,start,train,coach,activity,progress}` are explicit intents from the widget and the
  shortcuts. The manifest does not offer them to web pages, and a launch from Recents does not repeat one.
- **Haptics**: a light tick on tabs, days and switches, a firmer one on start and pause; Android's touch-feedback
  setting decides.

### 6.7 One activity on the phone

`history/<rideId>` shows the desktop's ride summary (`renderRideSummary` in `js/app-history.js`). `src/native-activity.js`
turns it into a phone page after every drawing (`dressDetail` in `src/native-history.js`); the desktop looks as before.

- **The top card** replaces the grid of figures. Three are large: a lift's time, volume and sets; a run's or walk's
  distance, time and pace; a ride's time, distance and power. Under them how they compare, a coloured strip (sets by
  muscle, time in power zones, or heart rate on its zones) and the other figures small. A tap on a small one says in a
  sentence what it means; from ten on, six are in sight and "All … figures" shows the rest.
- **Nothing is guessed.** A figure without data is left out. An average needs three activities of the same sport in the
  90 days before; a run or walk without that is compared with the last one, and the caption says which. Estimates (one-rep
  max, power of a run, load) say so.
- **A lift** shows every set as a tile, with the effort (RPE) as a line under it. Equal sets that were logged as one share
  one line, because only one effort is known. On the right of an exercise is the change of its estimated one-rep max (or
  reps) since the last time; the trophy means more than ever before. The sets come from
  `VeloStrengthAnalytics.parseExercises(record, rest)`; lines it cannot read stay under "As it was logged".
- **A ride** keeps best efforts, highlights, plot, zones and the interval diagnosis open. The other blocks are the list
  "More about this ride" (`fold`): a new block of the desktop stays open until its title is added to `DEPTH`.
