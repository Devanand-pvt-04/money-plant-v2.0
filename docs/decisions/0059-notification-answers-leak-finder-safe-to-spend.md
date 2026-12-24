# 0059: Answer from the notification, leak finder, and safe to spend

Decided by Deva on 2026-12-24, in the thread "Shape the next big features for
Money Plant", from a shortlist of twelve ideas (Deva said "Proceed" to the
three recommended ones). Adds CAP-13, HOME-5 and HOME-6, widens AI-0, and
takes the "can I afford it?" planner and unusual-charge notes off the
out-of-scope list (decision 0051 left both for later).

## AI first where it is easy, never required

Deva's rule, added to AI-0: when AI can easily make a feature or flow better,
build the AI part in from the start, and build the path without AI so that
a user with AI off, out of allowance or failing misses nothing that matters.
The no-AI path is built first and is complete on its own; AI makes it
quicker, plainer or smarter. Decision 0051's five checks still apply: a
manual way exists, numbers come from the phone, nothing is saved without the
user (apart from categorise answers at 0.8 or more), failing is quiet, and
the one AI switch covers it.

Every new feature's PRD row now has an "AI" part and a "Without AI" part.

## CAP-13 Answer from the notification

When an entry is captured, its notification asks the one question Review
would ask, with buttons:

| Entry | Notification | Buttons |
| --- | --- | --- |
| Category known (rule, pattern, dictionary or AI at 0.8+) | "₹450 at Zomato · Food" | Looks right · Change · Not mine |
| Category not known | "₹450 at RAZ*PAYU 88213. What was it?" | the two likeliest categories · Choose |
| Payment to a person | "₹500 to Gobal" | Lent · Split · Spent · Choose |

| Part | Choice | Why |
| --- | --- | --- |
| Which entries | Setting "Notify me": Only when I'm needed (default: entries that would go to Review), Every entry, Off | Asking about every entry nags; the default only replaces Review |
| Buttons that don't open the app | Looks right, Not mine, a category, Lent, Spent. Native action receiver hands the answer to the existing headless capture task, which writes it on the phone and syncs as usual | One tap, no app start |
| Buttons that open the app | Change, Choose, Split: open that entry's picker or the split screen | They need more than one tap |
| The two likeliest categories without AI | The categories this user picked most for entries of the same payee kind (person, business, card), amount band and time of day in the last 90 days | Learned patterns already use these signals (CAT-8) |
| AI part | When no local layer knows the payee, the capture task queues the existing categorise job and an AI-3 explain, posts the notification at once with the local guesses, and updates it in place if an answer comes within 8 seconds: "₹450 at Zomato (AI guess) · Food?" | Never delays the notification |
| Without AI | The notification keeps the local guesses and the payee as the bank wrote it | The same question, one tap more at most |
| An answer | Counts as a Review answer: corrections feed rules and patterns (CAT-3, CAT-8) as today; the entry leaves Review | One path for learning |
| Lock screen | The public version says "New entry to check" with no amount or payee unless the user turns on "Show amounts on lock screen" | Amounts are private |
| Limits | At most 20 a day; past that, entries wait in Review and one summary notification says how many | |
| Build | Native change (notification actions) so app.json moves to the next version and a new APK is built | Over-the-air updates must not reach a build without it |

As built (app 2.0.8):

- Android shows at most three buttons, so a payment to a person asks Lent ·
  Split · Spent (Choose is a tap on the notification, which opens the
  entry). Lent opens the app, because it needs the person picked, as in
  Review. Money from a person asks Paid me back · I borrowed it · Looks right.
- "Not mine" removes the entry, as Remove does in Review (a soft delete, so
  the message is never imported again).
- The AI part uses the categorise job only. The capture task's categorise
  run answers first; if the AI queued the payee, one more run is made before
  the 8 seconds end. An explain answer adds nothing a button can use, so it
  stays on the entry's "What is this?".
- Settings live in the user's metadata under `entry_notify` (mode and lock
  screen amounts), like HOME-6's. The day's count stays on the phone.
- Links from the notification use the widgets' link list (decision 0036), so
  only the entry, its category picker, Split and the person screens can open.
- Answering in Review, or removing the entry, clears its notification.

## HOME-5 Leak finder ("Worth a look")

