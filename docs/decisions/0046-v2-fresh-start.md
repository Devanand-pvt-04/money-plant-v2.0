# 0046: v2 starts fresh: its own Expo project, signing key and database

Decided by Deva on 3 December 2026. Replaces the database and app identity
rows of decision 0045.

Decision 0045 had v2 share v1's Expo project, signing key and Supabase
project, so that v1 installs would update in place and nobody's data would
need copying. The cost was that every v2 migration had to keep v1 working
until every v1 user had moved. When setting up v2's first build, Deva chose a
clean start instead: v1 has three users (Deva and two friends), and all of
them are happy to reinstall once.

| Decision | Choice | Why |
| --- | --- | --- |
| Expo project | A new EAS project for v2 in the Money Plant organisation on Expo, with its own slug (`money-plant-v2`), project ID and update address | v1 and v2 builds, updates and settings stay apart |
| Signing key | A new key, made by EAS in the new project. The package stays `in.moneyplant.app`, the name a later Play listing would use | Nothing to copy between projects. A new key means v2 can't install over v1: each person uninstalls v1 first |
| Database | A new Supabase free project for v2. The app doesn't promise a country; the privacy policy states the project's region. v1's data is copied into it once, on the day everyone switches, with user IDs kept | v2 migrations no longer have to keep v1 working, so what only v1 needs (the retired IOU and split tables, the invite-only sign-up) can go without waiting. Open sign-up can be built and tried without risk to v1 |
| Test project | Until the switch, v2's own project is where migrations are tried, since nobody real uses it yet. After the switch, v1's project is paused and a test project takes its place | The free plan allows two active projects, and v1 and v2 use both until then |

## The switch

One evening, when v2 does what v1 does today:

1. Freeze v1: tell the friends not to add entries, and sync each phone one last time.
2. Copy v1's data into v2's project with a script tried on a copy first: the accounts (`auth.users` and their identities, so user IDs carry over) and every table in `public`. Check the row counts match.
3. Everyone uninstalls v1, installs v2 and signs in again with an email code.
4. Pause v1's project once everyone is on v2, and keep v1's last backup.

The 31 migrations in `supabase/migrations` stay as they are and build v2's
project from empty. Later migrations may drop what only v1 needed.

## What this changes

- Edge function secrets (AI keys, SMTP, the parser secret) are set on v2's project; nothing is copied from v1's.
- The app's `.env` and the EAS project's environment variables point at v2's project.
- The keys rotated at cutover (decision 0045) are new by construction: v2's project has its own.
