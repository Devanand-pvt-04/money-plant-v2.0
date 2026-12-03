# 0045: Money Plant v2, built to production grade

Decided by Deva on 2 December 2026.

The database and app identity rows were replaced by decision 0046 on 3 December 2026: v2 has its own Expo project, signing key and Supabase project.

Money Plant v1 was built for Deva and a few friends. v2 is the same app made
ready for anyone to use, built up from v1 in small steps in this repo while v1
keeps serving its current users.

| Decision | Choice | Why |
| --- | --- | --- |
| Play Store | Not now. No paid developer account and no submission. v2 stays Play-ready: privacy policy, account deletion page, current target SDK, notes for the SMS permission declaration | Free tiers only for now; being ready keeps a later submission to a few days of forms |
| Who can sign up | Anyone, not invite-only. Sign-up gets a captcha, per-user rate limits and enough sign-in email | Production grade means a stranger can use the app without being invited |
| AI | Hosted free tiers: Groq first, Cloudflare Workers AI when Groq's daily limit is used up. The job queue in Postgres stays; a runner on the server replaces the worker on Deva's PC. Gemini's free tier is ruled out | The PC worker only runs while the PC is on and can't serve many users. Both services run models far stronger than the 7B model on the PC. Gemini's free tier may use the data and have people read it |
| Database | The same Supabase project as v1. A second free project is for trying migrations first | Existing users keep their data with no copy. v2 migrations must keep v1 working until every v1 user has moved |
| App identity | Package `in.moneyplant.app` and the existing signing key | v1 installs update to v2 in place, and Play can use the same key later |
| End-to-end encryption | Deferred. Notes and account numbers may get per-user encryption; admin access leaves the app | Full end-to-end encryption is 4 to 6 weeks of work and breaks the shared merchant dictionary, server-side AI, shared items and server-side imports |
| How the work runs | Deva names branches and reviews every change. Nothing is automated unless Deva asks. Changes are small, one reviewable step at a time | Deva keeps control of pace and scope |

## What production grade means

- Data safety: backups with a tested restore; every migration tried on a copy first.
- Security: row-level security tests, input checks and rate limits on every edge function, keys rotated at cutover, an incident plan.
- Privacy: a privacy policy, a web page to request account deletion, consent copy that makes sense to a stranger.
- Quality: tests for sync, capture and the ledger; a check with 10,000 entries; large fonts and screen readers work.
- Releases: version numbers and short release notes; each release tried by Deva before anyone else gets it.
