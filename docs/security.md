# Security

How Money Plant keeps each person's money data private, what is checked before every PR, and what Deva checks by hand (decisions 0016 and 0045). No app is free of bugs, so these checks keep running after every release.

## What protects the data

| Layer | Protection |
| --- | --- |
| Server rows | Row-level security on every table: a user reads and writes only their own rows, plus the IOUs they're part of. Signed-out callers have no table access at all. Signed-in users can't truncate tables (truncate skips row-level security) |
| Server functions | Every edge function checks the caller's sign-in. Each validates its input and returns short error codes, never internal messages. Security definer database functions pin their `search_path` and aren't callable when signed out |
| Secrets | The service role key, AI keys (Groq, Cloudflare), the AI runner's secret, CAS token and SMTP password live only in Supabase: edge function secrets, and Vault for the two values the database needs to start the AI runner. The anon key in the app is public by design |
| Phone | SQLCipher-encrypted database, app lock, window hidden in recent apps, raw SMS never leaves the phone, Android's cloud backup of app data turned off (`allowBackup: false`). Contacts (read permission only) are read and matched on the phone; only which contact a person is stays, in a local table that never syncs. The camera and a picked photo are read on the phone for a UPI QR and nothing from them is kept. Paying only hands a `upi://pay` link to the user's own UPI app |
| Sign-in | Email OTP that expires in 10 minutes, at most one code a minute per address. Anyone can sign up (decisions 0045 and 0048, ACC-8). Each request for a code needs a Cloudflare Turnstile token, which Supabase Auth checks with a secret key held only in Supabase. Auth's rate limits cap code emails at 20 an hour for the project, code requests at 20 and code checks at 30 per 5 minutes per IP address (`supabase/config.toml`, set the same in the dashboard) |
| Rate limits | Required on every edge function (decision 0045). The PDF functions (parse-statement, parse-cas) allow 20 PDFs an hour per person between them, counted in `pdf_usage`. AI work: 300 categorise and icon jobs a day per person reach the model, and a phone may queue 10 month reviews, 30 icon jobs, 50 explains, 30 typed lines and 30 questions a day (decisions 0047 and 0051). Explains, typed lines and questions don't count toward the 300. The `ai-runner` function opens only to the service role key or `AI_RUNNER_SECRET`. The other functions don't limit calls per user yet |

## What the AI services get

AI runs on Groq, and on Cloudflare Workers AI when Groq's free limit is used up (decisions 0045 and 0047). Only the `ai-runner` edge function talks to them; the app never does. They get only what a job needs:

| Job | Sent to the model |
| --- | --- |
| Categorise | A merchant label with long digit runs removed, a business UPI ID (none with 6 or more digits in a row), an amount band such as "₹100 to ₹500", a time of day, money in or out, and the user's category names |
| Month review | The month's totals per category in whole units of the home currency, the payees and dates behind overspends (digit runs removed), entry IDs, and the habit numbers the phone worked out |
| Icon | A new category's name |
| Explain (AI-3) | What categorise sends for the one payee the user asked about, and the user's category names. Only when the user taps "What is this?" |
| Draft entry (AI-1) | A line the user typed in Quick add, only when the phone couldn't read all of it, with their people's and accounts' names replaced by P1, A1 on the phone and long digit runs removed; the category names, today's date and the home currency. The line and the answer are cleared within an hour |
| Ask (AI-2) | A question the user asked in Activity, only when the phone couldn't place every word, masked the same way, with the category names, today's date and the home currency. Never an entry or an amount from the ledger: the answer is a query the phone runs itself. The question and the answer are cleared within an hour |

Never SMS text, account numbers, phone numbers, names of the user's contacts, email addresses or user IDs. The runner checks every payload again before sending, and logs only job IDs, kinds, timings and which service answered.

What the services keep, from their own pages as read on 10 December 2026 (check again before relying on it):

