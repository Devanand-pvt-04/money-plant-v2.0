# Setting up Money Plant v2

This guide takes a fresh Windows or Mac machine to v2 running on an Android
phone, signed in against v2's own Supabase project (decision 0046). EAS builds
the app in the cloud, so Android Studio isn't needed. Nothing here is
automated: migrations, function deploys, builds and updates are run by hand.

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

EAS builds read the same two names from the EAS project: expo.dev → the
Money Plant organisation → `money-plant-v2` → Environment variables. Add both
to the development, preview and production environments with visibility
Plain text or Sensitive, not Secret.

## 4. Supabase (once per project)

1. **Build the database.** From the repo root:
   ```
   npx supabase login
   npx supabase link --project-ref <project-ref>
   npx supabase db push
   ```
   The project ref is the part of the project URL before `.supabase.co`. Run
   this from the v2 clone, so it never reaches v1's project.
2. **First account.** The migrations still carry v1's invite-only sign-up
   until open sign-up is built (ACC-8). On an empty project nobody can invite
   anyone, so the first sign-in is refused. On a project with no real users,
   turn the check off in the SQL editor:
   ```sql
   create or replace function public.require_invite() returns trigger
   language plpgsql security definer set search_path = '' as $$
   begin return new; end; $$;
   ```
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
4. **Code emails.** Authentication → Emails → Templates: set **Confirm sign
   up** and **Magic link** to the HTML in `supabase/templates/`, with the
   subject "Your Money Plant sign-in code". Without this the email has a link
   instead of the 6-digit code the app asks for.
5. **No localhost links.** Authentication → URL Configuration: set Site URL
   to `moneyplant://`.
6. **Code expiry.** Authentication → Sign In / Providers → Email: set the
   email OTP expiry to 600 seconds. The rest of `docs/security.md`'s one-time
   setup applies too.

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

## Troubleshooting

| Symptom | Fix |
| --- | --- |
| The email has a link, or the link opens localhost | The templates or Site URL weren't set (4.4, 4.5) |
| "Error sending magic link email" or "Error sending confirmation email" | Check Supabase → Logs → Auth. `535 ... Username and Password not accepted` means the app password or username is wrong: make a new app password for the same Gmail account the username names (4.3) |
| "This email can't sign up yet" | The invite check is on and nobody invited that email (4.2) |
| A build stops asking to install `expo-dev-client` or `expo-updates` | Pull main: both are in `apps/mobile/package.json` |
