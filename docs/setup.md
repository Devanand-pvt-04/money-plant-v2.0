# Setting up Money Plant v2

This guide takes a fresh Windows or Mac machine to v2 running on an Android
phone, signed in against v2's own Supabase project (decision 0046). EAS builds
the app in the cloud, so Android Studio isn't needed. Once section 7 is done,
GitHub runs migrations, function deploys, updates and builds after each merge.

## 1. Install the tools (once)

| Tool | Why | Where |
| --- | --- | --- |
| Git | Clone and pull the repo | [git-scm.com](https://git-scm.com) |
| Node.js 22 LTS | Runs the tooling | [nodejs.org](https://nodejs.org) |
| pnpm 12 | The repo's package manager | `corepack enable` (an admin terminal on Windows) |
| Expo account (free) | EAS cloud builds | [expo.dev/signup](https://expo.dev/signup) |

Docker is only needed for the database tests (`npx supabase db start`).

## 2. Clone and install

```
git clone https://github.com/Devanand-pvt-04/money-plant-v2.0.git
cd money-plant-v2.0
pnpm install
pnpm typecheck
pnpm test
```

On Windows, clone to a short path such as `C:\dev\money-plant-v2.0`, because
Android builds can hit the path length limit.

## 3. Environment variables

`apps/mobile/.env` is not committed. Copy `apps/mobile/.env.example` to
`apps/mobile/.env` and fill in two values from Supabase → Project Settings →
API:

- `EXPO_PUBLIC_SUPABASE_URL`: the project URL
- `EXPO_PUBLIC_SUPABASE_ANON_KEY`: the publishable (or legacy anon) key

Both are public by design: they ship inside the app, and row-level security
protects the data. Never use the secret or `service_role` key here.

Two more are optional for local development (decision 0048):

- `EXPO_PUBLIC_TURNSTILE_SITE_KEY`: the sign-in captcha's site key (4.7).
  Leave it empty locally: the app then shows no captcha, and the local
  Supabase has captcha off.
- `EXPO_PUBLIC_WEB_APP_URL`: the web app's address, where the privacy policy
  and account deletion page live. Defaults to
  `https://money-plant-v2.pages.dev`; set it only if the web app moves.

EAS builds read the same names from the EAS project: expo.dev → the
Money Plant organisation → `money-plant-v2` → Environment variables. Add the
Supabase pair to the development, preview and production environments, and
the Turnstile site key at least to production, all with visibility Plain text
or Sensitive, not Secret. The web app's build reads the production
environment too (section 7).

## 4. Supabase (once per project)

1. **Build the database.** From the repo root:
   ```
   npx supabase login
   npx supabase link --project-ref <project-ref>
   npx supabase db push
   ```
   The project ref is the part of the project URL before `.supabase.co`. Run
   this from the v2 clone, so it never reaches v1's project.
2. **First account.** Anyone can sign up (decision 0048), so the first
   sign-in makes the first account. Set up the captcha, rate limits and
   privacy pages (4.7 to 4.9) before telling anyone the address.
3. **Email sender.** Supabase lets you edit email templates only with custom
   SMTP, and its own sender allows a few emails an hour. Gmail is free:
   1. Turn on 2-Step Verification for the Google account.
   2. Create an app password at
      [myaccount.google.com/apppasswords](https://myaccount.google.com/apppasswords)
      for this project. A new one per project keeps each easy to revoke.
   3. Authentication → Emails → SMTP Settings → Enable custom SMTP:
      host `smtp.gmail.com`, port `587`, username and sender email both the
      full Gmail address, sender name `Money Plant`, password the 16-character
      app password without spaces.

   Gmail sends about 500 emails a day, and each sign-in is one email. If
   sign-ups outgrow that, a free transactional sender such as Brevo (300 a
   day) or Resend (100 a day, 3,000 a month) can take its place in the same
   SMTP settings. That adds a new service, so it waits for Deva's word.
4. **Code emails.** Authentication → Emails → Templates: set **Confirm sign
   up** and **Magic link** to the HTML in `supabase/templates/`, with the
   subject "Your Money Plant sign-in code". Without this the email has a link
   instead of the 6-digit code the app asks for.
5. **No localhost links.** Authentication → URL Configuration: set Site URL
   to `moneyplant://`.
6. **Code expiry.** Authentication → Sign In / Providers → Email: set the
   email OTP expiry to 600 seconds. The rest of `docs/security.md`'s one-time
   setup applies too.
7. **Captcha** (decision 0048). Anyone can sign up, so each request for a
   code passes Cloudflare Turnstile first:
   1. In [dash.cloudflare.com](https://dash.cloudflare.com) (the account the
      web app uses), open Turnstile → Add widget. Name it `Money Plant
      sign-in`, add the hostname `money-plant-v2.pages.dev` (the web app's
      address, or its own domain if it has one; the Android app's captcha
      runs as a page of the same address), widget mode **Managed**, and no
      pre-clearance.
   2. Copy the **site key** into the EAS project's production environment as
      `EXPO_PUBLIC_TURNSTILE_SITE_KEY` (section 3), and into `apps/mobile/.env`
      only if you want the captcha locally. It is public; it ships in the app.
   3. Copy the **secret key** into Supabase → Authentication → Attack
      Protection → Enable Captcha protection, provider Cloudflare Turnstile.
      It goes nowhere else: not the repo, not EAS, not GitHub.
   4. Order matters: build and ship an app that has the site key (2.0.7 or
      later, and the web app) before turning the captcha on in Supabase.
      Older builds send no token and can't sign in once it is on.
   5. Check: sign in on the phone and on the web app. Turnstile → Analytics
      in Cloudflare shows the checks.
8. **Rate limits.** Authentication → Rate Limits: set the numbers in
   `supabase/config.toml` under `[auth.rate_limit]` (20 code emails an hour,
   20 code requests and 30 code checks per 5 minutes per IP address). Keep
   emails an hour within what the email sender allows. `supabase config push`
   could set these, but it pushes the whole `[auth]` section of a file written
   for local development (localhost site URL, captcha off), so set them by
   hand.
9. **Privacy pages.** Before telling anyone the address, replace
   `privacy@example.com` in `apps/mobile/public/privacy.html` and
   `delete-account.html` with a real contact address, and name the Supabase
   project's region (Project Settings → General) where `privacy.html` marks
   it. Name the statement reader's Render region too (Render → the service →
   Settings → Region) where the Statements section marks it. Both pages are
   served with the web app at `/privacy` and `/delete-account`.
10. **Backups before strangers.** The privacy policy says the database is
    backed up weekly, so the Weekly backup workflow needs its secrets
    (section 7) before the app is shared. Until then it finishes green with a
    notice and saves nothing: check its last run's summary in Actions.

## 5. Get the app on your phone

The app needs a development build, not Expo Go, because Expo Go has no
SQLCipher for the encrypted database.

```
cd apps/mobile
npx eas-cli@latest login
npx eas-cli@latest build --profile development --platform android
```

The first build asks to create a signing key in the EAS project; say yes.
When it finishes, open the link or QR code on the phone and install the APK.
It appears as "Money Plant (dev)" and installs beside the production app.

A new build is needed only when native code changes: a new Expo or native
package, or a change to `app.json` plugins. JavaScript changes just reload.

## 6. Run the app

From `apps/mobile`:

```
npx expo start
```

Open Money Plant (dev) on the phone and connect to the dev server (phone and
laptop on the same Wi-Fi, or `npx expo start --tunnel`). Sign in with your
email and the 6-digit code.

## 7. Automation on GitHub (once)

After this, a merge to main ships itself (`.github/workflows/deploy.yml`):
migrations, the parser service, changed edge functions, then an over-the-air
update, or a production APK when `app.json`'s version moved, which then
replaces the APK on the shared Drive link, and the iPhone web app on
Cloudflare Pages. Every pull request runs the checks
(`ci.yml`), and the database is backed up every Sunday (`backup.yml`). Each
part skips itself with a notice until its settings below exist, and the app is
never updated while a migration or function it may need can't be deployed.

Add these in the GitHub repo under Settings → Secrets and variables →
Actions. Secrets go on the **Secrets** tab, variables on the **Variables** tab.

| Name | Kind | Where to get it |
| --- | --- | --- |
| `SUPABASE_PROJECT_REF` | Variable | The part of v2's project URL before `.supabase.co` |
| `SUPABASE_ACCESS_TOKEN` | Secret | supabase.com → Account → Access Tokens → Generate new token |
| `EXPO_TOKEN` | Secret | expo.dev → the `money-plant` organisation → Settings → Access tokens. A robot user's token is best: it can build and publish but not sign in |
| `RENDER_DEPLOY_HOOK` | Secret | Render → the parser service → Settings → Deploy Hook. Keep Auto-Deploy off there, so only main deploys it |
| `GDRIVE_SERVICE_ACCOUNT_KEY` | Secret | See "Drive upload" below |
| `GDRIVE_APK_FILE_ID` | Variable | The shared APK's Drive link, the part between `/d/` and `/view` |
| `SUPABASE_DB_URL` | Secret | Supabase → Connect → Session pooler connection string, with the database password filled in. Migrations and backups use it. It must be the pooler, not the direct connection: GitHub's runners have no IPv6. A password with `@`, `/`, `:` or `#` needs them URL-encoded |
| `V1_DB_URL` | Secret | Switch day only: v1's Session pooler connection string (project `dywcmxixmzeqhzifuhwm`), with its password. Delete it once v1 is paused |
| `BACKUP_AGE_RECIPIENT` | Secret | See "Backups" below |
| `CLOUDFLARE_API_TOKEN` | Secret | See "Web app" below |
| `CLOUDFLARE_ACCOUNT_ID` | Secret | See "Web app" below |
| `CLOUDFLARE_PAGES_PROJECT` | Variable | Optional. The Pages project name, `money-plant-v2` if not set. Its address is `https://<name>.pages.dev` |

**Drive upload.** In [console.cloud.google.com](https://console.cloud.google.com):
1. Make a project and turn on the Google Drive API.
2. Under IAM & Admin → Service Accounts, create a service account with no
   roles. On its Keys tab, add a JSON key, and paste the whole file as
   `GDRIVE_SERVICE_ACCOUNT_KEY`. Then delete the downloaded file.
3. In Drive, share the APK file with the service account's email as
   **Editor**. It can change only that file. The upload replaces the file's
   content, so its name, sharing and link stay the same.

The Drive step waits for EAS to finish the build, which can take an hour on
the free queue. Builds happen only when the version moves, so the wait costs a
few Actions minutes a month.

**Backups.** Install [age](https://github.com/FiloSottile/age) and run
`age-keygen -o money-plant-backup.key`. Keep that file offline: it is the only
way to open a backup. Its `public key: age1...` line is `BACKUP_AGE_RECIPIENT`.
To restore, download a backup from Actions → Weekly backup → the run's
artifacts, then run
`age -d -i money-plant-backup.key money-plant-<day>.dump.age | pg_restore --no-owner -d <database URL>`.

**Web app** (decision 0039). iPhones use the same app built for the web.
1. Make a free account at [dash.cloudflare.com](https://dash.cloudflare.com/sign-up).
   Pages needs no card.
2. Copy the Account ID from Workers & Pages, on the right, as
   `CLOUDFLARE_ACCOUNT_ID`.
3. My Profile → API Tokens → Create Token → Create Custom Token. Give it one
   permission, Account → Cloudflare Pages → Edit, for your account. Copy the
   token (shown once) as `CLOUDFLARE_API_TOKEN`.
4. The first deploy makes the project. The build takes the Supabase URL,
   anon key and Turnstile site key from the EAS project's production
   environment (section 3), so it also needs `EXPO_TOKEN`. The same deploy
   publishes the privacy policy and account deletion page (4.9).

On an iPhone (iOS 16.4 or later), open the address in Safari, tap Share →
Add to Home Screen, then open the app from the home screen and sign in.
Safari's own tab keeps separate data. To build it yourself, run
`pnpm --filter @money-plant/mobile web:build` and serve `apps/mobile/dist`
with the headers in `apps/mobile/public/_headers`; without them the database
can't start.

**AI runner** (decision 0047). The `ai-runner` edge function deploys with
the others; it needs these secrets on v2's Supabase project, and two Vault
entries so the database can start it. Until they are set, AI jobs simply wait.

1. **Groq.** Sign up at [console.groq.com](https://console.groq.com) (free, no
   card). API Keys → Create API Key. Then Settings → Data Controls → turn on
   Zero Data Retention.
2. **Cloudflare Workers AI.** In the same Cloudflare account as the web app:
   copy the Account ID (Workers & Pages, on the right). My Profile → API
   Tokens → Create Token → use the **Workers AI** template, for your account
   only. Copy the token (shown once).
3. **A runner secret.** Make a long random value, for example with
   `openssl rand -hex 32`. Keep it only in the two places below.
4. **Function secrets.** Supabase → Edge Functions → Secrets (or from the
   repo root, after `npx supabase link`):
   ```
   npx supabase secrets set GROQ_API_KEY=<groq key> CLOUDFLARE_AI_ACCOUNT_ID=<account id> CLOUDFLARE_AI_TOKEN=<cloudflare token> AI_RUNNER_SECRET=<runner secret>
   ```
   Optional: `GROQ_MODEL` or `CLOUDFLARE_AI_MODEL` to try another model
   without a code change.
5. **Vault.** Supabase → SQL Editor, with your project ref and the same
   runner secret:
   ```sql
   select vault.create_secret('https://<project-ref>.supabase.co/functions/v1/ai-runner', 'ai_runner_url', 'Where the database starts the AI runner');
   select vault.create_secret('<runner secret>', 'ai_runner_secret', 'Sent to the AI runner as X-Runner-Secret');
   ```
   To change one later:
   `select vault.update_secret(id, '<new value>') from vault.secrets where name = 'ai_runner_secret';`
   (and set `AI_RUNNER_SECRET` to the same value).
6. **Check.** The migrations already scheduled the sweep:
   `select jobname, schedule from cron.job;` shows `ai-runner-sweep` every 5
   minutes. After a pull to refresh with unknown shops, Edge Functions →
   ai-runner → Logs shows lines like `... categorise jobs done together by groq`.
   `no AI keys set` there means step 4 is missing.

**Running by hand.** Use Actions → Deploy → Run workflow. It applies
migrations, deploys every function and publishes an update. Tick "Build a
production APK" to also build. Actions → Database migrations, Edge functions
and Weekly backup each run on their own too.

**Free tiers.** A private repo gets 2,000 Actions minutes a month, and checks
plus deploys use a few hundred. EAS's free plan covers 15 Android builds a
month. Edge function secrets (parser URL and token, AI keys) stay in the
Supabase dashboard: GitHub never sees them. Groq's and Cloudflare's free AI
allowances need no card; when both are used up for the day, AI jobs wait.

## 8. Switch day (once)

Moves everyone from v1 to v2 (decision 0046) with Actions → **Switch day**
(`.github/workflows/switch-day.yml`, scripts in `scripts/switch-day/`). It
needs `V1_DB_URL` and `SUPABASE_DB_URL`.

1. **rehearse.** Copies v1 into a throwaway local database on the runner and
   checks it. v1 is only read. Run it until it passes.
2. Everyone opens v1 and pulls to refresh on Home until it says synced.
3. **switch**, with `SWITCH` typed in confirm. It:
   - freezes v1: takes away the app's write grants (saved in
     `switch_day.frozen_grants` on v1) and the security definer functions
     that write. Reading still works;
   - copies `auth.users`, `auth.identities` and every public table except
     `ai_jobs`, `ai_usage`, `app_errors` and `pdf_usage` into v2, after
     clearing v2, in one transaction with triggers off. Any error rolls the
     load back;
   - checks both sides: row counts and a fingerprint per table, account
     balances per currency, unbalanced transactions, transactions without a
     source. The two reports must match. The run's summary shows v2's report.
4. Each person uninstalls v1, installs v2, signs in with an email code, links
   their SMS senders in Review, sets their settings again and imports their
   latest CAS (fund history from CAS was only on the phone).
5. To go back: **thaw-v1** with `THAW` typed in confirm gives v1 its writes
   back exactly. Run it before people uninstall v1 if the check fails.

Logs show only table names, counts and fingerprints; the dump stays in a
private temp folder on the runner and is deleted when the job ends.

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| The email has a link, or the link opens localhost | The templates or Site URL weren't set (4.4, 4.5) |
| "The check that you're a person didn't go through" on every try | The app's site key and Supabase's secret key are from different Turnstile widgets, or the app's address isn't in the widget's hostnames (4.7) |
| No captcha on the sign-in screen, and sign-in fails | The build has no `EXPO_PUBLIC_TURNSTILE_SITE_KEY` while Supabase has captcha on. Add the key to EAS and build again, or turn the captcha off until then (4.7) |
| "Too many codes were asked for just now" | A rate limit was reached (4.8). Wait, or raise the limit if real sign-ups hit it |
| "Error sending magic link email" or "Error sending confirmation email" | Check Supabase → Logs → Auth. `535 ... Username and Password not accepted` means the app password or username is wrong: make a new app password for the same Gmail account the username names (4.3) |
| A build stops asking to install `expo-dev-client` or `expo-updates` | Pull main: both are in `apps/mobile/package.json` |
