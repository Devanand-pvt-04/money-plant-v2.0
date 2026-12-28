# 0064: Fraud rescue, payday plan with goals, and money check-up

Decided by Deva on 2026-12-28, in the thread "Plan innovative next features",
from a plan of ten new ideas (Deva said "Proceed" to the three recommended
ones). Adds HOME-7, BUD-7 and NW-8. All three are JavaScript and
packages/core only (over-the-air, no new build). Decision 0059's rule holds:
the path without AI is built first and is complete; AI only makes it plainer.

## HOME-7 Fraud rescue

A debit the user didn't make is real money gone, so the entry stays in the
ledger and the app helps get it back.

| Part | Choice | Why |
| --- | --- | --- |
| Ways in | "I didn't make this" on the entry page. Review's "Not mine" asks "Not a real payment (remove it)" or "I didn't make this payment". The notification's one-tap "Not mine" (CAP-13) still removes in the background, then replaces its notification with "Removed. Didn't make this payment? Get help", which puts the entry back and opens the rescue | Removing a fraud debit would hide money that really left |
| "Was this you?" | At capture, the phone asks with buttons "Yes, me" and "No, get help" when a debit is at night (00:00 to 05:00) and the user had no debit in those hours in the last 90 days; when three or more debits leave one account or card within 10 minutes, two of them to new payees; on a card's first charge in a new currency; or on a first payment to a new payee above the user's 95th-percentile spend of the last 90 days (HOME-5's checks, run at capture) | Plain rules on the phone, like the leak finder |
| Noise | Once per entry, at most three a day. "Yes, me" stops the question for that payee; two "Yes, me" at night stop the night check | A false alarm a day would teach people to ignore it |
| Rescue screen | A clock with the deadline for the user's best protection, then steps in order, each ticked when done: block the card or UPI (the bank's helpline, typed once per account and kept in the user's metadata under `helplines`, so no bank is named in the app; the button only opens the dialer), call 1930, report on cybercrime.gov.in, and a complaint ready to copy | The first hours decide whether money comes back |
| Complaint text | Amount, date and time, payee as the bank wrote it, reference number and account digits, from the entry's parsed fields, with a line asking to block and reverse it under RBI's customer liability rules. The user copies it; the app sends nothing | Raw SMS never leaves the phone, and nothing is sent for the user |
| The clock's rules | A dated table in packages/core, chosen by the debit's date. Debits up to 31 December 2026: zero liability for a breach elsewhere if reported within 3 working days of the bank's alert, limited (₹5,000, ₹10,000 or ₹25,000 by account type) within 4 to 7 working days, then the bank's policy; provisional credit within 10 working days, a decision within 90 days (Commercial Banks Responsible Business Conduct Directions, 2025). Debits from 1 January 2027: zero liability within 5 calendar days of the debit; a decision within 45 days (60 for cross-border); card holders' provisional credit within 5 calendar days (Third Amendment Directions, 2026, dated 24 June 2026). Working days count Monday to Friday, so the date shown is never later than the real one | The law changes in four days; a debit's own date picks the rule |
| Tracking | New synced table `disputes` (one per disputed entry): reported time, the steps done, the bank's complaint number, the 1930 or portal acknowledgement number, and a state (open, money back, closed). The entry shows "Disputed" with its state, and a reminder comes on the day the bank should have credited the money back | Ref numbers are what the bank asks for later |
| Category | The entry keeps its category, so the month shows the money as gone while it is. When money comes back, LED-5's refund matching links the credit and nets it (decision 0063), and the dispute shows "Money back"; "Money came back" on the rescue screen does the same when the credit didn't say refund | The ledger stays true without a special category |
| Scam message warning | Later, with the next native build: the parser would mark a business SMS that asks for KYC, a PAN or card update, or says an account is blocked, and carries a link, and the phone would warn "Banks don't ask for KYC by link." The SMS receiver passes only money messages to the app today, so this needs a native change and a new APK | Keeps the three features over-the-air |
| AI part | The "Was this you?" entry and the rescue screen carry AI-3's "What is this?", which names a cryptic payee so the user can tell a forgotten subscription from fraud | Fewer false reports |
| Without AI | Everything above; the payee shows as the bank wrote it, with the entry's sources (LED-2) | |

The clock and steps are guidance with their source and date on the screen,
never legal advice. The rule table is checked each year.

## BUD-7 Payday plan, with goals and yearly costs

| Part | Choice | Why |
| --- | --- | --- |
| Goals | "Goa trip ₹40,000 by March", or a yearly cost "Car insurance ₹18,000 every August". New synced tables `goals` (name, kind goal or yearly, target in minor units and its currency, due date or due month and day, an optional linked account, paused) and `goal_asides` (goal, month, amount; a negative row records money used) | Big once-a-year bills stop wrecking a month |
| Progress | A goal linked to an account (savings, RD, fund) shows that account's balance from its postings. An unlinked goal shows the sum of its set-aside rows. A yearly cost starts again after its payment: "Used for car insurance" adds the negative row | Sums of rows, never a stored total |
| Set-asides | Only labels: nothing moves. Unlinked set-asides stay in the spending accounts, so safe to spend (HOME-6) takes this month's off | The app never moves money |
| Monthly amount | What is left divided by the months to the due date, rounded up to the rupee; a goal past its date asks for a new date | |
| The plan | When a credit like the usual income arrives (HOME-6's income check, decision 0063), one notification: "₹62,000 arrived. Booked: rent, SIPs, EMI. Set aside: car insurance ₹1,500, Goa ₹4,000. Safe to spend: ₹28,000." Tapping opens the plan, where each set-aside can be changed or skipped; "Save plan" writes this month's set-aside rows. Once per income; "Payday plan" in Settings turns it off; with irregular income the plan opens from Home instead | Every rupee gets a job when it arrives |
| Where it shows | Goals on the Budgets tab and the Safe to spend page; behind-plan goals in the month review | |
| AI part | The month review write-up gets each goal's progress and says what would get a behind goal back on track | |
| Without AI | Fixed lines with the phone's numbers: "Goa trip is ₹2,000 behind. ₹1,000 more a month gets it back by March" | |

## NW-8 Money check-up

On the Money tab, one line with the score and what to fix first opens a
page: a score out of 100 from six checks, folded, each opening to its
number, its aim, why it matters and one next step. The month review shows the score
and its change.

| Check | Number | Full marks | No marks |
| --- | --- | --- | --- |
| Emergency money | Bank, cash, wallets and deposits, divided by the average monthly spending of the last three full months | 6 months | 0 |
| Savings rate | Income minus spending, divided by income, over the last three full months | 20% or more | 0 or less |
| Card use | What cards owe divided by their limits (cards with a limit, LED-12) | 30% or less | 90% or more |
| Debt payments | Money paid into loan accounts (EMIs and prepayments), divided by income, over three months. A card bill paid in full isn't debt, so cards count under Card use instead | 30% or less | 60% or more |
| Insurance | Two questions, kept in the user's metadata under `checkup`: health cover, and term cover or no one depending on the income. Insurance payments in the last year pre-fill "yes, I think" | Both yes | Both no |
| Budgets kept | Share of budgeted categories within budget last month | All | None |

| Part | Choice | Why |
| --- | --- | --- |
| Score | The average of the checks that have data, rounded. The first score worked out for a month is kept in the user's metadata (`checkup.scores`, last 12) so the month review's change stays the same. With fewer than three, "Not enough data yet" | Friends who joined recently still see a fair result |
| Spending | Spending categories, the user's share, refunds netted (decision 0063), leaving out transfers and entries with an open dispute (HOME-7) | The same number as Budgets, without a fraud skewing it |
| Fix first | The lowest check, with its step | One clear action |
| Thresholds | One table in packages/core, each with its reason shown on the page | No hidden maths |
| Wording | "Money check-up", never a credit score | |
| AI part | The month review write-up gets the six numbers and explains the first fix in plain words | |
| Without AI | The fixed "Fix first" line and steps | |

## How it runs

- New synced tables `disputes`, `goals` and `goal_asides`, each with
  `updated_at`, `deleted_at`, a client UUID, row-level security and a case in
  `supabase/tests/database/rls.test.sql`. Helplines and check-up answers ride
  in the user's metadata like HOME-6's settings.
- The AI parts use existing jobs only: explain (AI-3) and the month review
  write-up. No new job kind or cap.

## Order of work

| Build | What |
| --- | --- |
| 1. HOME-7 Fraud rescue | Rule table and clock in packages/core with tests, disputes table, rescue screen and ways in, then "Was this you?" |
| 2. BUD-7 Payday plan | Goals and set-asides (tables, screens, safe to spend), then the plan and its notification |
| 3. NW-8 Money check-up | Checks in packages/core with tests, the page, the month review line |

## Not chosen now

The other ideas stay as they were: forgotten money finder, an "If I'm not
around" vault, Future you, card rewards, a wait list, voice quick add and a
household view; from decision 0059's list, tap-to-teach SMS templates (next
after these), receipt photos, year in money, named groups, a tax year pack and
encrypting notes. Account Aggregator and full end-to-end encryption stay
parked.
