# 0050: Web app updates reach people, and a stuck web app can repair itself

Decided by Deva on 14 December 2026. Changes how the web app from decision
0039 caches and updates. v1 and v2 get the same change.

Friends using the web app reported that after an update it sometimes kept the
old version, and that the home-screen app sometimes froze until the browser's
cache was cleared. Reading the service worker and the hosting setup turned up
these causes:

- The web app never checked for a new version. The Android update banner comes
  from expo-updates, which doesn't run on the web, and an iPhone home-screen app
  usually resumes from the background instead of reloading, so it could run an
  old build for days.
- A new build's service worker took over at once and deleted the previous
  build's stored files, while a page on the previous build was still open and
  could still need them (route bundles load when a screen is first opened).
- Cloudflare Pages answers a missing file with the app page and `200 OK` when
  the site has no `404.html`. The service worker stored that page under the
  missing script's address, so the page kept failing on every open until the
  cache was cleared.
- Opening the app always waited for the network, with no limit, so a weak
  signal could leave a blank screen for a long time.
- Nothing repaired itself, and clearing Safari's website data also deletes the
  web app's local ledger, including changes not yet synced.

| Decision | Choice | Why |
| --- | --- | --- |
| Update check | `scripts/web-precache.mjs` writes `version.json` with the build id, and the page carries its own build id. When the app opens or comes back to the front (at most once a minute) it reads `version.json` and, if the build differs, shows the same "A new version is ready" banner as Android. Restart reloads the page and waits for the network | An update reaches someone the next time they look at the app, the same way it does on Android |
| Stored files | The service worker keeps this build's files and the previous build's, and deletes older ones | A page still on the previous build can load its screens until it restarts |
| Missing files | `404.html` in `_expo/` and `assets/`, so Cloudflare Pages answers a missing built file with a real 404. The service worker stores only successful, non-HTML answers for built files | A broken answer can never be stored as a script |
| Opening | Network first, but after 3 seconds the stored page opens; the fresh page is still stored for next time | A weak signal no longer means a blank screen |
| Repair | If the app hasn't started 20 seconds after the page loads, the page offers "Repair and reload". It removes the service worker and the stored files, not the ledger, and reloads | People get unstuck without clearing website data and losing unsynced changes |
| Fresh files | `/`, `/index.html`, `/sw.js`, `/precache.json` and `/version.json` are served with `Cache-Control: no-cache` | The browser always asks the server about them |