- **Groq** ([Your data](https://console.groq.com/docs/your-data)): no request data is kept by default. Inputs and outputs may be logged for up to 30 days to troubleshoot reliability or investigate abuse; turning on Zero Data Retention in the Groq console's Data Controls stops that. Data Groq keeps is stored in the United States. The page doesn't say whether Groq trains on API data. **Turn on Zero Data Retention** (one-time setup below).
- **Cloudflare Workers AI** ([Privacy](https://developers.cloudflare.com/workers-ai/privacy/)): Cloudflare doesn't use Workers AI content to train models, and doesn't keep inputs or outputs after the request, unless logging is turned on in AI Gateway (the runner doesn't use it). It may keep metadata such as token counts. The page doesn't say where requests run.

The database's call to start the runner carries `AI_RUNNER_SECRET` in a header. pg_net holds the request in `net.http_request_queue` until it is sent, then deletes it; only the response (no secret) is kept for a few hours in `net._http_response`.

## Checked before every PR

v2 has no CI until Deva asks for it (decision 0045), so these run by hand before a PR asks for review:

- `supabase test db` runs `supabase/tests/database/rls.test.sql`. It makes three users and proves none can read, change or delete another's rows in any table: accounts, entries, postings, sources, balance anchors, account types, rules, budgets, recurring payments, groups, deposits, holdings, AI jobs, AI usage, IOUs, repayments and crash reports. It also fails if any table lacks row-level security or a policy, if signed-out callers have any grant, or if a security definer function is open to them. **Every new table needs a case here.**
- `supabase db advisors --fail-on warn`: Supabase's Security and Performance Advisor on the migrated database.
- `deno check` typechecks every edge function, since they sit outside the pnpm workspace. Run it from a copy of `supabase/functions` with a `deno.json` holding `{"nodeModulesDir":"auto"}`; run in the repo, Deno rewrites the root `package.json`.
- `pnpm audit --prod --audit-level high`: fails on high or critical advisories.
- gitleaks scans the whole git history for keys, tokens and passwords.

Dependabot is off: nothing in v2 is automated until Deva asks.

Every PR description also says how its change was checked for security.

### A PR that adds or changes an AI feature (AI-0, decision 0051)

Its description answers each of these:

- What does the user do by hand when AI is off, used up or failing, and does the feature fall back to that with at most one line saying so?
- Does every amount, total or count on screen come from the phone's ledger, never from the model?
- Is anything saved without the user tapping Save? Only categorise answers at 0.8 or more may be.
- Does the AI switch in Settings turn it off?
- What does the new job send to the model? Update the table in "What the AI services get" and the privacy policy in the same PR.
- How does it score on the model test (`pnpm --filter @money-plant/ai-eval eval`), against the last score in its PR?

## Deva's one-time setup

v2 has its own Supabase and Expo projects (decision 0046), so steps 3 to 5 are done again on v2's Supabase project, and the EAS signing key is v2's own.

1. **Two-factor sign-in** on GitHub, Supabase, Expo and the Gmail account that sends OTPs. Use an authenticator app, not SMS.
2. **GitHub → repo Settings → Code security:** turn on Dependabot alerts (alerts only; no automatic PRs).
3. **Supabase → Authentication → Sign In / Providers → Email:** set the email OTP expiry to 600 seconds. Under **Rate Limits**, use the numbers in `supabase/config.toml` (`[auth.rate_limit]`), keeping emails an hour within what the SMTP sender allows. Under **Attack Protection**, turn on the captcha (`docs/setup.md`, section 4).
4. **Supabase → Advisors → Security Advisor:** fix anything it lists for the hosted project. Some settings only exist there, not in migrations.
5. **Supabase → Settings → API:** never copy the `service_role` key anywhere except Supabase's own secrets.
6. **Groq console → Settings → Data Controls:** turn on Zero Data Retention, so Groq keeps no AI inputs or outputs even for abuse checks (decision 0047).
7. **Cloudflare:** make the Workers AI token from the "Workers AI" template, limited to your own account, and nothing else. Don't put the runner behind AI Gateway with logging on.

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
