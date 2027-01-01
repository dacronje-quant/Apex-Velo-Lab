# Apex Velo Lab - full feature reference

> Indoor cycling cockpit, AI workout builder and training-analytics dashboard in one HTML app, served by a small local server that also holds your Claude, Gemini and/or OpenAI (ChatGPT) API key.
> Run it on your own computer, explore the simulator, or connect supported cycling sensors. No hosted account or API key is required to get started.

## Quick start

1. Double-click **`Launch-Apex-Velo.bat`**. It prepares a verified portable Node runtime if needed, then starts the app. No manual database setup or npm install is required; the first runtime download needs internet.
2. The launcher creates `.env` only if absent and opens the app at `http://localhost:8080`. Leave the keys blank to use local workouts and planning. Use **Set up my rider** to replace placeholder values, or **Explore a demo** for synthetic history in isolated storage. Web Bluetooth requires a compatible desktop Chrome/Edge browser at localhost.
3. Open **Devices** in the header. Choose a device type under **Add or replace a device**, then **Pair device**. After pairing once, use **Connect saved devices** before a ride.
4. Import your own FIT, TCX, CSV or Apex backup in **History** (or use **Import history** for `.zip`, `.gz`, `.gpx` and Garmin/Strava archives). New installations contain no personal ride history. The bundled `data/sample_sweetspot_ride.tcx` is a synthetic, opt-in example.

On macOS/Linux or with Node.js, run `node server.js --open` (Node 24+, no runtime dependencies). See [local setup and troubleshooting](LOCAL-SETUP.md) and [local data/privacy](PRIVACY.md). This project is intended for local use, including a phone remote on trusted Wi-Fi.

Keep the port at 8080 for Web Bluetooth and migration of existing browser recovery copies. Confirmed rides and settings live in SQLite and load in other PC browsers too.

**No internet needed to ride.** Chart.js and the Inter / JetBrains Mono fonts are served from the app folder (`vendor/`, `css/fonts.css`), so the cockpit, charts and phone view work with no connection. Only the AI coach (Claude / Gemini / ChatGPT) and Strava need the internet; without it the coach uses its offline engine.

### Updating

If you cloned the repository, run this inside your checkout to update your current branch:

```
git pull
```

Then restart `Launch-Apex-Velo.bat` (the server only reads its code at start) and press **Ctrl+F5** in Chrome. Your `.env`, `.strava-tokens.json` and `data/` ride history are not in Git, so an update never touches them.

## My Training: lifting, riding and running in one plan

The **Training** page holds one week for all three sports. It is worked out from what you actually did (Hevy, Strava, imported and recorded activities), not from what was scheduled.

- **Set-up.** Pick the main goal (muscle and strength, maximum strength, FTP, or running 5 km easily), sessions per sport, days, length and, if you want one, a limit on weekly hours. Without a limit, the recovery rules decide how much fits. The defaults are three lifts, two rides and two short runs for ten weeks. Every fourth week is lighter.
- **The week.** Heavy leg sessions are never put the day before a hard ride or another heavy leg day, runs are not put on consecutive days when it can be avoided, and one day stays free. When an hours limit is tight, the least important sessions for your goal go first. If a cycling plan from the AI Coach is active, its rides are used.
- **Today.** The next weight and reps come from your last sessions of the same exercise: reps first, then weight; lighter after a long break or three weaker sessions. Runs follow twelve run/walk steps up to 5 km, moving up after good runs and back after pain or a long gap.
- **Daily adjustment.** The check-in (how you feel, sore legs, pain, illness), recovery data and the last days' load can ease or cancel today's session. It takes one clear sign or two mild ones together, so one bad night changes nothing, and you can go back to the planned session.
- **Send to Hevy.** A planned lifting session has a **Send to Hevy** button. It appears in Hevy under **Routines** as, for example, "Apex: Full body, squat focus", with the sets, reps, weights, rest times and a note on why. Each lifting day keeps one routine, which is updated each time, so changes you make to an "Apex:" routine in Hevy are replaced the next time you send that day. After the session, sync from Hevy and the next weights follow from what you did. An exercise that is not in your Hevy list is left out and named. It needs Hevy Pro and `HEVY_API_KEY` (see [LOCAL-SETUP.md](LOCAL-SETUP.md)); the Android app sends it through the paired computer.
- **Change with the coach.** Opens the coach chat with that lifting session as the starting point (see *Hevy workouts from the chat* below). The changed session takes its place here, and **Back to the planned exercises** undoes it.
- **Suggestions.** A missed session is moved when there is room for it, otherwise left out. It is never doubled up. After two weeks below plan the app offers a smaller plan. Nothing in the week changes until you accept.
- **Tiredness** is shown apart for legs, upper body, heart and lungs, and running impact. These bars are estimates, compared with your own last six weeks once there is enough history. No proven formula joins the three sports.
- **Goals** shows estimated strength, FTP, the run step, body weight trend and hard sets per muscle. Weight and protein are typed in on the check-in.
- **Your own dated plan.** Load a plan file with fixed weeks, tests and events, and the page follows it: the whole plan as a mountain range, today's session from it, and weights, runs and long rides that adjust to what you really did. Once a week the coach looks at it and proposes changes for you to accept. See [YEAR-PLAN.md](YEAR-PLAN.md).
- **The coach knows it.** The AI Coach gets the plan, what was done and the check-in with every question and workout request.

In the Android app the page is under **Train > My Training**. Once a plan is running, Today, Train, the coach's top line and the home-screen widget show the day's session, and a planned ride starts from any of them. The gear on the page opens the plan's settings.

The studies behind each rule, with how strong they are, are listed at the bottom of the page. It is training guidance, not medical advice. Not built yet: a bike-fit log.

## AI Coach engine and your API key

- The local server serves the app and forwards coach requests from `/api/coach` and Ask questions from `/api/ask` to the Claude, Gemini or OpenAI (ChatGPT) API. It reads the keys from `.env`, or from `ANTHROPIC_API_KEY` / `GEMINI_API_KEY` / `OPENAI_API_KEY` environment variables, which take priority. Keys never reach the browser, are never written to `localStorage`, and `.env` is never served.
- `.env` is listed in `.gitignore`. If you prefer not to keep the key in a file, set it as a Windows user environment variable (`setx ANTHROPIC_API_KEY "sk-ant-..."`, then open a new window) and leave the `.env` line empty.
- **Choose Claude, Gemini or ChatGPT** in **Settings > AI engine** (provider, model, effort; saved per browser), or set the default for every browser in `.env` (`APEX_COACH_PROVIDER`, `APEX_COACH_MODEL`, `APEX_GEMINI_MODEL`, `APEX_OPENAI_MODEL`, `APEX_COACH_EFFORT`). The Claude default is **Opus 5.5 at low effort** with adaptive thinking; Sonnet 5.5 costs about half as much and Haiku 4.5 is the fastest. The Gemini default is **Gemini 3.8 Flash**; 3.1 Pro (preview) and 3.1 Flash-Lite are also offered, and effort sets Gemini's thinking level. ChatGPT defaults to **GPT-6.1 Sol** (the full list is read live from each provider). Reasoning summaries are shown where supported.
- **Time available: Auto** lets the coach choose the most effective session length (30-150 min) from the session type, your goal, form and usual ride length; the offline engine and AI coach both explain the choice.
- **History look-back** (Coach > Options when **Create a ride** is selected: 7, 14, 28, 42 or 90 days) sets how far back the coach reviews rides, volume and intensity mix. Each ride in the window is listed (the 30 most recent at most), so the prompt stays small. Fitness, fatigue and form (CTL/ATL/TSB) are always computed on your PC from your full history.
- **Plain-language coaching.** New AI session advice, block summaries and ride reviews explain what to do and why in everyday words, using numbers mainly for actionable durations or targets. The offline coach uses the same approach. Existing saved AI answers are kept; ask again to get a new explanation. Open **Settings > Training guide** to review proposed simple names alongside the acronyms.
- **AI chooses weekly ride time.** In Coach > Options when **Plan my training** is selected, leave **Hours per week** blank to let the connected AI choose weekly allowances from recent riding and recovery. The app bounds the choice using the recent four-week average, recent-week volume, recovery signals and selected days, limits increases between build-week allowances, and shortens recovery/test weeks. These are planning estimates, not a measured optimum. If AI is unavailable or does not choose hours for every week, no new plan is saved: enter hours or try again. Entered hours preserve the existing planning behavior; re-planning keeps your choice to delegate hours to AI.
- The server validates client addresses, Host and Origin. Localhost and permitted private-LAN addresses can use the app; the phone remote may be available on trusted Wi-Fi. Private health/archive and backup management is PC-only. This is not a login system: do not expose the server publicly. See [privacy](PRIVACY.md).
- Without a key, the coach falls back to the offline engine and says so in the status line.

### Evidence-based sport scientist

The coach works as a sport scientist, online and offline. `js/velo-sport-science.js` holds a curated, graded evidence base (reviewed 2026-10): intensity distribution, short and long VO2 max intervals, threshold work, progression, tapering, durability, fitness and longevity, strength training, recovery-guided training, fuelling, sleep, testing, plus masters riders and the menstrual cycle when your notes mention them. Grade A = meta-analyses or several randomised trials, B = randomised trials in cyclists or large cohorts, C = practitioner consensus or limited trials.

- **AI sessions and blocks** get an *evidence brief*: the goal's physiological model (what limits performance, intensity distribution, key-session menu with doses, progression, what to avoid) and only the findings that apply to you (e.g. recovery-guided training when Apple Health data exists, strength training when you lift, time-efficient work under 5 h/week, a taper when your notes mention an event). The system prompt asks for a needs analysis, an exact dose and a safety check, and allows citing only references from the brief. Any other citation the model returns is removed before it is shown.
- **The offline engine follows the same findings.** Key workouts in a training block progress through each phase's load weeks (more repetitions or shorter rests, the same session length). Longevity sessions include a weekly heart-rate-guided 4 x 4 (cardiorespiratory fitness is the strongest fitness link to longevity), and long rides get fuelling advice.
- **"The science behind this"** under the coach's advice and the block summary lists the principles used, in plain words, with the evidence grade and the source (hover for the full reference).
- `server.js` is the shared Node.js server used by the Windows launcher and direct `node server.js --open` launches. It reads `.env` and exposes the same API.

## Bluetooth Devices

**Workout-aware ERG:** the cockpit's **ERG response** defaults to **Auto**, choosing settings for each interval rather than using one setting for the whole ride. Easy/endurance steps use a longer PowerMatch average and gentle corrections; tempo, SweetSpot, threshold and over-unders use stable corrections; longer VO2 / hard-start efforts use faster corrections. Hard bursts up to 30 seconds hold the proportional trim learned on steadier steps, so PowerMatch does not chase trainer lag. Targets change at the interval boundary, preserving the full recovery duration. Steady and Responsive overrides are saved on this browser; burst protection still applies. Display power smoothing is independent of resistance control.

