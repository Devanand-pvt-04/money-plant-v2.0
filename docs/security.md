# Security

How Money Plant keeps each person's money data private, what is checked before every PR, and what Deva checks by hand (decisions 0016 and 0045). No app is free of bugs, so these checks keep running after every release.

## What protects the data

| Layer | Protection |
| --- | --- |
| Server rows | Row-level security on every table: a user reads and writes only their own rows, plus the IOUs they're part of. Signed-out callers have no table access at all. Signed-in users can't truncate tables (truncate skips row-level security) |
| Server functions | Every edge function checks the caller's sign-in. Each validates its input and returns short error codes, never internal messages. Security definer database functions pin their `search_path` and aren't callable when signed out |
| Secrets | The service role key, AI keys (Groq, Cloudflare), CAS token and SMTP password live only in Supabase. The anon key in the app is public by design |
| Phone | SQLCipher-encrypted database, app lock, window hidden in recent apps, raw SMS never leaves the phone, Android's cloud backup of app data turned off (`allowBackup: false`). Contacts (read permission only) are read and matched on the phone; only which contact a person is stays, in a local table that never syncs. The camera and a picked photo are read on the phone for a UPI QR and nothing from them is kept. Paying only hands a `upi://pay` link to the user's own UPI app |
| Sign-in | Email OTP that expires in 10 minutes, at most one code a minute per address. Anyone can sign up (decisions 0045 and 0048, ACC-8). Each request for a code needs a Cloudflare Turnstile token, which Supabase Auth checks with a secret key held only in Supabase. Auth's rate limits cap code emails at 20 an hour for the project, code requests at 20 and code checks at 30 per 5 minutes per IP address (`supabase/config.toml`, set the same in the dashboard) |
| Rate limits | Required on every edge function (decision 0045). The PDF functions (parse-statement, parse-cas) allow 20 PDFs an hour per person between them, counted in `pdf_usage`. The other functions don't limit calls per user yet |

## Checked before every PR

v2 has no CI until Deva asks for it (decision 0045), so these run by hand before a PR asks for review:

- `supabase test db` runs `supabase/tests/database/rls.test.sql`. It makes three users and proves none can read, change or delete another's rows in any table: accounts, entries, postings, sources, balance anchors, account types, rules, budgets, recurring payments, groups, deposits, holdings, AI jobs, AI usage, IOUs, repayments and crash reports. It also fails if any table lacks row-level security or a policy, if signed-out callers have any grant, or if a security definer function is open to them. **Every new table needs a case here.**
- `supabase db advisors --fail-on warn`: Supabase's Security and Performance Advisor on the migrated database.
- `deno check` typechecks every edge function, since they sit outside the pnpm workspace. Run it from a copy of `supabase/functions` with a `deno.json` holding `{"nodeModulesDir":"auto"}`; run in the repo, Deno rewrites the root `package.json`.
- `pnpm audit --prod --audit-level high`: fails on high or critical advisories.
- gitleaks scans the whole git history for keys, tokens and passwords.

Dependabot is off: nothing in v2 is automated until Deva asks.

Every PR description also says how its change was checked for security.

## Deva's one-time setup

v2 has its own Supabase and Expo projects (decision 0046), so steps 3 to 5 are done again on v2's Supabase project, and the EAS signing key is v2's own.

1. **Two-factor sign-in** on GitHub, Supabase, Expo and the Gmail account that sends OTPs. Use an authenticator app, not SMS.
2. **GitHub → repo Settings → Code security:** turn on Dependabot alerts (alerts only; no automatic PRs).
3. **Supabase → Authentication → Sign In / Providers → Email:** set the email OTP expiry to 600 seconds. Under **Rate Limits**, use the numbers in `supabase/config.toml` (`[auth.rate_limit]`), keeping emails an hour within what the SMTP sender allows. Under **Attack Protection**, turn on the captcha (`docs/setup.md`, section 4).
4. **Supabase → Advisors → Security Advisor:** fix anything it lists for the hosted project. Some settings only exist there, not in migrations.
5. **Supabase → Settings → API:** never copy the `service_role` key anywhere except Supabase's own secrets.

## Monthly (first Sunday, about 10 minutes)

- [ ] Supabase Security Advisor shows no warnings.
- [ ] GitHub's Dependabot alerts list is empty, or each alert has a fix in progress.
- [ ] Supabase → Authentication → Users shows no burst of sign-ups that looks automated, and Cloudflare → Turnstile → Analytics shows no surge of failed checks.
- [ ] The privacy policy (`apps/mobile/public/privacy.html`) and account deletion page still match what the app does.
- [ ] Settings → Health and the `app_errors` table show nothing unusual.
- [ ] The latest backup exists and a restore of it works (decision 0045).
- [ ] The newest APK has an APK security scan with no new high findings (see below).

## APK scan (after each new build)

The checks above look at the code; a scanner looks at the finished APK the way an outside tester would. After each new production build, scan the APK with [MobSF](https://github.com/MobSF/Mobile-Security-Framework-MobSF) (free, open source) in Docker on your own machine, and keep the report. v1 ran this as a GitHub Actions workflow; v2 runs it by hand until Deva asks for it to be automated.

Read each new high or warning finding and fix it, or add it to the list below with the reason.

**Known false positives** (checked 2026-11-10, from an AndroBugs scan of preview 0.2.0):

- *WebView remote code execution (`addJavascriptInterface`, CVE-2013-4710), WebView file access and JavaScript enabled.* The bug only affects Android 4.2 and older, and the app needs Android 7 (minSdk 24). The WebView is `@expo/dom-webview` in Expo's developer error screen (`@expo/log-box`); the app never opens a WebView.
- *URLs not under SSL.* XML namespace and identifier strings inside libraries, not network calls. The app talks only to Supabase over HTTPS.
- *External storage, `ANDROID_ID`, `getprop`, `File.delete`, signature and installer checks.* Expo, React Native and Google library code; the app's own code doesn't call them.
- *No SQLCipher.* SQLCipher is built into expo-sqlite's native library (`useSQLCipher` in `app.json`), where some scanners don't look.
- *SMS receiver and notification listener exported.* Android requires it; they only accept the system as caller (`BROADCAST_SMS` and `BIND_NOTIFICATION_LISTENER_SERVICE`).

## If something goes wrong

Do these the same day, in order:

1. **Stop new damage.** Supabase → Authentication → Sign In / Providers: turn off "Allow new users to sign up". If a key leaked, rotate it: Settings → API for the JWT secret and keys, and Edge Functions → Secrets for the others. Rotating the JWT secret signs everyone out.
2. **Find out what happened.** Check Supabase logs (API, Auth, Edge Functions) and `app_errors`. Ask Claude in the project for help.
3. **Tell affected users within a day.** Say what happened, what data was affected, and what you changed. Offer each of them export and delete (ACC-4).
4. **Fix and record.** Fix it in a PR with a test that would have caught it, and add a decision record.
