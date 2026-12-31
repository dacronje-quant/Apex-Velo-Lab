# iPhone app

Analysis, coach, calendar, My Training, workouts and history on your iPhone, from anywhere, with the data on your PC.
Everything except riding: rides are started on the PC.

It is a page of the same server (`/app`), so there is no App Store, no copy of your data on the phone and nothing to
sync. A change on the phone is on the PC within a second or two, and the other way round.

## Set it up

1. Install **Tailscale** on the PC and the iPhone and sign in with the same account. In the Tailscale admin console, under
   **DNS**, turn on **MagicDNS** and **HTTPS Certificates**.
2. In `.env` on the PC, set `APEX_ALLOW_TAILSCALE=1` and `APEX_TAILSCALE_HOST=your-pc.your-tailnet.ts.net`, and restart the app.
3. On the PC, run `tailscale serve --bg http://127.0.0.1:8080` once.
4. In the PC app, open **Settings > Phone view** and scan the code under **iPhone app**.
5. In Safari, tap **Share > Add to Home Screen**. The icon opens the app full screen.

The PC must be on and awake, and Tailscale must be on in the iPhone.

## Who can open it

Only devices on your Tailscale network, over HTTPS. On plain home Wi-Fi the page asks for the Tailscale address instead,
and visitors from the internet (Tailscale Funnel) are refused. There is no separate password: a device on your Tailscale
network that can reach this PC can see and change your data, so share the network with care.

## What is different from the PC app

- No cockpit, devices, simulator or phone remote. The live screen for a ride is still `live.html` (**Settings > Phone view**).
- **Save** on a coach workout puts it in the workout library, ready to ride on the PC.
- Files (FIT, TCX, CSV, backups) go to the iPhone's share sheet.
- API keys stay on the PC. Strava, Hevy, Apple Health and AI settings are under the avatar, in **Connections**.

## How it is made

`server.js` answers `/app` with `index.html` plus the phone screens (`scripts/iphone-page.cjs`). The screens are those of
the Android app (`mobile/src`, `mobile/web`), started by `mobile/src/companion.js` with `shell.companion` on, and loaded
as plain modules without a build step. `js/` talks to the PC's `/api/` as the PC page does. The server tells every open
page about a saved change (`/api/sync/events`), and about Apple Health data the moment the iPhone sends it: one open page
collects it, the others load the result. What came while no page was open is collected when one opens or comes back.

`tests/iphone-app-browser.cjs` opens every screen; `tests/iphone-app.test.js` covers who may open it.