**All workout types stay in ERG.** Auto adapts how power targets and meter corrections are handled; it does not switch trainer modes or recommend another mode. Cadence drills use gentle corrections and all adaptive profiles pause PowerMatch corrections briefly during rapid cadence changes so they do not compete with the trainer's own ERG response. Explicit low-cadence targets lower the stall threshold and the cadence needed for a restart. Short bursts and sprint steps hold the learned trim while following the prescribed ERG target. Paced tests use stable corrections at the prescribed power; a target-controlled test does not measure unrestricted maximum effort. A failed ramp-test step pauses instead of continuing at a reduced load; the Stand load reduction is unavailable on ramp-test efforts.

These are conservative software presets. Physical response and firmware behavior need checking on the trainer. Guidance: [TrainerRoad smart trainer modes](https://support.trainerroad.com/hc/trainerroad-support/articles/360024069532-smart-trainer-modes-explained), [Wahoo ERG guide](https://support.wahoofitness.com/hc/en-us/articles/4402565516946-A-Guide-to-using-ERG-mode), and [Wahoo Easy Ramp](https://support.wahoofitness.com/hc/en-us/articles/39167740791442-ERG-Easy-Ramp-explained). The per-profile numerical tuning is Apex's implementation choice. Run `node --test tests/erg-adaptive.test.js` for controller and workout-engine regressions.

The Devices drawer supports FTMS trainers/smart bikes, Cycling Power Service meters (pedals, crank, spider or hub), heart-rate sensors and the Wahoo KICKR HEADWIND fan. Measurements depend on what the device reports; a power meter does not have to report cadence or left/right balance. Existing Bluetooth assignments remain compatible.

- **Connect saved devices** reconnects one at a time. **Stop connecting** cancels the current attempt and remaining devices. Each saved device has Reconnect/Retry, Stop, Rename, Replace and Forget in Apex. Forget clears the app assignment; browser permission remains in browser site settings.
- A cancelled replacement keeps the current connection. An incompatible replacement keeps the previous device saved so it can be reconnected. A device already assigned to another role is rejected to avoid competing connections.
- The card distinguishes **receiving data**, **waiting for data**, **no skin contact**, **reconnecting** and **failed**. Trainer control is shown separately from the connection. Calibration is available only on a connected meter exposing its control point, while the ride is paused.
- **Measurement sources & PowerMatch** selects power and cadence independently. Auto prefers the power meter and falls back to the trainer; fixed selections do not fall back. Source preferences and changes during the ride are saved with the ride; each sample retains its power source. Source changes clear smoothing and PowerMatch memory. The existing ERG governor, speed/distance handling, calibration and diagnostics remain available.
- **Gears:** a Wahoo KICKR BIKE reports the gear it is in over its own Bluetooth service. The gear shows on the cockpit, in Zen, on the mini HUD, on the phone view and on the Android ride screen as front-rear (`2-7` of 2 × 12, 1 is the easiest); the bike sends positions, not teeth. A bike paired before this was added has to be paired once more, as the browser only opens services named when the device was chosen; the Devices card says so. Some bikes send the first gear only after a shift. On other trainers nothing is shown.
- **HEADWIND:** first pair it on the PC. Connecting sends no airflow commands. Manual control offers Off, presets and a 0–100% slider; sent commands and fan-confirmed airflow are shown separately. Optional Apex automatic cooling maps fresh HR (60–95% max HR) or power (40–120% FTP) to 20–100% airflow, using a trailing average (20 s for power, 10 s for HR) in 5% steps, changed at most once every 10 s so the fan does not hunt with every pedal stroke. It holds the last setting on pause or signal loss, uses no simulator readings, and returns to manual if a command fails. A manual adjustment overrides auto. Use Off when finished.
- **Phone:** the Devices screen reconnects saved devices, stops connection attempts, and offers fan presets and cooling-mode selection. New pairing still requires a click on the PC. Restart the local server after updating so it accepts the added commands.

The gear packet layout follows two public projects made for the KICKR BIKE SHIFT: [wahoo-kickr-bike-shift-display](https://github.com/stareat/wahoo-kickr-bike-shift-display) and [KickrBikeGears](https://github.com/Benyba/KickrBikeGears). `node --test tests/gears.test.js` checks it with simulated Bluetooth.

HEADWIND uses a proprietary adapter based on [WearWind's implementation](https://github.com/garanj/wearwind/blob/main/app/src/main/java/com/garan/wearwind/FanControlService.kt) and [BlueWind's service definition](https://github.com/octopusx/bluewind/blob/main/headwind/spec.py). Protocol behavior is covered by mocked regression tests; physical compatibility must still be checked on your fan/firmware. `node --test tests/bluetooth-updates.test.js` runs the connection, cancellation, replacement, source and fan regressions. The browser suite also checks focus, keyboard navigation and device controls.

## Backups (automatic)

Confirmed rides, profiles, preferences, health records and Strava restore points live in SQLite on your PC. Clearing browser site data leaves confirmed data intact; a new PC browser loads it from SQLite.

- The default Windows database is `%LOCALAPPDATA%\ApexVeloLab\apex.sqlite`; macOS/Linux use `~/.local/share/ApexVeloLab/apex.sqlite` (honouring `XDG_DATA_HOME`). Set `APEX_DATA_DIR` to choose another folder. Existing browser data migrates with a verified snapshot and a retained browser recovery copy.
- About 15 seconds after changes, and daily while the server runs, it writes a compressed snapshot containing all settings and every ride **with its per-second samples**. It reads the file back and compares it before publishing it, and removes older copies only after that. This runs on a separate thread, one ride at a time, so the length of your history does not hold up the app.
- Snapshots live in `backups/` beside the database. Retention keeps recent, daily, weekly, monthly, migration and before-restore copies. **Settings > Backups** shows save and backup status; **Back up now** makes a snapshot immediately.
- **Restore:** preview a listed snapshot or open a `.json.gz` / `.json` file in **Settings > Backups**. Confirming restore first creates a safety snapshot, then replaces the included state. Existing `data/backups/` files remain available. History's import zone remains available for merging ride exports.
- Storage and backup management are **PC-only**; database and backup files are never served as static files. Browser recovery copies retain unconfirmed saves and approximately five-second checkpoints for interrupted rides.
- For a second copy, set `APEX_BACKUP_MIRROR_DIR` to a USB, network or sync folder. Only verified snapshots are mirrored; keep the live database on a local disk. See [verification and practical limits](SQLITE-VERIFICATION.md).

## Settings

The **gear icon** in the header opens Settings - everything you set up once:

- **Rider** - FTP, weight, max / threshold heart rate and crank length (opens the rider profiles).
- **AI engine** - Claude, Gemini or ChatGPT, model and reasoning effort (low by default). The ✦ engine switcher at the top of the coach chat and on ride breakdowns changes the model on the spot (everywhere at once).
- **Apple Health** - live status, the address and token for Health Auto Export, and the setup steps with your PC's address filled in.
- **Backups** - save status, last automatic backup, **Back up now**, preview and restore, and backup-file import.
- **Phone view** - the iPhone app's address, and the live screen's.

## Apple Health: resting HR, HRV and sleep (Health Auto Export)

Your Apple Watch's **resting heart rate**, **HRV** (Apple's SDNN, in ms) and **sleep** reach the app through the optional **Health Auto Export** iPhone app, which posts them to this PC. They drive daily **readiness**, the **calendar recovery strip** and recovery trends. Optional AI requests may include recovery summaries; ordinary health import stays local.

**Setup (about 2 minutes, once):**
1. Phone view must be enabled (`Enable-Phone-View.bat`, see below) - the iPhone talks to the PC over your home Wi-Fi. Tip: give the PC a fixed address in your router (DHCP reservation) so the URL never changes.
2. In the app open **Settings > Apple Health** and copy the **URL** (e.g. `http://192.168.1.23:8080/api/health`) and the **token**.
3. On the iPhone install **Health Auto Export** (automations need its Premium tier) and allow it to read *Heart Rate*, *Resting Heart Rate*, *Heart Rate Variability* and *Sleep Analysis*.
4. **Automations > New automation > REST API**: paste the URL; add a header `Authorization` = `Bearer <token>`; data type **Health Metrics** with those four metrics; format **JSON** (version 2); date range **Since last sync** (the first time: the last 60 days, so readiness has a baseline straight away); sync **every hour**; turn it on. If iOS asks to find devices on your local network, tap **Allow**.
5. Tap **Manual export**, then **Check now** in Settings - *Last received* updates.

**Sync from History.** An open page of the app, on the PC or the iPhone, collects an export as soon as the iPhone has sent it; **History > Import & Sync > Sync health & sleep** checks at once. The card shows when the iPhone last sent data, the values of the latest day and how many of the last 56 days have sleep, HRV and resting HR. The PC cannot fetch data from the iPhone itself: for data still on the phone, or for older days, run **Manual export** in Health Auto Export first, then sync.

**How it works.** The server only stores what arrives (`data\health\inbox`, never served, git-ignored) - after checking the token; the app on the PC collects it at start-up, every 10 minutes and when Settings opens, folds it into one record per day and then lets the server delete the payloads. Every reading is keyed by its own timestamp (sleep by stage, start/end and source), so hourly exports that overlap, or the same data sent twice, never count twice. A new token (Settings) stops the old one working. Missed days fill in on the next sync (the phone must be on home Wi-Fi and the PC server running).

**Sleeping resting HR and HRV.** Both are taken from the night, not the whole day. Resting HR is the **floor of your heart rate while asleep** - the 10th percentile of the readings inside your sleep stages, so one bad low optical reading cannot set it and REM or restless spells do not lift it. It falls back to Apple's daily *Resting Heart Rate* on a night with fewer than 20 heart rate readings asleep. HRV is the average of the readings taken asleep (all of that night's readings, 18:00 on, when none were). Heart rate is kept only overnight (18:00-12:00). Nights from before *Heart Rate* was exported keep Apple's daily value, which usually sits a few bpm higher - so the resting HR baseline takes about 30 nights to be fully sleep-based.

**Readiness** (advisory - it never blocks a workout), against your own normal:
- **HRV:** 7-day average (log scale) against your 60-day normal range (mean +/- 0.5 SD); last night far below normal (more than 1.5 SD) counts too.
- **Resting HR:** today against your 30-day average - +5 bpm is a flag, +8 a strong one.
- **Sleep:** under 6 h (or 1.5 h under your average) is a flag, under 5 h a strong one.
- 0 flags = **green** (ready for threshold / VO2), 1-2 = **amber** (go easier), 3+ = **red** (Z1-Z2 recovery). Until 7 nights of HRV exist it shows *Building baseline (n/7 nights)*.
- It shows in the cockpit before Start, in Analytics and in the Coach; the AI coach (and the offline engine) turn a key session into endurance on amber and a recovery spin on red. Click the chip for the reasons.

## Training blocks (periodised plans)

Pick **Plan my training** in the coach chat and say what you want in your own words ("gran fondo in 10 weeks, no rides on Friday"); weeks, weekly hours, ride days and a long-ride day you name set the options, and the line under the ticks says what will be built (goal, weeks, days, hours, engine) and warns when a new plan replaces the current one.

Under **Options**, pick a goal, a length (4-12 weeks), the days you can ride, a long-ride day, a start date and your hours per week. The coach builds a periodised block, shown as a plan card in the chat and in full beside it:

- **3 load weeks + 1 recovery week** (about 45% less load, a short key session kept), and a final lighter week that ends with a **ramp test** to reset FTP and zones.
- **Progressive overload by a controlled CTL ramp** (3-4 CTL per load week by goal, none in the first week if you start fatigued). Volume grows toward your available hours instead of jumping to them.
- **Phase progression per goal**, e.g. Raise FTP: SweetSpot foundation -> threshold build -> threshold + VO2 peak; Longevity: aerobic base -> durability + aerobic power (weekly 4 x 4) -> consolidate.
- **Key workouts progress within a phase**: later load weeks add repetitions or shorten rests (more time in the target zone at the same session length); lighter weeks keep a short, sharp key session.
- **1-3 key sessions a week** (at most 2 while CTL is under 30), never on consecutive days (also across weeks) and never the day after the long ride; the other rides are easy, so most of the time stays in Zone 1-2.
- With Claude, Gemini or ChatGPT connected, the model designs the periodisation (week types, phases, weekly load, key-session types) and its reasoning is shown. The app always places the sessions on your days and enforces the rules above, and clamps the weekly load to a safe ramp. Without a key, the built-in engine plans the block on its own.

The sessions appear on the **Calendar** (dashed cards with a **Load** button that builds the interval workout for your FTP), and the block card shows planned vs done TSS per week and this week's sessions. **After every ride** (and after imports or syncs) the plan is re-checked against what you actually rode: sessions are marked done or missed, and the coach suggests adjustments that change nothing until you press **Apply**: move a missed key session to a safe day, ease the next key session when form (TSB) is below -25, shorten the next ride after a week well over plan, lighten the week after low consistency, or extend a key session when you are fresh and consistent. **Re-plan from today** rebuilds the remaining weeks with your current fitness and keeps the completed weeks. The block is stored in this browser.

## Send rides to Strava

After a ride, the workout summary has a **Send to Strava** button. It shows the result on the ride itself: **Sent to Strava** with a *View on Strava* link, **Already on Strava** if another app (Wahoo, Garmin, Zwift) uploaded the same ride, or **Not sent - upload failed** with the reason and a Retry button. The history table marks every sent ride with an orange *Strava ✓* chip linked to the activity.

**Already on Strava?** When a ride summary opens, the app first looks for the same ride in your Strava activities (a ride starting within 10 minutes, or overlapping at least half of it - runs and other sports never match). If it is there, for example uploaded by Wahoo, Garmin or Zwift, the panel says **Already on Strava** with the activity name and link, and there is nothing to send. **Check Strava** in the History toolbar does the same for every ride at once and reports how many were found.

**One-time setup (about 3 minutes):**

Creating your own API application requires a Strava subscription under the [current developer requirements](https://developers.strava.com/docs/getting-started/). For manual imports without API credentials, see [the local setup guide](LOCAL-SETUP.md#optional-connections).

1. Go to [strava.com/settings/api](https://www.strava.com/settings/api) and create an application. Any name and website work (e.g. `Apex Velo Lab`, `http://localhost`); set **Authorization Callback Domain** to `localhost`.
2. Copy its **Client ID** and **Client Secret** into `.env` as `STRAVA_CLIENT_ID=` and `STRAVA_CLIENT_SECRET=`, then restart `Launch-Apex-Velo.bat`.
3. Open any ride summary and click **Connect Strava**. Approve access (keep *Upload your activities* and *View data about your private activities* ticked - the second one lets the app see which rides are already on Strava). The window closes by itself and the app shows *Ready to upload as <your name>*.

The secret stays in `.env`; the access tokens are stored in `.strava-tokens.json` in the app folder (never served to the browser, listed in `.gitignore`) and are refreshed automatically. *Disconnect Strava* in the panel revokes access and deletes them.

**Share card.** Strava's API does not let personal apps attach photos (only partner apps such as Zwift can). So every send also draws the ride's [share card](#share-card-strava-instagram-messages) in the style you last picked (Full or Minimal), saves it to your Downloads and copies it to the clipboard. In the Strava activity choose *Add photos* and drop it in. *Copy image* / *Save image* in the panel repeat that at any time.

What is uploaded: the ride's FIT file (per-second power, cadence, heart rate, speed, distance and L/R balance, validated with Garmin's FIT SDK), the workout title, the trainer flag, and a short description (avg/NP power, IF, TSS, heart rate, balance, work). Only rides recorded with per-second data can be sent; summary-only imports cannot.

## Share card (Strava, Instagram, messages)

Every ride with recorded power gets a **share card**: a 1080 x 1350 portrait picture (4:5, shown uncropped on Strava and Instagram, saved at 2160 x 2700 as a high-quality JPEG). Open it from **Share to Strava** on the *Workout complete* banner or **Share card** at the top of any ride summary.

- **Full** - title with the interval pattern highlighted (for example *4x4 min* or *30/15*), distance, moving time and NP, the power and heart-rate traces, then the work intervals: up to 8 as average power with each one's peak heart rate, more as bars grouped into sets with the best one lit. A ride without targets shows its best 5 s / 1 / 5 / 20 min powers instead. A strip with cadence, TSS, IF and kJ closes it.
- **Minimal** - the interval pattern in large thin type, one edge-to-edge power wave with a thin heart-rate line, and six numbers.

Intervals come from the workout's own targets (steps within 80% of the hardest target); a lone effort well before the sets counts as an opener, not a repeat. Every number is the saved ride's.

**Sharing.** Where the browser can share files (Chrome on Android, Safari on iPhone, Edge/Chrome on Windows), **Share** opens the system share sheet: choose Strava to post the picture or add it to the ride, or Instagram, WhatsApp and so on. Otherwise **Download image** saves it; on Strava open the activity and choose *Add photos*. Strava's API does not let personal apps attach photos, so the picture always goes through the share sheet or the Strava app.

**In the Android app.** The same card and dialog; **Share** always opens Android's share sheet and **Download image** saves to Documents/ApexVelo.

**On the phone view (PC rides).** When a ride ends, the PC draws both styles and hands them to the phone view next to the FIT download (**Share card**). The phone page uses plain home-Wi-Fi HTTP, where browsers do not offer file sharing, so it shows **Save image**; then share the saved picture to Strava, or press and hold the picture and choose *Share*. Like the FIT file, the latest ride's cards are kept in the server's memory only (never on disk), and only the PC app can publish them.

The thin numerals use the variable Inter font (`vendor/fonts/inter-latin-wght-normal.woff2`, SIL Open Font License, same as the other Inter files).

## Sync from Strava (import your activities)

The **Sync from Strava** card in *History* imports your Strava activities for a date range into the history and the Calendar - outdoor rides, Zwift rides from other apps, gym sessions, walks, yoga.

1. Pick a range: the last **2 / 4 / 8 (default) / 12 / 26 weeks**, or **Custom dates** (from - to). The last choice is remembered.
2. Click **Sync from Strava**. The app reads the range from Strava and shows a **preview** - nothing is changed yet:
   **New** (will be imported) · **Linked** (already in the app, summaries combined) · **Refreshed** (edited on Strava) · **Removed** (deleted on Strava) · **Merged Strava duplicates** · **Needs review** (possible duplicates).
3. Press **Apply** to write it, or **Cancel**. **Undo last sync** (with the time of that sync) puts everything back.

**Refresh semantics.** A sync is a complete, repeatable refresh of the chosen range:
- Records imported from Strava (source *Strava*) inside the range are rebuilt from what Strava returns now: updated when you edited them on Strava (name, description, calories...), added when new, and removed from the app **only** when they no longer exist on Strava. Removals are listed in the preview and need Apply.
- Records outside the range are never touched.
- Rides recorded in this app are never removed; their Strava links are re-checked (a link to a deleted activity is reported, not changed).
- Matched rides, including already linked rides, use Strava distance and moving time (elapsed time if moving time is missing). Missing Strava values fall back to the original HealthFit/local summary. Local recordings and measured training load are retained; Strava fills missing summary metrics or power recordings. Preview lists combined/refreshed rides, and Undo restores the pre-sync records.
- Running the same sync twice: the second preview says **No changes**.

**Duplicates - three layers, in order.**
1. *Exact id:* an activity already linked to a ride (sent with *Send to Strava*, found by *Check Strava*, or linked by an earlier sync) is never imported again.
2. *Fuzzy match* (`js/velo-dedupe.js`): start time, overlap, duration, distance and energy - titles are ignored. The timezone rule only applies to HealthFit rides (they store local time with a `Z`) and only for this PC's UTC offset; a ride that is identical but 3 h later is a different ride. A duplicate (score >= 0.8) is not imported; the Strava id is linked to your ride instead (the app's ride with 1 Hz data always wins). A **possible** match (0.6-0.8) is never imported automatically: it waits in *Needs review* with **Import** / **It's the same**, and your answer is remembered per Strava activity.
3. *Within Strava:* the same session logged twice (e.g. Motra + your watch's "Strength Training" a few seconds apart) keeps the richer one (the description with the exercises); the other id is remembered as merged and never imported later.

**What is imported.** A record with source *Strava* and the Strava activity id. Rides get TSS from weighted average power / FTP when there is power, else from heart rate (hrTSS), else from duration at IF 0.65; estimated TSS is flagged (*est.* chip in History). The FTP / threshold HR used is stored with the record, so changing your profile later does not rewrite old imports.

**Second-by-second power.** For rides recorded with a real power meter (Strava's `device_watts`; never Strava's estimated power), the preview also fetches the ride's power stream - time, watts, heart rate, cadence, speed, distance - as 1 Hz samples (gaps of up to 5 s from "smart recording" are held; longer gaps are pauses and left out). NP and TSS are then computed from the samples (*power-stream*, not estimated), and the ride shows in the power curve and ride review like one recorded here. At most 30 streams per sync (one Strava read each), stopping early near the rate limit; the preview says how many rides still wait for power data and the next sync adds them. A ride without a power stream is marked once and not asked again. Imported rides are never sent back to Strava.

**Threshold heart rate.** Heart-rate TSS uses the optional *Threshold heart rate* in your profile. Left blank, it is estimated as 90 % of max HR and the record is marked as estimated; once you enter your real threshold HR, the next sync recomputes those estimated records (records that already used a real threshold HR are kept).

**Automatic sync when the app opens.** About 5 s after the app opens, it quietly reads your chosen range from Strava (the list plus up to 20 descriptions) and plans a sync. If the plan is routine - new, linked, refreshed or merged activities, with nothing to review and nothing deleted on Strava - it is applied straight away, with the same restore point as a manual sync (*Undo last sync* puts everything back) and a toast saying what changed. It never runs during a ride or while a dialog is open. A plan that would delete a record or needs a decision is not applied: a count badge appears on the *History* tab and the *Sync from Strava* button for you to review. *Import new activities automatically* turns the applying off (badge only); *Check Strava for changes when the app opens* turns the whole check off.

**Non-cycling activities.** Strength, walks, yoga and other sports are **non-cycling** activities: they appear on the Calendar with their own icon and colour and in History, but never in cycling analytics, the power curve (MMP), FTP or power charts. Strength sessions keep Motra's exercise list for the detail view and get a **strength load** from Strava's relative effort (capped at 60). It counts toward fatigue (ATL) - toggle **Count strength sessions in fatigue** - and toward cycling fitness (CTL) only if you tick the second toggle. A heavy leg day (squats, deadlifts, lunges... or a high strength load) counts like a hard day: the training block review suggests turning a key ride on the next day into endurance, and the AI coach does not prescribe a key session right after it. The coach and block prompts get one line on the strength sessions in the look-back window (count, dates, main lifts).

**Safety.**
- Strava is **read-only** for this feature: the sync only calls `GET /athlete/activities`, `GET /activities/{id}` and `GET /activities/{id}/streams`. No uploads, edits or deletes on Strava (tested - see *Tests*).
- Rides recorded here (cockpit, HealthFit, FIT imports - anything not from Strava) are never modified, replaced or deleted by a sync; the only change allowed is adding the Strava link.
- **Preview first:** nothing is written until you press Apply.
- **Restore point before apply:** the full history (localStorage + the IndexedDB ride database), the training block and the sync state are saved first; if that fails, the sync is aborted. Per-second samples are kept by reference, except for records the sync removes or whose samples it replaces - those samples are stored in full. The last 5 restore points are kept.
- **Atomic apply:** the complete new history is computed in memory and validated (no app ride lost or changed, no duplicate ids, counts add up), then written once (one database transaction). Any error: storage is rolled back to exactly the previous state and the error is shown.
- **Undo last sync** restores that restore point exactly (power streams a sync added are removed again, streams of records it deleted come back); rides you recorded after the sync are kept.

**Strava limits.** Strava allows 100 read requests per 15 minutes. One sync uses 1 request per 200 activities plus one per activity for descriptions and calories; details are cached (and re-read after 3 days) and at most 60 are fetched per sync, with progress shown. If the limit is reached, the preview says how many descriptions are still missing and the next sync adds them.

**Permission.** The sync needs *View data about your private activities* (`activity:read_all`). If your connection is older or that box was unticked, the app asks you to **Reconnect Strava** (Disconnect, then Connect Strava). Deleting an imported record in the app is allowed; the next sync of that range imports it again. *Re-sync HealthFit* / *Wipe & re-sync from folder* rebuild the whole history (Strava imports included) - run a Strava sync afterwards.

## iPhone app

Everything except riding, on your iPhone from anywhere over Tailscale, with the data on the PC: see [IPHONE-APP.md](IPHONE-APP.md).

## Phone view (ride in another room)

The PC keeps the Bluetooth sensors and runs the ride; your phone becomes a live screen and remote.

1. **One time:** double-click `Enable-Phone-View.bat` and click **Yes** on the Windows prompt. It lets the server listen on your home network and opens the port in Windows Firewall for *private* networks only. Your home Wi-Fi/Ethernet must be set to **Private network** in Windows settings. (Undo any time: `Enable-Phone-View.bat remove`.)
2. Start `Launch-Apex-Velo.bat` as usual and open the app on the PC, then **Settings > Phone view**. It shows a QR code and the phone address, e.g. `http://192.168.1.23:8080/live.html#pair=...`. The `#pair=` part pairs the phone: without it a device on the same Wi-Fi cannot see the ride, send commands or download ride files.
3. On the iPhone (same Wi-Fi, not mobile data) scan the code or open that address in Safari, then **Share > Add to Home Screen** for a full-screen "Apex Live" icon. **Unpair all phones** in the same place makes a new code if a link was shared or a phone lost.

Ask, Strava and saved data are only available to the app on the PC itself, never over the Wi-Fi. A paired phone can read the list of workouts and ask the coach for one; the PC does the asking, and the AI key stays there.

The phone has three main views: **Ride**, **Pedaling** and **Devices**. Tap the tabs or swipe sideways; the phone remembers the last view. Only Pedaling has a view switch. Each screen fits without vertical scrolling on small phones and in landscape.

- **Ride** - the compact clover puts power in the centre, with target watts, interval time left, heart rate and cadence around it. Power sits clearly inside the coloured ring; four-digit readings scale down. A slim row shows workout time left and elapsed time, with average power, distance and W′ remaining inline below. There are no Workout, Focus or Stats categories. The graph shows the whole workout with power, heart rate and cadence; tap it for the six-minute **Following** window. Tap power to choose Current, 3 s, 5 s or 10 s averaging.
- **Pedaling** - switch between **Balance** (measured L/R split, two-minute trend, cadence and power source) and **Stroke model** (the polar visual). The phone remembers this choice. Balance, power and cadence are measured; the lobe shape is illustrative.
- **Devices** - all four compact device cards are visible together, showing connection, reading, battery/signal and the existing connection/calibration actions. There are no device categories. **Airflow** on the fan card opens its cooling controls in a dialog. The header sensor dots also open Devices. Disconnect still needs a second tap; calibration is unavailable during a ride. Reconnection alerts work from every view.

**Connecting from the phone.** Bluetooth stays on the PC; the phone is its remote. A sensor you have connected on this PC before connects straight from the phone - even after a restart, because Chrome remembers which devices the app may use. A brand-new sensor needs **one click on the PC** the first time (browsers only open the Bluetooth list after a real click): tap **Pair on PC** on the phone, and the PC shows a *Your phone wants to connect...* banner with a **Pair now** button and a chime. After that the phone can connect it on its own.

Chrome forgets a sensor it has not seen for a few minutes (and every sensor when it restarts), and then refuses to reconnect it with *Bluetooth Device is no longer in range* - however close it is. So a connect from the phone listens for the sensor first (up to 12 s, even with the PC window minimised) and connects the moment it shows up: wake it before you tap (turn the cranks, put the strap on). A sensor that stays silent shows *Not found nearby* instead of three failed tries. This relies on Chrome's `chrome://flags/#enable-web-bluetooth-new-permissions-backend` (Enabled); without it the phone can only reconnect sensors picked since the PC page last loaded, and asks for **Pair now** otherwise.

Before you press Start (and while paused) the phone already shows live heart rate, power and cadence from connected devices; nothing is recorded until the ride runs.

**Ride without going to the PC.** With the server running (see [always on](LOCAL-SETUP.md#always-on)) the phone is enough, at home or over Tailscale:

1. If the app is not open on the PC, the phone says so and **Open it on the PC** opens it there, in a Chrome window of its own (Edge if there is no Chrome; `APEX_BROWSER` in the environment names another). The PC must be on, awake and signed in; a locked screen is fine.
2. **Choose workout** shows your library (types, search, your saved workouts), and under **Coach** you ask for a workout in your own words, or leave it empty and the coach decides from your form. It is made in the same coach chat as on the PC, so "shorter" changes the last one. **Use this workout** loads it on the PC.
3. **Devices > Connect all**, then **START**. **Disconnect all** (tap twice) lets every device go again, also one that is still connecting.

**Choose workout** takes the place of the step buttons before a ride and after one. A ride under way, also a paused one, is never replaced from the phone. Gym sessions are asked for in the app's Coach tab. `tests/phone-pick-browser.cjs` covers all of this.

**Controls on display.** *Settings > Ride screen* has a switch for each group of ride controls - **Intensity** (easier / harder), **Interval length** (−30 s / +30 s on the current step) and **Next step** - and the cockpit dock, Zen and the phone view show only the ones switched on. Keyboard shortcuts keep working for hidden controls.

A thin zone-coloured bar of the whole workout sits above the controls on every screen, with a needle showing where you are. The controls stay at the bottom of every screen, sized for sweaty fingers (60 px targets): **Start/Pause**, **-5 W / +5 W** (the middle shows the change from the plan in watts - tap it to go back to the plan), **Zen** and **Skip step** (tap twice to confirm). When a workout ends, the phone shows the **+5 min easy spin** offer with giant buttons too. Keep the Apex tab open on the PC (it can be minimised). Only devices on your private home network are accepted; anything else gets 403.

**Phone Zen.** Tap **Zen** in the bottom controls for a one-glance ride screen made for a phone on the bars. The interval countdown is the largest number. Power is the **3 s average** (steadier than the current reading) and shows on a bar centred on the target, with a status: **On target** within ±5%, otherwise **Push** / **Ease off** (**Under** / **Over** in ERG, where the trainer sets the watts), amber up to ±10% and red beyond. Heart rate and cadence sit below; the cadence tile turns amber with an arrow when you are more than 5 rpm off its target. A strip shows the whole workout with time left, and a line shows the next step. The screen takes the colour of the step's target zone. Start/Pause sits full width in the thumb zone, with −5 W / Skip (tap twice) / +5 W below it; the Ride screen switches for intensity and skip apply here too. Portrait and landscape (bar mount) fit without scrolling, and messages show at the top so they never cover the controls. **Exit Zen** returns to Ride. This replaces the phone's Stand button; the desktop Stand control stays available.

**No visible lag.** The PC pushes every ride second to the phone the moment it happens, and the phone keeps a request open that the server answers as soon as the new data arrives (long-poll), so the phone shows each update about 10-20 ms after the PC. Taps on the phone reach the PC just as fast: the PC keeps its own request open for commands, and each command is confirmed by the PC so it is never lost or applied twice.

**Download the finished ride on your phone.** After **Finish** (or the easy-spin offer times out), a **Download .fit** button appears on every phone screen. Tap it to save the completed activity, including its recorded power, heart rate, cadence, speed, distance and balance, directly to the phone. Your browser may ask you to confirm the download; on iPhone, find it in Safari's Downloads / the Files app. Keep the PC server running and the phone on the same Wi-Fi until the download finishes. Only the latest completed file is held in server memory; if a connection fails, the PC retries automatically. Restart the launcher and refresh both the PC and phone pages after updating. Run `node --test tests/phone-fit-download.test.js` to verify the download flow on both local servers.

**Instant taps.** A tap on the phone shows its result straight away (and buzzes) - +/-5 W, Start/Pause don't wait for the PC. The PC applies the command within a few tens of ms and its confirmed state replaces the prediction exactly when it arrives (each command has an id the PC acknowledges), so rapid taps add up correctly and nothing flickers. If the PC doesn't confirm within 4 s, the screen falls back to the real state. After the phone wakes or Wi-Fi comes back, it reconnects at once.

**Screen stays on.** Over plain http on your home Wi-Fi, iPhone Safari has no Wake Lock, so the phone view plays a tiny silent, invisible video - the technique the NoSleep.js library uses. It rewinds just before the end rather than looping (Safari does not hold the screen on for looping media) and restarts if iOS pauses it. Browsers only allow it after a tap, so tap anywhere once; the sun in the header lights up while the screen is being held on. If your phone still dims, set Settings > Display & Brightness > Auto-Lock to Never while riding.

## Security & privacy

- **Secrets live only in `.env`** (Anthropic, Gemini and OpenAI keys, Strava client secret) and `.strava-tokens.json`; both are git-ignored and the local server refuses to serve any dot-file, `.git`, the server scripts or helper scripts. The browser never sees a key.
- **The server only answers this PC and devices on your private home network** (10.x, 172.16-31.x, 192.168.x, link-local). This is checked on the real client address of every request, which a client cannot fake, so even on a public Wi-Fi nothing outside answers. Every page and data file, not just the API, also refuses requests made through another website's address (DNS rebinding), so no website can read your ride history. Open the app as `http://localhost:8080` on the PC and by the numbered address the launcher prints on the phone; a PC name such as `http://DESKTOP-ABC:8080` is refused. Do **not** forward port 8080 on your router - the app is not meant to be reachable from the internet.
- `Enable-Phone-View.bat` opens the port in Windows Firewall for **Private** networks only; `Enable-Phone-View.bat remove` undoes it.
- Strava history and restore points persist in SQLite and its snapshots; browser recovery copies remain available. Service tokens stay in `.strava-tokens.json`. These private files are never distributed.
- Personal ride history (`data/local-history.*`) is git-ignored; run `tools/parse_healthfit.ps1` to build your own from HealthFit `.fit` exports (set `HEALTHFIT_DIR` if they are not in `Downloads\HealthFit\HealthFit`).

## Data integrity rules

- **No placeholders.** Nothing is synthesised: no sine waves, no mock PRs and no default cadence, HR or balance. A channel that was not recorded shows `--` in the UI and is left out of the exports.
- **Imports are 1 Hz.** Many head units log a point only every few seconds ("smart recording"). FIT, TCX and CSV imports hold the last reading through gaps of up to 10 s, so every sample is one second and NP, power bests, medals and the FTP evidence are measured over the right durations; longer gaps are pauses and are left out.
- **Source hierarchy.** The Assioma pedals (CPS 0x1818) are ground truth for power, cadence and L/R balance. The KICKR (FTMS 0x1826) supplies speed, distance and ERG control. When the pedals are absent, the trainer's power takes over, and the power-source badge in the cockpit shows which device is live.
- **Distance.** With the KICKR connected, distance adds what the trainer's odometer moved each second. After a pause, a dropout or a trainer reboot (its counter restarts) it only re-syncs, so the total never jumps back and pedalling while paused is not counted.
- **PowerMatch.** In ERG mode the trainer target is trimmed by the pedal/trainer error. The trim is capped at ±45 W and moves at most 2 W/s. The Devices drawer shows the live trim.
- **ERG that never walls you.** `js/velo-erg.js` shapes every trainer target:
  - *Soft start* - only from a real standstill: Start, Resume, Skip/Jump or a trainer reconnect while you are not spinning begins at about half the target (or your current power, if higher). The trainer holds there until you pass 70 rpm, then ramps to target over 8 s. While you are pedalling every step change is instant, HIIT included.
  - *Stand* - **Stand 30s** (cockpit button, **S** key) eases the load 5 % for 30 s for an out-of-the-saddle break; the anti-stall guard and PowerMatch pause meanwhile, then it ramps back over 4 s. Tap again to end early.
  - *Anti-stall* - on a step above Z2, 3 s under 60 rpm *and* under 85 % of the target watts (or under 40 rpm) eases the load to 60 % of target (the pill reads *ERG EASED - SPIN UP*). Once you are back above 75 rpm it ramps to target over 6 s. Grinding a hard effort at low cadence while holding the watts is left alone, and a low-cadence drill lowers the thresholds to its own cadence target.
  - *Step lead* - an upward step is sent up to 2 s early so the flywheel's lag lines up with the real step, but never more than 10 % of the step it cuts into: a 15 s recovery loses at most 1 s, a 10 s one none. Downward steps are never early, so hard efforts are never cut short.
  - *PowerMatch* - the trim is a pedal/trainer calibration, so it carries to the next step in proportion to the new target (short intervals start already matched). After any target change it waits 6 s before adjusting, it is off during a ramp, and it never adds watts while cadence is low, so it can't overshoot a step or deepen a stall.
- **The simulator never touches a real ride.** It switches off as soon as a device connects, and once a ride has used real hardware a dropout is recorded as no power (`NONE`), never filled with simulated values.
- **Heart rate.** A strap reporting no skin contact or 0 bpm (a Polar H10 does this while the electrodes are dry) shows `--` and is not recorded; the last value is never frozen on screen.
- **Apple Health.** Recovery values appear only for days that have them - no carrying forward, no averages dressed up as a day. Implausible readings are dropped (resting HR outside 25-130 bpm, HRV of 0 or above 300 ms, more than 20 h of sleep); several sleep sources for one night are never added together: every minute counts once, the source with stages and the most sleep describes the night, and another one only adds a nap the first did not record. A night cannot hold more sleep than the time between falling asleep and waking up; a total that does (two recordings added up before they reached the app) is brought back to it, also for nights stored earlier.

## Features

### Riding
- **Cockpit.** Tabular-mono telemetry with no numeric jitter. The interval track is a HiDPI canvas with a 60 fps interpolated playhead, Coggan Z1–Z7 colours, hover tooltips and click-to-jump. Smoothing pills are 1 s, 3 s, 5 s and 10 s.
- **Zen mode.** A halo shows target compliance: lime within ±5%, amber under, cyan over. There is an optional cadence halo and a heart-rate strain gauge. Toggle with `H`.
- **BLE resilience.** Each device has its own connection slot and a serialised write queue. A first connection is tried up to 3 times (Windows often rejects the very first GATT connection to a Polar strap or power meter) and times out after 15 s instead of hanging; if it still fails, the toast gives the real reason and what to check. After an unexpected link loss mid-ride the app reconnects with exponential backoff (1 s, 2 s, 4 s … capped at 30 s, ±15% jitter, 8 attempts). A reconnect that Chrome refuses with *no longer in range* (it has not seen the device in a scan lately) watches the device's advertisements for up to 12 s first, then connects.
- **Live device preview.** As soon as a device connects, its live values show in the cockpit (and Zen mode) before you press Start, while paused and after a ride: heart rate and HR zone from the strap, and power, W/kg, cadence and L/R balance from the pedals (or the KICKR). This is display only: nothing is recorded, and the ride clock, averages, NP/TSS and distance do not move until you start. A device that stops sending shows `--` again.
- **Ride safety.** The screen is kept awake while riding (Screen Wake Lock), and closing or reloading the tab during a ride asks first. So does the stop button: the ride goes on while it asks, and a ride under 5 minutes can also be discarded. A phone sync during a ride is saved at once and shown when the ride is over.
- **Devices drawer.** Shows battery, RSSI, link state, the commanded ERG watts and the PowerMatch trim for each device. RSSI appears only where the browser supports `watchAdvertisements`; otherwise it shows `--`.
- **Pedal calibration.** A 3-second countdown, then the CPS **Start Offset Compensation (op code 0x0C)**. A toast shows the offset the pedals return, and the last offset is kept.
- **Drift-free clock.** A Worker-driven 1 Hz tick keeps timing accurate when the tab is in the background and resyncs after sleep.
- **Live W′ balance.** A cockpit card shows how much of your anaerobic reserve above critical power (W′) is left, second by second: it drains above CP, recharges below it (pauses recharge too), shows *empty in m:ss at this power* while you are above CP, and counts the matches you burn. It uses the CP model of your last 90 days at the moment you start (see *Power & critical power*); without a model it says what it needs instead of guessing.
- **Loaded workout summary.** Above the interval graph, see the workout name, total duration from its actual steps, and expected average watts across all targets, including warmup, recoveries and cooldown. Values follow your FTP, ERG bias and step edits; adding or shortening time updates the plan too. The live average below remains your measured ride power.
- **Audio cues.** 3-2-1 countdown beeps before every step change, a "go" tone on the change and a fanfare at the end. Mute with the speaker icon or `M`.
- **+5 min easy spin.** When the last step ends, the ride keeps going on a 5-minute easy spin (45 % FTP) and a prompt offers **+5 min easy spin** or **Finish now** for 10 s (on the PC and the phone). No answer = finish: the extra step is dropped and the workout is saved as completed. Accept, and at the end of the spin you are asked again.
- **On a phone browser.** The six pages are a tab bar at the bottom, History shows each ride as a card, and Workouts shows the first 12 with a button for the rest.
- **Keyboard.** Space start/pause, Tab or -> next step, `S` stand break, `Z` Zen, `F` fullscreen, `P` mini-HUD, `M` mute; the full list is behind the keyboard icon.

### AI Coach: one chat for questions, workouts and plans
Everything AI happens in one conversation on the **Coach** tab (on the phone, the **Train** tab opens on it). Above the message box is a four-way switch; one is always picked, and it shows a tick:

- **Ask about my training** - questions, analysis and advice from your own data (see *Questions about your training* below).
- **Create a ride** - one session for the trainer, from your form, history and your own words.
- **Create a Hevy workout** - lifting sessions built, tailored or updated from your plan, lifts and own words, ready to send to Hevy (see *Hevy workouts from the chat* below).
- **Plan my training** - a 4-12 week periodised plan on your Calendar (see *Training blocks* below).

Type in your own words and press the button (Ask / Create ride / Create workout / Build plan). An empty message with **Create a ride** ticked leaves it to the coach: today's session from your form alone.

- **Results land in the thread as short cards.** A workout card shows its name, time, TSS and peak watts, the profile and one line on how to ride it; one **Details** holds the description, the steps, *Why this workout* (fitness and fatigue), *The science behind this* and the coach's reasoning. **Load into cockpit** loads it into the cockpit ready to start (on the phone it opens the Ride screen with it loaded, without starting the ride), **Save** adds it to your library, **Change it** ticks Create a workout so your next message ("shorter", "no VO2") changes it, and the refresh button (**Another one**) builds a fresh one from the same request. A plan card shows its weeks and dates, a bar per week and the summary, with **View plan** and **Calendar**; the sessions are on the plan itself.
- **Everything connects.** Each turn sees the chat so far: a question can follow a workout ("why that one?"), **Make it a workout** under an answer that describes a session builds it, and "make it shorter" after a workout changes that one. Workouts and plans the coach built count as its turns when you ask the next question.
- **Your words set the options.** A session length in the message ("60 min", "1.5 h"; never an interval such as "2x20 min") sets the workout length; weeks ("10 weeks"), weekly hours ("6 hours a week"), rides a week ("4 rides a week"), days off ("no rides on Friday", "except Tuesday and Thursday") and a long-ride day ("long ride on Saturday") set the plan. The line under the ticks shows what will be built, with what came from your message in bold, and your message says *Set from your message* afterwards.
- **Options** (the line under the switch; on the phone, the gear beside it) hold the rest: the period the coach reads for questions and *What the AI sees*; the goal (FTP, Longevity, VO2max or Balanced, shared by workouts and plans), length, focus and history look-back for a workout; the weeks, ride days, long-ride day, start and weekly hours for a plan.
- **Without an AI key** questions need one, but workouts and plans are still built by the offline engine from your form and the options (it cannot read your words; the line under the card says so and links to the AI settings).
- **Ways in.** The Workouts tab's **Create with the coach**, a ride's **Discuss with the coach** (the question is ready, the period covers the ride), the plan card beside the chat and, on the phone, the line above the chat (**Workout for today** builds one in a tap) all lead here; on the phone the chat is the Train tab's home. Clicking a planned session on the Calendar opens the plan.
- **Beside the chat** (below it on narrow screens; on the phone, Train's **Plan** page) are today's session from your plan, the plan itself with its suggestions, re-plan and delete, and **What the coach sees**: readiness, form, fitness, fatigue, the last 7 days, FTP, volume, intensity mix, last hard and long ride and power profile.
- **All sports, one by one.** For a question the coach gets every activity of the chosen period: rides, runs with pace and heart rate, gym sessions with each set, and how each lift moved. On the PC, and on a phone that uses the PC's AI key, it can also look up exact rows of the whole history (second-by-second rides, every set, every health reading) in the local database, read-only. A phone with its own key and no PC gets the chosen period only.
- **Goals:** FTP, Longevity (Z2/durability, a weekly 4 x 4 and strength work), VO2max and Balanced.
- **Context from your real history.** 28-day hours per week, intensity mix, CTL/ATL/TSB, days since the last hard and last long ride, and a power-profile type from your all-time MMP curve. Your words come first (up to 4,000 characters with the chat so far): what you ask for is built, and the coach says so when your data argues against it.
- **Claude, Gemini or ChatGPT (Claude Opus 5.5, low effort by default).** The summarised reasoning trace is under each workout. The assessment speaks to you directly and quotes the rides and numbers behind each point.
- **Offline engine.** Builds a workout sized to the requested duration: sweet-spot blocks, threshold under/overs, 4×4 VO2 (heart-rate guided for Longevity) or Rønnestad 30/15. IF and TSS are computed from the intervals, not estimated. See *Evidence-based sport scientist* above.
- **Recent ride insight in the prompt.** From rides with recorded power, the coach (Claude/Gemini, and the offline engine's advice) gets: the last hard session's interval diagnosis (and its saved AI breakdown), the Pw:HR drift of recent steady rides, new power bests over an earlier best (5 min and longer), and an FTP suggestion you have not applied yet - so a session type that faded is re-paced, aerobic work stays steady while drift is high, and targets reflect a proven FTP.
- **Made for keyboards and screen readers.** The switch is a radio group (arrow keys move it), Esc closes the options, the send button waits for a question, and a status line announces answers and finished workouts and plans instead of the whole thread being read again.
- The chat (questions, answers, workout and plan cards) is kept on this device; **Clear** next to the message box starts over after asking (a plan stays on your Calendar).

### Hevy workouts from the chat (Create a Hevy workout)
Say what you want: "push day, 45 minutes", "tailor today, I have a long ride tomorrow", "all of this week's lifting sessions", "swap the bench press". Asking for a gym session under **Ask** or **Create a ride** works too.

- **What the coach reads:** your words and the chat so far, My Training, your lifts of the last four months, today's check-in, recovery, the last 14 days, the exercises and routines in your Hevy account, and your own plan if you pasted one.
- **What you get:** a card with exercises, sets, reps, weights, supersets and the reason for each weight. **Change** or a message like "make it shorter" changes it. The coach may also ask you something first.
- **Checked before you see it.** Exercise names must be in your Hevy list. A weight far above what you have lifted is brought down and the card says so, unless you typed that number yourself. A lift with no record gets no made-up weight.
- **Send to Hevy** (or type "send it to Hevy") saves it under **Routines** as "Apex: Push day". Nothing is sent before that. A changed session with the same name updates its routine. Your own routines are read, never changed.
- **Start from** (Options) picks one of this week's planned lifting sessions, or something new outside the plan. A tailored planned session replaces the planned one in My Training when you send it or press **Use in My Training**.
- **Your own plan** (Options): paste any plan, up to 30,000 characters. The coach finds the week and day in it and tailors from there. It is also read with questions and rides.
- Without an AI key you get the planned or next lifting day, which can still be sent. Timed exercises such as planks cannot be sent.

### Questions about your training (Ask about my training)
- **Pick a period** under Options (7 days, 4 weeks, 6 weeks, 3 months, 6 months, 1 year, all history or custom dates) and **ask in your own words** - or tap a suggested question such as *Am I recovering well enough?* Follow-up questions keep the conversation; changing the period mid-chat applies from the next question and the thread notes it.
- **What the AI sees** is a compact text summary of that period, built on your PC from measured data only: rider settings, today's fitness / strain / freshness, the CP model, period totals against the period before, a week-by-week table, power bests (period and all-time), time in power zones, efficiency and heart-rate drift, pedal balance, FTP changes, weekly resting HR / HRV / sleep from Apple Health, other activities, and one line per ride. Open **What the AI sees** under the period to read the exact text. Very long periods list fewer of the oldest rides (the totals still include them).
- **Answers** are short and plain-English, with the numbers that back them; they are not medical advice. Copy any answer with one click; **Clear** starts over. The chat is kept in this browser only.
- **Internet search.** The coach also answers general questions and looks things up online when an answer needs it (race dates, products, research, weather, news). Sources are links in the answer. Each search is a separate request that holds only the search words, never your training data, and uses your AI provider's own web search, which the provider bills per search on top of the tokens; a question uses at most 4. Turn it off under **Options > Search the internet when a question needs it**. It works through the app's server (also from a paired phone); the Android app on its own key and the PowerShell fallback server answer without it.
- **Engine:** the same Claude, Gemini or ChatGPT model and effort chosen in **Settings > AI engine**; the key stays on the local server. The summary is sent as a cached block, so follow-up questions about the same period cost less. On Claude Opus 5.5, if the safety system declines a request, the server lets Claude answer with the default fallback model instead of failing (the request carries `fallbacks: "default"`); older API versions that reject this are retried without it.

### Analytics - progression dashboard
One **time range for the whole page** (6 weeks, 3 months, 6 months, 1 year, All) and six tabs, one on screen at a time: **Summary**, **Fitness**, **Power**, **Health**, **Strength** and **Run / Walk**. Click a tab, use **1-6** or **[ ]** on the keyboard (arrow keys inside the tab bar); the app remembers the last one. Each tab shows its two or three main cards; everything else is under a **More detail** fold at the bottom of the tab, which stays open or closed as you left it.
- **Summary** - four key numbers, each with its trend and one plain sentence: **Fitness** (CTL, change in 6 weeks), **Form today** (TSB and its zone), **FTP** (with W/kg) and **Last 7 days** (hours, rides, TSS and the load change vs the week before). Tap one to open its chart. Below: *Your week* in three sentences (or written by the AI engine), the readiness ring when health data is set up, *Also worth knowing* (new power PRs, CP vs FTP or the 20-min peak, the intensity pattern, the EF trend, resting HR / HRV - only what the key numbers do not already say) and the **records** board (best NP, longest ride, biggest TSS, most kJ, best week, streak).
- **Where things are.** Fitness: today's fitness / form / ramp rate, the PMC and weekly load; *More detail* holds the training year, time in zones, intensity mix, the ride scatter, efficiency factor and decoupling. Power: the power duration curve, power profile and FTP history; *More detail* holds the critical power model, CP & W′ over time, *FTP over time* and left / right balance. Health: the tiles, heart rate, HRV and sleep; *More detail* holds the rest.
- **Interactive charts.** Legend chips show or hide a series (the axis rescales). With a mouse, drag across the PMC, CP & W′ history, EF, resting HR / HRV or balance chart to zoom into those dates; double-click or *Reset zoom* to go back. On a touch screen the first tap reads a day or ride and a second tap opens it. In a ride review, drag across the ride plot to get the averages of that part, and zoom into it. The expand button on a chart card opens it full-window (Esc closes); the pin button puts it on Summary.
- **Plain English everywhere.** Every acronym and metric in the app has a short plain-English line under its name (*TSS - workout load score*, *CP - your long-effort limit*, *W′ - burst energy reserve*) and its full name on hover. They come from one shared glossary (`js/velo-glossary.js`) that matches *Settings › Training terms explained*.
- **Fitness strip:** fitness (CTL) and fatigue (ATL), form (TSB) with its zone, and **ramp rate** (CTL gained in 7 days - above ~7/week is flagged as injury/illness risk).
- **Fitness:** the PMC (coloured form bands, daily TSS bars, tooltips and a form badge: Fresh, Productive, Optimal, High Fatigue or Overtraining) and weekly TSS / hours / kJ / rides with a 4-week average and KPIs vs the previous period, or **Zones**: hours per power zone each week, stacked; click a week to list its rides.
- **Power:**
  - **One ride, counted once.** A ride stored twice (the Strava import and the HealthFit file of the same activity, linked by the Strava activity id) counts once in fitness, totals, curves and estimates. The copy with second-by-second power is the one used; both stay in your history.
  - **Power duration curve** on a log-time axis from 1 s to 4 h: your best for every duration in the page range, the all-time best (HealthFit archive included), the same-length period before (dashed) and the **CP model** (dashed amber); during or after a ride also *This session*. Move over the curve (or slide a finger, or use the arrow keys) to read any duration; a click holds it: this period (W, W/kg and the ride that set it - click to open it), all-time, the change vs the previous period, the model's value and this session as % of your PR. **W | W/kg** toggle, and *Show the curve as a table*.
  - **Critical power model** from the best efforts of the last 90 days: **CP**, **W′** (kJ and J/kg) and **Pmax**, CP vs your FTP, an **estimated VO2max** from your best 5 min, the fit error, and *how long W′ lasts* at 105-150% of CP. It tells you when the window lacks all-out efforts (W′ then reads low) and, without a model, exactly what it needs.
  - **CP & W′ over time:** the model refitted along the range (each point uses the 90 days before it) in two lanes, with the FTP in use for comparison.
  - **Left / right balance per ride:** average left-leg % per ride, measured by the pedals, with the usual 48-52 % band shaded and a 10-ride average line.
- **Intensity distribution** (Fitness › More detail): time in each power zone over the range (from second-by-second power, each ride against the FTP it was ridden with), the 3-zone split (low < 75 %, moderate 75-105 %, high > 105 % FTP), the **polarization index** and whether the period was polarized, pyramidal, threshold-heavy or high-intensity heavy.
- **Aerobic efficiency** (Fitness › More detail): **efficiency factor** (NP / average HR) of steady aerobic rides only (Z2 to tempo, VI <= 1.06, 20 min+) with a 30-day average line - rising = more watts per heartbeat; and the **Pw:HR decoupling trend**. Resting HR and HRV are in *Health*.
- **Power profile** (Power): 5 s, 1 min, 5 min, 20 min - best of the last 90 days vs the 90 days before, W/kg, and a **PR** badge only when it beats everything before (HealthFit archive included).
- **FTP** (Power): **FTP history & monthly peak NP** (bars: highest-NP ride per month; amber line: the FTP in use and your logged FTP changes; green triangles: months where a ride proved an FTP within 5 % of yours or above) with the implied FTP of every method beside it, and **FTP over time** (the experimental Power + Heart Rate estimate, see `docs/FTP-HISTORY.md`).
- Fitness › More detail also holds the **intensity mix** (hours by ride IF) and every ride as NP vs duration (click a dot to review it).
- **Health:** every daily health value with data (Apple Health on the PC; intervals.icu in the Android app): tiles with the 30-day average against the 30 days before, resting and sleeping HR, HRV against its rolling normal range, sleep and its stages, a sleep timeline, the sync app's scores, stress index, breathing, SpO2 and weight, how next-morning HRV, resting HR and sleep follow the previous day's TSS, and a correlation explorer for any two measures.
- **Run / Walk:** runs, walks and hikes from Strava or imported files, together or apart: distance, sessions, moving time, pace, longest session and metres per heartbeat against the period before; distance, time or sessions per week with a 4-week average (click a week to list its sessions); pace, heart rate or distance per heartbeat of every session; all-time records with an estimated 5 km time (Riegel, from your best run of 1.5 km or more); and the session list. Paces are averages of whole sessions - there are no splits.
- **Ride review.** Each ride opens in a modal with a completion banner, comparisons against the last 90 days, peaks versus PRs, time in zone, interval execution and prev/next navigation. Rides with second-by-second power also get:
  - **Power analysis:** variability index, efficiency factor, **work and time above CP**, **W′ low point** (the deepest dip: kJ, % and when), **matches** (W′ drops of 2 kJ or more) and **TRIMP** (Edwards). W′ uses the CP model on the ride's date; if the ride beat the model, it says so.
  - **Ride plot:** power (with target and a CP line), **W′ balance**, heart rate and cadence in stacked lanes on one time axis. The drawing is decimated for speed (peaks kept); the readout under the pointer reads the exact second from the full data.
  - **Time in zones:** power and heart-rate zones side by side as labelled bars.
  - **Ride power curve** against your best of the 90 days before and the model, and the **power distribution** (time per 25 W band, coloured by zone).
  - **Quadrant analysis:** every pedalling second as pedal speed (cadence x crank length) against average pedal force, split at CP and your average cadence, with the % of time in each quadrant (grinding, sprinting, easy, spinning). Set your crank length in the rider profile (blank = 172.5 mm).
  - Also: the **longest stretch held on target** (+/-5 %, 3 s power), **cadence & average torque** (N·m while pedalling), and **heart-rate recovery**: the bpm drop in the 60 s after each hard effort that took HR to 85 % of max or more, flagged when it slows on later repeats (you keep pedalling in ERG, so compare repeats within a ride, not rides).
- **Highlights: PR medals.** Best power for 5 s, 1 min, 5 min, 20 min and 60 min against rides *before* this one: **gold** = all-time best (including the HealthFit archive), **silver** = best this year, **bronze** = best in the last 90 days. Shown in the ride review and as chips in History.
- **Aerobic decoupling (Pw:HR).** Measured on the longest steady part of a ride, so a warm-up ramp, cool-down or hard finish is left out (at least 20 min and half the ride after the warm-up, variability index at most 1.05, 90 % of its minutes within 20 % of the average power, both halves within 3 % power): power per heartbeat, first half vs second half. Four bands: **3.5 % or less = base consolidated**, under 5 % = coupled, 5-8 % = mild drift, over 8 % = decoupled (fatigue, heat or dehydration). **Interval rides** get their own measure: heart rate at the same power, first against last matching effort (2½ min or longer; with four or more the first is left out as warm-up; 30/15s count as one long effort). Under 2 % = held, 2-6 % = usual, over 6 % = strong; these are rules of thumb and separate from the 5 % line. A ride with neither says why it is not measured.
- **FTP suggestion - only when a ride proves it.** Estimate = best 20 min x 0.95 or best 60 min, whichever is higher; it must beat your FTP by 2 % and 3 W, and the 20-min effort must be steady (not sprints). If heart rate shows a hard effort (>= 85 % of max HR or >= 90 % of threshold HR), one ride is enough; otherwise a second ride within 21 days must confirm it and the lower value is suggested. **Update FTP** changes the profile in one click; **Not now** is remembered and you are only asked again for a higher value.
- **Interval diagnosis.** For every hard step (88 % FTP and up, numbered *Interval 1, 2...*): on target or not, cadence fade, heart-rate drift inside long steps (after the first 3 min, while heart rate still catches up) and across matching efforts - computed offline, free. **Ask the AI coach** sends only that step table (no raw data) to your AI coach at **low** effort (the cheapest level, whatever the coach card is set to) and saves the answer with the ride, so reopening it costs nothing.
- **Pedal balance.** Only measured L/R balance is shown (cockpit, phone, Analytics). The Assioma pedals over Bluetooth do not send torque effectiveness, pedal smoothness or force per crank angle, so the app shows none of those (the old Biomech tab and its simulated charts are gone; the pedal polar view lives on the phone, labelled MODEL).
- **Exports.** FIT (binary, CRC-checked, per-second records including L/R balance), TCX (with TPX extensions) and CSV (with a named header, which the importer reads back). Rides that have only summary data export only a summary.
- **Calendar.** Rides are bucketed by local date. It shows YTD monthly bars and all-time totals. With Apple Health set up, every day shows a **recovery strip** - a readiness-coloured bar and resting HR (♥), HRV (∿) and sleep (☾), each coloured against your own normal (hover for the details) - and the week / month / year shows average resting HR, HRV and sleep with the change vs the previous period. Future days show only the plan; days without data show nothing. A dated plan of your own is tracked here, planned against done, and can adjust itself: see [YEAR-PLAN.md](YEAR-PLAN.md#in-the-calendar).

## Architecture

```
index.html            App shell, SVG icon sprite, all views
Launch-Apex-Velo.bat  Double-click launcher (creates .env if absent, starts the server)
start_server.ps1      Windows entry point: resolves runtime and starts the shared server
server.js             Shared Node 24+ server: static files, storage, coach, Strava, health and phone APIs
scripts/resolve-runtime.ps1  Checks Node/SQLite or downloads a verified portable runtime
scripts/sqlite-store.cjs     Transactional SQLite storage and verified snapshot backups
scripts/sqlite-analytics.cjs The same data as tables to look things up in: per second, lap, set, night and reading
scripts/ai-tools.cjs         The read-only lookups the AI coach may make in those tables
scripts/web-search.cjs       The coach's internet search, with links to its sources
scripts/store-rules.cjs      What rides, settings and restore points must look like to be stored
scripts/ride-summaries.cjs   Per-ride summaries for the analytics, kept beside the rides
scripts/snapshot-file.cjs    Writes and checks snapshot files a ride at a time; snapshot-worker.cjs runs it on a thread
.env.example          Template for .env (API keys, coach provider/model/effort, port)
css/style.css         Design system (obsidian/slate tokens, glass surfaces, responsive breakpoints)
css/fonts.css         Local Inter / JetBrains Mono fonts (no internet needed)
vendor/               Chart.js 4.4.1 (MIT) and the font files (SIL OFL), with their licences
sw.js                 Network-first service worker (bump CACHE_NAME when files change; never caches /api/)
data/                 local-history.json/.js - HealthFit archive + all-time MMP; backups/ - automatic backups; health/ - Health Auto Export token + inbox
js/
  velo-metrics.js     Pure maths: zones, NP/IF/TSS, MMP, form bands, backoff, compliance
  velo-db.js          IndexedDB recovery and legacy persistence
  velo-storage.js     SQLite migration, confirmed saves, retry outbox and interrupted-ride recovery
  velo-ble.js         Web Bluetooth: CPS, FTMS, HRS, battery, RSSI, reconnect, write queues
  velo-erg.js         ERG governor: soft start, anti-stall, step lead, stand break, PowerMatch
  velo-insight.js     Post-ride maths: decoupling, PR medals, FTP evidence/suggestion, interval diagnosis
  velo-clock.js       Worker-based drift-free 1 Hz clock
  velo-sim.js         Hardware simulator
  velo-analytics.js   Rolling MMP, PMC history
  velo-progress.js    Weekly aggregates, KPIs, records, coach profile
  velo-importer.js    FIT / TCX / CSV import (recorded channels only)
  velo-export.js      FIT / TCX / CSV export
  velo-sport-science.js  Graded evidence base, AI evidence brief, citation check, progression steps
  velo-ai-coach.js    Goals, context, offline engine, week plan, Claude/Gemini prompt
  velo-training.js    My Training: one week of lifting, riding and running, next weights, run steps, daily easing, suggestions, progress (pure)
  velo-year-plan.js   A dated plan of the rider's own: file, weeks, weights and lengths that follow what was done, suggestions (pure)
  velo-plan-coach.js  The coach that updates that plan: prompt, check of every proposal, review without an AI (pure)
  velo-block-planner.js  Training blocks: periodisation, session placement, post-ride review
  velo-workouts.js    Workout library
  velo-biomech.js     Pedal-stroke polar view (phone Pedal screen)
  velo-health.js      Apple Health: payload parsing, per-day de-duplication, readiness, calendar flags (pure)
  velo-trends.js      Dashboard maths: efficiency factor, ramp rate, power profile, balance trend, sparklines (pure)
  velo-power.js       Power maths: 1 s-4 h mean-maximal curve, CP model (CP, W', Pmax), W' balance, matches, TRIMP, quadrant analysis, polarization (pure)
  velo-sound.js, velo-pip.js, velo-folder-sync.js
  app.js              Orchestrator: state, tick loop, cockpit, Zen, BLE events, calibration
  app-analytics.js    PMC, FTP and weekly progression charts, page range (mixin)
  app-chart-kit.js    What the Analytics charts share: nearest-day tooltip, date ticks, tap-to-read, drawing only what is on screen
  app-pdc.js          Power duration curve (mixin)
  velo-run-walk.js, app-run-walk.js  Analytics > Run / Walk: the maths (pure) and the panel (mixin)
  app-dashboard.js    Analytics dashboard: key numbers, fitness strip, power profile, CP model card, CP history, intensity distribution, EF / recovery / balance charts (mixin)
  app-ana-studio.js   Analytics modules: dock with live values, panels, drill-down, What changed feed, legend toggles, drag-to-zoom, expanded charts (mixin)
  app-power.js        Per-ride power cache, CP model at any date (memoised), live W' balance in the cockpit (mixin)
  app-ride-analysis.js Ride review power analysis: ride plot lanes, W' metrics, zones, ride curve, distribution, quadrants (mixin)
  velo-glossary.js    Plain-English meaning of every acronym / metric, shown under labels and as tooltips
  velo-ask.js         Questions: period windows and the training-data summary the AI answers from (pure)
  velo-coach-chat.js  Coach chat: the three modes, options from the rider's words, workout lines, the chat as context and as API turns (pure)
  app-coach-chat.js   Coach chat: one thread for questions, workouts and plans, the message box, workout and plan cards, ways in (mixin)
  app-ask.js          Questions: period picker, the data summary, the engine warning (mixin)
  app-health.js       Apple Health pickup, storage, readiness chips, calendar helpers, Settings panel (mixin)
  app-settings.js     Settings screen (mixin)
  app-history.js      History, ride review, exports, calendar (mixin)
  app-coach.js        AI engine settings and switchers, the coach's live numbers, evidence list, markdown renderer (mixin)
  app-block.js        Training plan options, the plan beside the chat and planned sessions on the calendar (mixin)
  app-training.js     My Training page, check-in, planned sessions on the calendar, the plan for the coach (mixin)
  app-plan-calendar.js  the dated plan in the Calendar: planned and done, goals, changes with undo (mixin)
  app-year-plan.js    My Training with a dated plan: file, year ridge, coach card, weekly review, coach chat (mixin)
  app-strava.js       Send to Strava: upload, status per ride, share card for the activity (mixin)
  velo-dedupe.js      Fuzzy duplicate detection (start, overlap, duration, distance, energy)
  velo-strava-sync.js Sync from Strava: range, 3-layer dedupe, power streams, refresh plan, validation (pure logic)
  app-strava-sync.js  Sync from Strava UI: preview + streams, restore points, atomic apply, undo, background check (mixin)
  app-insight.js      Ride review highlights, FTP update + log, History medals, AI interval breakdown, drift trend, coach insight (mixin)
  app-ride-detail.js  Second-by-second samples loaded per ride, and let go again (mixin)
  app-backup.js       Storage/backup status, snapshot creation, preview and restore (mixin)
test_suite.html       In-browser test suite
tests/strava-sync-servers.test.js  Runs server.js and start_server.ps1 against a mock Strava
mobile/src/companion.js  The iPhone app (/app): the phone screens on the PC's data; scripts/iphone-page.cjs makes its page
live.html             Phone view (three views, pedal view switch, remote controls, device connect)
Enable-Phone-View.bat One-time firewall/URL setup for the phone view (`remove` undoes it)
```

**Helper scripts** (run by hand in PowerShell, not by the app):
- `tools/parse_healthfit.ps1` - builds `data/local-history.json` from your HealthFit `.fit` exports; `tools/create_js_data.ps1` wraps that JSON into the `.js` file the app loads.
- `tools/compute_mmp.ps1` - computes the all-time power curve (MMP) from the same `.fit` files.

The mixins extend `VeloApp.prototype` with `Object.assign` and load after `app.js`. The app keeps one `requestAnimationFrame` loop, which pauses while the page is hidden. `destroy()` removes every listener, chart, observer and timer.

## Fixes in v3

- The pedal calibration command sent 0x0D. It now sends 0x0C (Start Offset Compensation) and parses the 0x20 response.
- The FTMS control point now enables indications before any write, and "control not permitted" (0x05) is handled.
- `ergModeEnabled` was never defined; it is now.
- Hard-coded defaults are gone: imports no longer invent 90 rpm, 140 bpm, 200 W or 49.8/50.2 balance.
- Reconnecting no longer registers duplicate listeners.
- Cadence is no longer frozen when the cranks stop: it drops to 0 after 3 s without a crank-revolution change.
- The folder-sync importer passed its FIT-parser arguments in the wrong order.
- Ride dates now use the start time and local-day bucketing.
- kJ is now integrated over the real sample time steps.
- Object URLs are revoked after download, and charts are destroyed when their modal closes.
- `alert()` calls are replaced with toasts.
- All files are UTF-8 with LF line endings and no BOM.

## Fixes in v3.1 (reliability review)

- Connecting any device crashed with "options is not defined" before Chrome's device picker opened.
- A failed first Bluetooth connection left the device stuck in "connecting" with no message; it is now retried, times out, and reports the reason.
- A heart-rate strap without skin contact kept the last heart rate on screen and in the recording.
- With the simulator on (the default), a power dropout during a real ride was filled with simulated watts, cadence and balance.
- Running the test suite deleted your recorded rides, profile and settings (it shares the browser storage with the app); it now runs in an isolated test mode.
- IndexedDB reads that took longer than 200 ms were treated as "no rides", after which summary-only copies could overwrite stored per-second data. Reads now wait for the real result, a failed read writes nothing back, and a summary-only save keeps the stored samples.
- The saved average power skipped 0 W seconds, so it was higher than the cockpit's; it now includes them everywhere, like TrainingPeaks and Garmin.
- The low-battery warning repeated on every battery notification; a new device showed the previous device's battery level.
- The trainer name filter matched Wahoo TICKR heart-rate straps; the pedal name filter missed upper-case "ASSIOMA" names.
- The BLE reconnect test had been failing since fixed connection delays were added; the delays are now scalable and 0 in tests.

## Formulas

- **NP** = (mean of the 30 s rolling average^4)^(1/4), over full 30 s windows only (live, saved and post-ride NP are identical; no NP before 30 s)
- **IF** = NP / FTP
- **TSS** = (seconds × NP × IF) / (FTP × 3600) × 100
- **CTL**ₜ = CTLₜ₋₁ + (TSSₜ − CTLₜ₋₁) / 42; **ATL** uses the same formula with 7 in place of 42.
- **TSB** = CTL − ATL. Form bands: > 5 Fresh, > −10 Productive, > −25 Optimal, > −40 High Fatigue, otherwise Overtraining.
- **Work (kJ)** = Σ P·Δt / 1000; energy in kcal ≈ kJ (assuming about 24% gross efficiency).
- **Planned CTL ramp:** daily TSS ≈ CTL + 6 × ramp per week.
- **Mean-maximal power** at 1 s ... 4 h: the best average over each window of second-by-second power; windows never span a pause (same rule as NP and the medals).
- **CP and W′:** the 2-parameter work-time model, work = CP × t + W′, fitted to the 3-20 min bests of the window. Bests more than 5 % under the line are treated as submaximal (weight 0.02) and the fit repeated, so easy rides cannot drag CP down. W′ is held to at most 120 s of CP: more than that means the window has no all-out long effort, and the card then says CP is a cautious estimate. **Pmax** is then fitted with CP and W′ fixed in Morton's 3-parameter form, which is also the drawn model curve: P(t) = CP + W′ / (t + W′ / (Pmax − CP)). A model needs bests at 1 min or less and 12 min or more, a fit error under 8 % and CP no higher than the 20-min best.
- **W′ balance** (Skiba / Froncioni-Clarke differential): above CP, W′bal −= (P − CP) each second; below CP, W′bal += (CP − P) × (W′ − W′bal) / W′. A pause of s seconds recovers W′ − (W′ − W′bal) × e^(−CP·s/W′). A **match** is a fall of 2 kJ or more from the last high point (it ends once 1 kJ is won back).
- **Estimated VO2max** = 10.8 × (best 5-min W/kg) + 7 ml/kg/min.
- **TRIMP (Edwards)** = Σ minutes × weight (1-5 at 50-60-70-80-90 % of max HR).
- **Quadrant analysis:** pedal speed CPV = cadence × crank length × 2π / 60 (m/s); average effective pedal force AEPF = P / CPV (N).
- **Polarization index** = log10(low / moderate × high × 100) with the three fractions; polarized when low > high > moderate and the index is above 2.

## Tests

Run `npm test` for Node checks. For browser checks, install optional development dependencies with `npm install`; install bundled Chromium with `npx playwright install chromium` if needed. Windows uses installed Edge by default.

- `npm run test:browser`: every browser test, four at a time (about a minute). `npm run test:browser -- plan` runs the ones with "plan" in the name; `APEX_TEST_WORKERS` changes how many run at once.
- `npm run test:all`: the Node checks and every browser test.
- `npm run test:suite`: only the in-app suite, with generated synthetic fixtures and isolated storage. No personal archive or expected failing checks.
- `npm run check:share`: scan tracked release contents for common private files and credentials. Historical commits need a separate review.

See [development setup](LOCAL-SETUP.md#development-checks). The checks simulate sensors and services; they do not certify physical hardware or third-party account permissions.

## Licence

Apex Velo Lab is available under the [MIT licence](../LICENSE). You can use, modify and share it, including commercially, while retaining the copyright and licence notice. Bundled libraries and fonts retain their own notices in `vendor/`.

## Support development

If you would like to support development, you can [donate via PayPal](https://paypal.me/divanquant). The same link is configured for the repository's **Sponsor** menu. Donations are optional; all features remain free to use under the MIT licence. See [donation setup](SHARING.md#github-donations) for maintainer activation steps.
