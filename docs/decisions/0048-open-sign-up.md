# 0048: Open sign-up, with a captcha, rate limits and a privacy policy

Decided by Deva on 10 December 2026. Carries out the sign-up and Play-ready
rows of decision 0045 (ACC-8).

v1 let in only emails a member had invited (decision 0016). Decision 0045
opens v2 to anyone, and decision 0046 gave v2 its own database, so the
invite-only door can go now without waiting for v1's users to move.

| Decision | Choice | Why |
| --- | --- | --- |
| Who can sign up | Anyone with an email. The database no longer refuses an email nobody invited | Production grade means a stranger can use the app without being invited |
| Invites | Stay, as a way to link friends (ACC-9). When an invited email signs up, the two are linked as friends, as before. A member still has 5 open or used invites | Inviting a friend is still how most people would find the app, and the link saves both of them a friend request |
| Captcha | Cloudflare Turnstile on the sign-in screen, checked by Supabase Auth before it sends a code. The secret key lives only in Supabase; the site key is public and ships in the app | Free with no request limit, no puzzles for most people, and Cloudflare already hosts the web app. Supabase checks Turnstile itself, so no edge function or new secret in the repo is needed. hCaptcha was the other option Supabase supports; its free tier shows image puzzles more often |
| Captcha on Android | The widget runs in a WebView on the sign-in screen, as a page whose address is the web app's own (`EXPO_PUBLIC_WEB_APP_URL`), so the one hostname allowed in Turnstile covers both. This adds `react-native-webview`, a native package, so it needs a new build | Turnstile has no native SDK; Cloudflare's guidance is a WebView |
| Captcha on the web app | The page loads Turnstile's script directly | The web app is already a web page |
| Local development | With no site key (`EXPO_PUBLIC_TURNSTILE_SITE_KEY` unset) the app shows no captcha and sends no token; the local Supabase has captcha off. Production builds must set the key, or sign-in fails once the hosted project turns captcha on | Development keeps working without a Cloudflare account |
| Rate limits | Supabase Auth's built-in limits: at most one code a minute per email, 20 code emails an hour for the whole project, 20 sign-in requests and 30 code checks per 5 minutes per IP address. Set the same in the hosted project's dashboard | Indian mobile networks put many people behind one IP address, so per-IP limits stay loose; the captcha and the per-email limit do most of the work. 20 emails an hour keeps under Gmail's 500 a day |
| Sign-in email | Gmail SMTP for now (about 500 a day). When sign-ups need more, move to a free transactional sender such as Brevo (300 a day) or Resend (3,000 a month, 100 a day), with Deva's word first | Adding a new third party needs asking; today's volume fits Gmail |
| Privacy policy and account deletion page | Two static pages served with the web app: `/privacy` and `/delete-account`. Settings and the consent screen link to them. They say what the code does today, and change in the same PR as any change to what is collected or where it goes | Play asks for both as web pages, and a stranger signing up deserves to know what happens to their data |
| Contact address | A placeholder (`privacy@example.com`) until Deva picks a real address. Both pages carry a comment marking it | No personal name or address goes in the repo without Deva choosing it |
| Region | The privacy policy names the region of v2's Supabase project as a fill-in, and doesn't promise a country | Decision 0046 |

## What Deva sets up by hand

`docs/setup.md` (section 4) has the steps: a Turnstile widget in Cloudflare
with the web app's hostname, its secret key in Supabase → Authentication →
Attack Protection, its site key as `EXPO_PUBLIC_TURNSTILE_SITE_KEY` in the EAS
project's environments, the rate limits in Supabase → Authentication → Rate
Limits, and a real contact address in both pages.

`supabase config push` can push the `[auth]` settings in
`supabase/config.toml`, but that file is written for local development (its
site URL is localhost and its captcha is off), so pushing it would undo the
hosted project's settings. The dashboard stays the way to set them.