The phone checks entries and recurring payments with plain rules and lists
what is worth a look on Home (at most three) and in the month review (all of
the month's):

| Check | Rule (all on the phone) |
| --- | --- |
| Price went up | A recurring payment's amount is more than 5% above the median of its last three payments |
| Charged twice | Two debits with the same payee, amount and account within 10 minutes that dedupe (LED-3) kept apart |
| Bank charges | Entries the parser marks as fees (alert charges, minimum balance, annual or late fees, GST on charges, currency markup), summed for the quarter |
| Still paying for it? | Once a quarter per subscription-kind recurring payment: its yearly cost |
| New currency | First charge on a card or account in a currency not seen on it before |
| Big first payment | First payment to a new payee above the user's 95th-percentile spend of the last 90 days |

| Part | Choice | Why |
| --- | --- | --- |
| Each note | Says what was found with the phone's numbers, opens its entries, and has "This is fine", which hides that finding for good on every device. For a double charge it hides that payee's (some shops split one order in two), for a subscription its yearly reminder, and for bank charges that quarter's note. A later, different finding about the same payee can still show | A dismissed note never returns |
| AI part | Notes on a payee that may be cryptic (double charge, new currency, big first payment) carry AI-3's "What is this?", which names the business and suggests a category. Accepting it files the payee, so a payee AI calls a subscription is then asked about in "Still paying for it?" | Plainer payees, more subscriptions found |
| Without AI | Fixed sentences per check, with every amount from the phone. Subscriptions come from the payment's category (Subscriptions, Fitness, DTH), set by the user, a rule or the dictionary | Every check still runs; only payee names stay as the bank wrote them |
| Bank charges | The parser marks a debit SMS that names a fee or charge, on the phone; only the mark leaves it, with the parsed fields. Entries in the Bank charges and fees, or Card interest and fees, categories count too, so statement rows are found | Raw SMS stays on the phone |
| Noise | At most three on Home, newest and largest first; nothing found shows nothing (no empty card) | |

## HOME-6 Safe to spend, and can I afford it

Home shows "Safe to spend until <next income day>: <amount>, about <amount> a
day" with a small line of the money in spending accounts day by day until then,
marking recurring payments, card dues and expected income. Tapping it opens the
forecast and "Can I afford it?".

| Part | Choice | Why |
| --- | --- | --- |
| Formula | Money now in spending accounts (the user picks which; bank and cash by default), minus recurring payments and card dues due before the next income day, minus what is left in this month's budgets until then (or the user's typical daily spend times days, with no budgets), minus nothing else | Plain sums of postings and known dues; no guessing |
| Next income day | Detected from monthly credits from the same payer that look like salary; the user confirms ("Salary around the 1st") or sets it. "My income isn't regular" forecasts to month end instead | Irregular earners still get an answer |
| Can I afford it? | Amount, when (now or a date) and how (in one go, on a card, or in N monthly parts). The line redraws and the phone says Comfortable, Tight (under a week's typical spend left) or Short on <date> by <amount> | The parked planner, without a model making any number |
| AI part | AI-2 Ask recognises "can I afford a 24k phone next week" and fills the what-if (amount must appear in the question, as AI-1's check). Quick add's typing line does the same for "afford 24000 phone" | Asking in words is the natural way in |
| Without AI | The phone's own line reader (packages/core) reads the amount and simple dates ("next week", "on the 5th"); anything else opens the what-if with what it read | The what-if itself never needs AI |
| Currencies | Spending accounts in other currencies convert at today's rate and the card says "estimate" (decision 0017) | |
| Wording | Always "forecast", never a promise; the card shows what it counted | Trust |

## How it runs

- HOME-5 and HOME-6 are JS and packages/core only (over-the-air). CAP-13
  needs a native build. HOME-6's settings (spending accounts, income day and
  amount, irregular) and HOME-5's dismissals ride in the user's metadata like
  the home currency, so they reach every device without a table or migration.
- The AI parts use existing job kinds: categorise and explain for CAP-13,
  explain (AI-3) for HOME-5's notes, and ask (AI-2) for HOME-6's afford
  questions. No new job kind or cap is needed. (The first draft of this
  decision had a `note` job for AI-written sentences; it was dropped while
  building HOME-5, because fixed sentences with the phone's numbers say the
  same and a new kind would need a migration and its own cap.)

## Order of work

| Build | What |
| --- | --- |
| 1. HOME-6 Safe to spend | Forecast in packages/core with tests, Home card and forecast screen, then the what-if and the Ask route |
| 2. HOME-5 Leak finder | Checks in packages/core with tests, the parser's fee mark with fixtures, Home and month review lists, dismissals, and "What is this?" on notes |
| 3. CAP-13 Notification answers | Native actions and headless handling, the likeliest-categories reader, settings, the AI update in place; new APK version |

Safe to spend goes first because it is JS only and the leak finder's "still
paying for it?" and the notification's guesses both reuse its pieces of
recurring and spend history.

## Not chosen now

The other nine ideas on the shortlist stay as they were: tap-to-teach SMS
templates, receipt photos, a statement email inbox, goals and yearly costs,
year in money, named groups, a tax year pack, emulator flows in CI, and
encrypting notes and account digits. Account Aggregator and full end-to-end
encryption stay parked.
