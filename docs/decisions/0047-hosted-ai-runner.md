# 0047: The hosted AI runner

Decided by Deva on 10 December 2026. Builds on decision 0045, which chose
hosted free tiers for AI, and replaces v1's PC worker (decisions 0006 and
0012).

v1 ran AI jobs on a model on Deva's PC, so answers came only while the PC was
on. v2 keeps v1's job queue in Postgres and its checks on every answer, and
moves the runner onto the server as an edge function that calls two hosted
free tiers. The app still never calls a model.

| Decision | Choice | Why |
| --- | --- | --- |
| Where it runs | An edge function, `ai-runner`, claims queued jobs, asks the model, checks the answer and writes it back. Only the service role or a caller with `AI_RUNNER_SECRET` may start it | Nothing to keep running at home. The queue, claim and retry rules from v1 stay as they are |
| First model | Groq's free tier, `openai/gpt-oss-120b`, with a strict JSON schema | Strong, fast and free. Groq keeps no request data by default (see `docs/security.md`) |
| Fallback | Cloudflare Workers AI's free daily allowance, `@cf/meta/llama-3.3-70b-instruct-fp8-fast` in JSON mode, when Groq says its limit is reached or fails | A second free allowance from a second company. Cloudflare doesn't train on or keep request content |
| Both used up | Claimed jobs go back to the queue without counting as a try, and wait for the next run | The app works without AI: rules, patterns and the dictionary still categorise, and the month review shows its numbers |
| What starts it | The categorise function starts it after queueing, so answers come in seconds. A new month review or icon job starts it from the database. A sweep every 5 minutes (pg_cron) catches anything left. The database reads the runner's address and secret from Supabase Vault; without them it starts nothing | Fast answers without polling, and no secret in the repo. Deva asked for manual steps to be automated |
| Fair use | Unchanged: 300 categorise and icon jobs a day per user. New: a user may queue at most 10 month reviews and 30 icon jobs a day | Open sign-up: one account can't use up the shared free allowance |
| What the model gets | Only what v1 sent: a cleaned shop name, a business UPI ID, an amount band, time of day and category names; a month's review facts in whole units of the home currency; a new category's name. Never SMS text, account numbers or phone numbers | The data rules (`CLAUDE.md`) are unchanged by moving the model |
| Checks | v1's, ported: category keys must come from the list; every amount in a month review must be one of the facts (2% rounding), in the facts' currency, and every percent within 1 point; icon words are single lower-case words | A hosted model is stronger but can still invent a figure |
| Turning it off | Each user has an AI switch in Settings, on after the consent screen, which now names Groq and Cloudflare | ACC-5: the user knows which services see what, and can say no |

## Limits

Groq's free tier for this model allows 30 requests a minute, 1,000 a day,
8,000 tokens a minute and 200,000 a day. Categorise jobs that share a
category list go to the model together, up to 20 at once. Cloudflare's free
allowance is 10,000 neurons a day. If both are used up, jobs wait until the
next day's allowance; nothing is paid for.

## Not done

- No paid plan, and no third model.
- The eval set from v1's worker (`services/ai-worker/src/eval`) is not ported
  yet. A model or prompt change should be scored against it before it ships.
