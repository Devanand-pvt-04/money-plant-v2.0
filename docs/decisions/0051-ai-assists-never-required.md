# 0051: AI assists, and is never required

Decided by Deva on 14 December 2026, after the month of use that followed the
friends release. Builds on decisions 0012 and 0047. Replaces the "Ask-anything
AI chat and a bigger role for AI" row that the PRD left for phase 2.

## The principle

Deva's rule: Money Plant's core must work the same whether a user has AI or
not, and whether the AI is working or not. v2 already meets it. With AI off,
out of its daily allowance or failing, rules, learned patterns and the
dictionary still categorise, misses go to Review, and the month review shows
all its numbers. Every AI feature from now on must pass these five checks
(PRD AI-0):

| Check | What it means |
| --- | --- |
| A manual way exists | AI only speeds up or explains something the user can already do by hand. A feature with no manual way is not built |
| Numbers come from the phone | A model never produces an amount, a balance or a total the user sees. It may pick filters or words; the phone does the maths from the ledger |
| Nothing is saved without the user | AI fills in a form or suggests; the user saves. The one exception stays as it is: a categorise answer at 0.8 or more is applied and shown as "AI" (decision 0012) |
| Failing is quiet | When AI is off, used up, slow or wrong, the feature falls back to its manual way with at most one line saying so. No spinner blocks a screen and no error stops a save |
| One switch covers it | The AI switch in Settings turns off every AI feature, old and new |

## What AI does today (unchanged)

1. Names merchants that rules, patterns and the dictionary don't know, as the
   last CAT-2 layer.
2. Writes the month review's words above the phone's numbers (BUD-4).
3. Picks an icon for a new category whose name matches none (CAT-1).

All three run through `ai-runner` on Groq's free tier with Cloudflare Workers
AI as the fallback (decision 0047).

## What AI does next

| | Feature | What the user sees | Manual way | What the model gets | What the model returns |
| --- | --- | --- | --- | --- | --- |
| AI-1 | Type it like a message | A line at the top of Quick add: "450 lunch with Gobal, split half, HDFC card". The add screen fills in, and the user checks it and taps Save | The add screen as today | The typed line with people and account names replaced by placeholders (P1, A1), the category names, today's date and the home currency | A draft in a fixed JSON shape: amount as written, currency, date, payee, category key, account placeholder, people placeholders and split |
| AI-2 | Ask your money | An Ask box above Activity search: "What did I spend on Swiggy since Diwali?" The answer is a number or a short table, worked out on the phone, with "Open entries" behind every figure | Activity search and filters | The question with people and account names replaced, the category names, today's date and the home currency. Never an entry or an amount from the ledger | A query in a fixed JSON shape: date range, categories, payee words, account and people placeholders, money in or out, amount range, then one of total, count, list or monthly average, grouped by nothing, category, payee, month or account |
| AI-3 | What is this charge? | On an entry or a Review card with a cryptic payee ("RAZ*PAYU 88213"): a plain name, the kind of business, a suggested category and a one-line reason, marked "AI guess" | The payee as the bank wrote it | What categorise already sends: the cleaned payee, a business UPI ID, an amount band and the time of day | A name, a kind of business, a category key, a reason and a confidence. "Don't know" is a valid answer |

### How each one fails quietly

- **AI-1.** The phone first reads the line itself: an amount, "split half",
  and names that match the user's people, accounts and categories. That alone
  handles short lines like "450 lunch" with AI off. When something is left
  over, it asks the model and waits up to 10 seconds. With no answer, the form
  opens with what the phone found, and the typed line goes in the note.
- **AI-2.** With no answer, the question opens Activity with the payee words
  and dates the phone could read itself. A question the fixed shape can't hold
  ("Should I buy a car?") gets "I can only answer questions about your
  entries" and the same fallback.
- **AI-3.** With no answer, the payee stays as written. Every answer stays a
  suggestion: accepting it saves a rule for that payee (CAT-3), and an answer is
  never shared to the dictionary.

### Checks on answers

As in decision 0047, nothing from the model is used before it passes a check:

- **AI-1.** The draft's amount must appear in the typed line, and its date
  must be one the line names, or today. Placeholders must be ones the phone
  sent, and the category key must come from the list. A draft that fails a
  check is dropped, not repaired.
- **AI-2.** The query must match the fixed shape, with placeholders and
  category keys from the request. The phone shows the filters it ran ("Payee
  contains Swiggy · 1 Nov to today · Money out") so a wrong reading is visible
  and editable.
- **AI-3.** The category key must come from the list. Below 0.6 confidence the
  answer is shown as "Not sure".

## How it runs

- **Same queue.** New job kinds `draft_entry`, `ask` and `explain` go through
  `ai_jobs` and `ai-runner`, with the same claim, retry and logging rules. The
  phone doesn't call a model.
- **Fast answers.** A new job of these kinds starts the runner from the
  database, as month review jobs do. The phone watches its own job row over
  Realtime and stops waiting after 10 seconds (AI-1, AI-2) or 30 seconds
  (AI-3).
- **Short-lived payloads.** `draft_entry` and `ask` payloads and answers are
  cleared once the phone has read the answer, or after 1 hour at the latest.
  They hold what the user typed, so they shouldn't sit for 30 days like other
  jobs.
- **Limits per user per day.** 30 typed adds, 30 questions and 50 explains,
  on top of the existing caps. Groq's free tier allows about 1,000 requests a
  day for everyone together, so one person can't use it up. Past a cap, the
  feature falls back to its manual way for the rest of the day.
- **No new build.** Edge function, migration and JS only. The app version
  doesn't change.

## Privacy

What the user types in AI-1 and AI-2 goes to Groq (or Cloudflare). The phone
swaps the names of the user's people and accounts for placeholders before
sending, and swaps them back in the answer, so friends' names don't leave
the phone. Other words the user types do. The consent screen (ACC-5) and
the privacy policy say so in the same PR that adds each feature.

## Order of work

| Build | What |
| --- | --- |
| 1. Groundwork | Port v1's eval set (`services/ai-worker/src/eval`) to score `ai-runner`'s prompts and models, and add cases for AI-1, AI-2 and AI-3. Confirm one categorise answer reaches a phone end to end. Add the AI-0 checks to the review list in `docs/security.md` |
| 2. AI-3 What is this charge? | The `explain` job, the entry page and Review card line, accepting into a rule |
| 3. AI-1 Type it like a message | The phone's own line reader, the `draft_entry` job, Quick add's typing line |
| 4. AI-2 Ask your money | The query shape and its runner on the phone, the `ask` job, the Ask box in Activity |

Each build is scored on the eval set before it ships. AI-3 comes first
because it reuses categorise's payload and checks, so it is the smallest.

## Not chosen now

| Idea | Why not now |
| --- | --- |
| Notes on unusual charges ("Electricity is twice your usual") | The phone can spot these without AI. When built, AI only writes the sentence |
| "Can I afford it?" planner | Large; needs a cash-flow projection on the phone first |
| Receipt photos | The photo would go to Groq, and it is a large build |
| Learning new SMS formats | Raw SMS never leaves the phone. It would need a masked template and a change to that rule |
| A free-form chat | It can't promise numbers from the ledger. AI-2's fixed query shape can |
