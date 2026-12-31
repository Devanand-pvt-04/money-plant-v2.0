# Money Plant PRD

21 Oct 2026, updated 3 Dec 2026 for v2 · Deva. This file is the source of truth for v2.

**v2 (decision 0045).** v1 defined an MVP for Deva and friends. v2 is the same app made ready for anyone who signs up. The requirements below are v1's, with the rows decisions 0045 and 0046 change updated: sign-up (ACC-8, built by decision 0048), what the consent screen says about AI (ACC-5), hosted AI, distribution, backups and end-to-end encryption. Who the users are, the success targets and the v2 milestones are still to be decided; see "Open for v2" at the end.

Money Plant is an Android app (iOS later) for Deva and friends. It keeps one accurate, cloud-synced ledger of all their money and fills it mostly without typing. This PRD defines the MVP. `docs/architecture.md` describes how it is built.

## Overview

The MVP succeeds if Deva and friends trust its monthly numbers and keep them up to date in under 2 minutes a day.

**Problem.** Money is spread across several bank accounts, cards, UPI apps, a broker, FDs and autopays, and each app shows only its own slice. Manual trackers are accurate but tedious. Bank-linked trackers cost money and miscategorise transactions. Personal IOUs live in Splitwise or in memory, and settling one takes manual back and forth.

**Users.** Deva and 20 to 50 friends: salaried, aged 22 to 35, on Android or iPhone. They use two or more UPI apps, at least one card, starter investments and a few autopays.

**Goals.**

1. Capture most transactions without typing.
2. Keep balances that match the bank.
3. Show budgets, overspending and its causes, with an AI month review.
4. Show net worth across accounts, deposits and investments.
5. Send a reminder before every autopay, EMI and IOU due date.
6. Track lending and borrowing between friends, settled through any UPI app.

**Success metrics.**

| Metric | Target | How it is measured |
| --- | --- | --- |
| Auto-captured share of transactions | 85% on Android, 50% on iPhone | Entries by source, per user per month |
| Balance accuracy | Within ₹1 of the bank after review | Ledger balance versus latest SMS balance or statement |
| Daily effort | Under 2 minutes | Time spent in the review inbox |
| Auto-categorisation accuracy | 90% accepted without change | Share of AI or dictionary categories the user does not edit |
| Retention | 60% of friends active after 30 days | Weekly active users |

These targets are starting guesses to test with the first friends, not benchmarks.

## MVP requirements

The MVP has 73 requirements across 11 areas. "Must" items block the first release to friends. "Should" items can follow within weeks.

### Accounts and sign-in

| ID | Requirement | Priority |
| --- | --- | --- |
| ACC-1 | Sign up and sign in with an email OTP (phone OTP after the MVP, since SMS OTPs cost money) | Must |
| ACC-2 | App lock with a fingerprint or face, falling back to the phone's own PIN, pattern or password. It locks on start and after a minute in the background, and can be turned off in Settings after unlocking | Must |
| ACC-3 | Data syncs across a user's devices and works offline | Must |
| ACC-4 | Export all data as CSV, and delete the account along with all its data. Deleting asks for a typed confirmation and offers the export first | Must |
| ACC-7 | Clear all my data but keep the account: every entry, account, category, rule and IOU is removed on the phone and the server, and the app starts again from first run. Typed confirmation, export offered first | Must |
| ACC-5 | Onboarding consent screen that explains SMS reading, cloud sync, contacts and AI use. It says AI runs on hosted services (Groq, or Cloudflare Workers AI when Groq's daily limit is used up) that get only a shop name, a rough amount and category names, plus, once AI-1 and AI-2 ship, what the user types into them with people and account names left out (decision 0051), and that AI can be switched off in Settings (decisions 0012 and 0045). It also says plainly that the app is run by its developer, not a company, who as the server's admin could technically see a user's entries and doesn't look. No personal name. A protection or control (encrypted backups, the AI switch, export and delete) is named only once it exists, so the AI point comes with the AI runner and its switch | Must |
| ACC-8 | Anyone can sign up with an email (decision 0045). Asking for a sign-in code passes a captcha (Cloudflare Turnstile, checked by Supabase Auth) and Supabase Auth's rate limits: one code a minute per email, a cap on code emails an hour for the whole project, and per-IP limits on code requests and checks. The sign-in email sender must cope with the volume. A privacy policy and an account deletion page are served with the web app and linked from Settings and the consent screen (decision 0048) | Must |
| ACC-9 | Friend links: an invite links the two people once the invited email signs up (invites no longer gate sign-up, decision 0048), and a member can send a friend request to an email from a person page. Once both sides accept, each side's person account fills in the other's name, email and UPI ID, and IOUs with that person are shared by default. Either side can unlink (decision 0016) | Must |
| ACC-10 | First run is a short wizard (welcome, consent, name and UPI ID, SMS permission and import range), then a "Finish setting up" card on Home for the rest (UPI notifications, contacts, CAS import, first budget, invite a friend) that goes away once done or dismissed. Every tab has an empty state that says what fills it (decision 0016) | Must |
| ACC-11 | Home currency: picked in the first-run wizard (INR by default) and changeable in Settings. Every total (Home, Activity, budgets, net worth, month review) shows in it (decision 0017) | Must |
| ACC-12 | Each account has its own currency, chosen when it is added (the home currency by default) and changeable only while the account has no entries. Its balance, entries and balance checks are in that currency, with the home value beside a foreign balance (decision 0017) | Must |
| ACC-6 | Custom account types: the user names a type (for example Chit fund, PF, Gold) and picks its class (asset or liability) and whether it counts toward net worth. Custom types behave as plain manual accounts | Must |

### Capture

| ID | Requirement | Priority |
| --- | --- | --- |
| CAP-1 | Android: read new bank and card SMS from known senders and create entries | Must |
| CAP-2 | Android: import past bank SMS from a date range the user picks (1, 3, 6 or 12 months, or custom dates; 6 months by default), on first run and later from settings. Importing a range again never creates duplicates | Must |
| CAP-3 | Android: read UPI app notifications to add payee names to entries | Should |
| CAP-4 | iOS (after the Android MVP): accept bank SMS text from a Shortcuts automation, with a guided setup | Must |
| CAP-5 | Import bank and card statements (CSV, XLS, PDF, including password-protected PDFs) | Should |
| CAP-6 | Import CAS PDFs from NSDL, CDSL, CAMS and KFintech | Must |
| CAP-7 | Quick add in 3 taps, with smart defaults, in three modes: Spent, Received and Transfer (From and To accounts, for moving money between banks, paying a card bill or withdrawing cash). The date and time default to now and open the phone's pickers | Must |
| CAP-8 | Show parse failures per bank so broken formats are noticed | Should |
| CAP-10 | Foreign-currency spends in Indian bank SMS ("USD 25.00 spent on HDFC card") create an entry on the rupee card or account at that day's rate, marked "estimated rate" until the statement or a later SMS gives the rupee amount, which replaces it (decision 0017) | Must |
| CAP-11 | Any bank, card or wallet, in India or abroad: the phone checks SMS from any business sender (never a phone number) for an amount and a money word, and reads the ones that match. Every sender is treated alike, and no screen names a list of supported banks. The account comes from the user's link for that sender, from the bank's own rules where the app has learnt them, or from account digits that match exactly one of the user's accounts; otherwise the message waits in Review until the user picks the account once, or ignores the sender. Settings → Bank SMS lists every sender alphabetically, with counts of messages read and missed. Rules for more banks are learnt over time from shared samples (decisions 0017, 0019) | Must |
| CAP-12 | ~~Notifications from any app the user approves~~ Dropped (decision 0019): only the built-in UPI and bank apps of CAP-3 are read; no other app is read or asked about | Won't |
| CAP-9 | Share an anonymised sample of a message the app couldn't read: the phone replaces digits, names, UPI IDs and references, shows the result, and opens the share sheet only when the user taps Share. Nothing is sent automatically (decision 0016) | Must |
| CAP-13 | Answer from the notification: a captured entry's notification asks what Review would ask, with buttons (Looks right, Change, Not mine; the two likeliest categories and Choose when the category isn't known; Lent, Split, Spent for a person). One-tap answers are saved without opening the app and count as Review answers. "Notify me" setting: only when needed (default), every entry, off; at most 20 a day; the lock screen hides amount and payee unless the user allows them. AI: when no local layer knows the payee, a categorise and explain answer arriving within 8 seconds updates the notification in place ("Zomato (AI guess) · Food?"). Without AI: the likeliest categories come from the user's own picks for similar entries (decision 0059) | Should |

### Ledger and accuracy

| ID | Requirement | Priority |
| --- | --- | --- |
| LED-1 | Double-entry ledger: every entry moves money between two accounts | Must |
| LED-2 | Every entry stores its sources and a confidence score, and the user can see them | Must |
| LED-3 | Merge duplicates of the same payment from different sources | Must |
| LED-4 | Detect transfers between the user's own accounts and card bill payments; the user can undo a wrong pairing ("Not a transfer"), which is never made again (decision 0063) | Must |
| LED-5 | Match refunds and reversals to the original debit: a credit whose SMS says refund, refunded, reversed or chargeback links to an expense from the same account in the 60 days before, of at least that amount (after earlier refunds for it) and to the same payee or, when one side names no payee, for the exact amount, and takes its category (decisions 0013, 0063). Statement rows that say so count too | Should |
| LED-6 | Review inbox for low-confidence entries, new merchants and payments to people. Entries can be reviewed a payee at a time ("category for all", "all look right"), entries older than 30 days confirmed together, and a single entry accepted with a swipe right or removed with a swipe left (after a confirm). Questions (balance gaps, new senders, patterns) are one-line rows that open their choices in a sheet, and entries that already have a category can be confirmed together (decision 0028) | Must |
| LED-7 | Compare the ledger balance with balances in SMS and statements, and flag gaps | Must |
| LED-12 | Credit cards know what they really owe: from the credit limit (entered once) minus the available limit in each card SMS, from the total due in statement SMS, or from a balance the user sets. A gap becomes a Review item that adds the missing entries, records one "unrecorded card spending" entry or only adjusts the balance; the user chooses each time. A bill payment that would take a card above zero asks the same question. The card learns its billing cycle from statement SMS (editable): it shows the latest bill and whether payments cleared it, this cycle's spending, and a due reminder on Home (decision 0024) | Must |
| LED-8 | The user can edit every field of an entry. A field the user changed is never overwritten by re-parsing, dedupe, sync or AI; the parsed values stay visible in the source. Entry detail edits one field at a time, in a sheet that stays above the keyboard (decision 0015) | Must |
| LED-9 | Mark an entry as not a real transaction, or ignore a sender; ignored entries stay ignored on re-import | Must |
| LED-11 | Entries in any currency: each posting keeps its own currency and a transaction's postings sum to zero in each one. A transfer between accounts in different currencies records both amounts actually moved, and shows the rate it implies and its cost against that day's market rate (decision 0017) | Must |

### Categories

| ID | Requirement | Priority |
| --- | --- | --- |
| CAT-1 | A small editable default set with an icon and colour each (a category the user makes gets an icon from a word in its name, such as Car, Gym or Badminton, matched against all of Material Design Icons' names and other names; any icon can be changed in Edit, with a search over the whole set; decision 0013): in three groups. Spending: Food, Groceries, Transport, Shopping, Bills, Rent, Health, Entertainment, Travel, Family, Gifts and Other. Moved, not spent: Investments and Cash withdrawal. Income: Salary, Bonus and Other income. No preset sub-categories; the user adds their own (Food > Breakfast). A dictionary or rule match for a sub-category the user doesn't have lands on its parent | Must |
| CAT-2 | Categorise in this order: user rules, learned patterns, merchant dictionary, AI model | Must |
| CAT-3 | Let a correction become a rule ("always do this for this merchant") | Must |
| CAT-4 | For payments to people, ask once and remember per person; offer to create an IOU. Learned patterns run first, so a matched payment to a person (a bus conductor's UPI ID) is not asked about. A payee linked to one of the user's people counts as a person; a shop's UPI ID counts as a business; a rule remembers which it was made for (decision 0063) | Must |
| CAT-5 | Categories have two levels (Food > Lunch). An entry can sit on a parent; reports and budgets roll children up into the parent. Moving, renaming or merging a category keeps its history | Must |
| CAT-6 | Each entry shows why it got its category: a rule, a learned pattern, the merchant dictionary, or AI with its confidence | Must |
| CAT-7 | One screen lists all rules and learned patterns, each of which can be edited, paused or deleted, grouped by category with how often its category was kept or changed (decision 0037). A rule or pattern can carry a default note, added to entries it categorises that have no note of their own | Must |
| CAT-8 | Learn patterns from corrections: when 3 or more corrections in 30 days agree on time of day, weekday, amount band, account and payee kind, propose a pattern the user accepts or edits. Matches start as suggestions and can auto-confirm once the user allows it. When the habit drifts (a new price, a later time), propose widening the existing pattern; offer to pause one the user keeps correcting (decision 0033), or to make it ask first; offer to let one that keeps being right file by itself (decision 0037) | Must |

### Budgets and month review

| ID | Requirement | Priority |
| --- | --- | --- |
| BUD-1 | Monthly budgets on the categories the user picks: a default that applies to every month, and an override for one month only that can be reset. A change to the default applies from next month: this month and the months before keep the budget they had, and "<Month> only" changes this month (a default first set this month changes right away; a budget accepted in a month review applies from the month after the reviewed one) (decision 0058). When changing an existing default, the user can pick "Now" instead, so this month takes the new amount too (decision 0062). One page lists every default, each sub-category under its category, with their total and what each category usually spends (decision 0062). A branch has either one budget on the parent, covering the parent and its sub-categories, or budgets on its sub-categories, never both. The month's total budget is the sum of the category budgets; there is no separate overall budget. Only spending in budgeted categories counts against the total; the rest is shown as spending outside budgets. Investments, cash withdrawals and transfers between the user's own accounts are not spending: the first two have their own category group (CAT-1), and all three are listed apart | Must |
| BUD-2 | Mid-month pace alerts when a budgeted category, or the month's total budget, is on track to overspend. Every budget bar, the total's and each category's and sub-category's, shows a pace marker. A category budgeted through its sub-categories gets a bar and pace for their budgets added up for how far through the month it is. The total and each category under budget also show a daily allowance: what is left divided by the days left, today included (decision 0015). Categories list over budget first, then on pace to go over, then by share used; a menu also orders them by share used, budget, spent or name (decision 0013) | Must |
| BUD-3 | Each budget's page opens on the entries that count against it (by day, by place or biggest first, filtered by place, sub-category or account), with spending drawn against an even pace, and insights: safe to spend a day, where the month ends, an entry that stands out, last month by the same day, the last 6 months, the split by sub-category and place, recurring payments still due, and carry-over. Payee spellings of one shop count as one place (decision 0038). The budget amount on the page's money card opens one sheet with everything about the budget: every month, this month only, carry-over and overspends coming off (decision 0041) | Must |
| BUD-4 | Month review, open from 12 am on the month's last day: "I'm done" closes the month whenever the user feels it is over and asks for the AI write-up at once, otherwise it closes by itself at midnight; reminders at 8 pm on the last day (unless closed) and 9 am on the 1st. Changes since the user last opened a review are listed in a "Since you last looked" card and tagged on the cards they changed (decisions 0043, 0044, 0066). It is also open any time for past months under Budgets: spent against the total budget, what went over and why (top payees and largest entries against the 3-month average), uncategorised entries to review, and suggested budget changes the user can accept, edit or ignore in one tap. Suggestions use the middle of the last 3 months with one-off purchases left out, to the nearest ₹100, and offer Lean, Typical and Roomy amounts; an ignored suggestion stays in that month's review under Ignored with Bring back (decision 0044). Every number opens the entries behind it. The review shows the month's habits as tiles (weekends, small payments, late nights, no-spend days, top place, busiest day). It starts as a numbers review worked out on the phone; in milestone 6 the phone sends the same facts for an AI write-up shown above the numbers: a summary, the user's spending habits, what went well, ideas for next month, and a cause per overspend linked to its entries (decisions 0012, 0044) | Must |
| BUD-5 | Carry-over, asked per category and per month, with no fixed setting: the month review of last month asks, for each category budgeted in both months, whether to carry its leftover into this month or take its overspend off this month's budget, or leave it. An answer is a rule: while the question is open its amount follows the month's numbers, so a late entry updates it, and an answer that no longer fits is asked again (decision 0043; covers chosen in the review follow too), carried amounts can carry again, an unanswered question carries nothing and stays open until the month ends, "Carry all" answers every open question, and a budget never goes below zero. An overspend bigger than a month's budget keeps coming off the months after until cleared, as each budget allows or spread over 2 to 6 months (the review lists every choice with what it does to the next months' budgets, decision 0044), and the category's budget page can change that or stop carrying the rest. The Budgets tab shows a card while questions are open (decision 0034). Each choice is previewed after older overspends still coming off, the review shows how carries made each budget, and changing the every-month budget keeps past months and this month at what they had (decisions 0055, 0058) | Should |
| BUD-6 | A sub-category that goes over can be covered, if the user chooses, from what its sibling sub-categories have left that month: the over budget goes up and theirs go down by the same amount for that month only, so the category's total stays the same, and no budget goes below zero. Cover starts at the most the siblings can give, and the user can lower it to cover part of the overspend (decision 0056). Offered this month on the Budgets tab and the budget's sheet, and for last month in the month review before its carry questions. A category budgeted through its sub-categories counts what they spent against their budgets added up, and says in words what an overspend means for it (decision 0041) | Should |
| BUD-7 | Payday plan with goals: goals (an amount by a date) and yearly costs (an amount every year in a month), with progress from a linked account's postings or from set-aside rows that only label money. When the usual income arrives, one notification plans it: what is booked, a set-aside per goal, and what is safe to spend; saving the plan records the set-asides, which safe to spend then takes off. AI: the month review write-up says how to get a behind goal back on track. Without AI: fixed lines with the phone's numbers (decision 0064) | Should |

### Net worth and investments

| ID | Requirement | Priority |
| --- | --- | --- |
| NW-1 | Net worth across bank accounts, cash, cards, FDs/RDs, mutual funds, shares, long-term savings (PPF, EPF, NPS, NSC, KVP, Sukanya Samriddhi) and money owed. Money lent to people counts as an asset and money borrowed as a liability, from person balances, on their own "Lent and borrowed" line; a person's debt to the user can be left out when the user doubts it will come back (decision 0018). FDs and RDs count at their value today: what was paid in plus interest earned so far, an estimate until the bank pays it | Must |
| NW-2 | Manual entry for FDs and RDs, with interest and maturity computed (quarterly compounding) and a reminder 7 days before maturity. Paying into a deposit is a transfer from the paying account, so RD instalments matched from SMS are not spending | Must |
| NW-3 | Daily mutual fund values from AMFI's public NAV file, with holdings from a CAS import. SIP debits to a fund's payee become transfers into that fund. A SIP after the CAS date is an order: paid, then in progress until AMFI publishes the NAV of the day the fund house prices it at (the next business day after the debit, or the same day for funds whose CAS shows that), then allotted at that NAV until the next CAS replaces the units. The SIP day is the bank debit's day, not the NAV day, and the user can change the day and amount or mark the SIP stopped; what they set survives later imports. The next SIP shows as due, and each order can be confirmed with its exact units or NAV day from the fund house's message (decisions 0013, 0031, 0054). | Must |
| NW-4 | Net worth history chart by month. Accounts shows net worth split by where it sits (funds, bank, stocks, deposits, the rest) and one row per group, and each group, fund and bank account opens its own page. A fund's page charts its value against money put in over 12 months, from month-end NAVs in AMFI's NAV history (decision 0015) | Should |
| NW-5 | Import an NSDL or CDSL statement (CAS): each demat account becomes a Stocks account holding its shares, ETFs, gold bonds and bonds, valued daily from the NSE closing-price file (BSE as a fallback). The statement has no purchase cost for shares, so cost is unknown until the user adds what they paid; gain shows only once it is known. Money to or from a known broker is a transfer into or out of the demat account, not spending (decision 0014) | Must |
| NW-6 | Long-term savings: PPF, EPF, NSC, KVP and Sukanya Samriddhi as deposits with the current government rate pre-filled and editable, interest estimated on each scheme's rules on top of the balance, which the user updates from the passbook, and payments matched by payee becoming transfers in. EPF's balance is set from the passbook. NPS holds units per scheme, from the NSDL statement or typed in, valued with the NPS Trust daily NAV (decision 0014) | Must |
| NW-7 | Totals in the home currency: amounts in other currencies convert at the rate for their date in budgets, Activity and the month review, and at today's rate in balances and net worth; net worth history uses each month's last rate. Rates come from free daily reference rates, at most a day old (decision 0017) | Must |
| NW-8 | Money check-up as a ladder of five steps (bills covered, safety net, debt under control, spending in plan, growing): the page says which step the user is on and its gap in money, with up to three moves a month that each do the next step in one tap. Every step opens to its workings. The safety net is a month of essential spending (categories the user ticks, plus yearly costs) times 3 to 12 months, against ready money (chosen accounts, less bills due this month and other goals' set-asides), with the gap, the date at a monthly amount and "Make it a goal". A trust line says how much of the spending is filed. Only what the app tracks: no insurance questions, no score. AI: the month review write-up explains the step. Without AI: fixed sentences (decisions 0064, 0065) | Should |

### Recurring payments

| ID | Requirement | Priority |
| --- | --- | --- |
| REC-1 | Detect recurring payments from history and from pre-debit SMS | Must |
| REC-2 | Let the user add a recurring payment manually (EMI, rent, subscription) | Must |
| REC-3 | Reminders 3 days and 1 day before, with a warning if the linked account looks short | Must |
| REC-4 | Mark a recurring payment paid automatically when the matching debit arrives, including a late payment, a new price, or after a missed month (decision 0063) | Must |
| REC-5 | A recurring payment says what it goes into: a spending category, or an RD, PPF-type scheme or fund it pays into, linked by itself from the payee and amount and changeable by the user. Payments into an investment count as money moved, not spending (decision 0042) | Must |
| REC-6 | The user decides which entry paid a recurring payment: pick it, or unlink a wrong match so it is never taken again; the due date follows the picked entry, and the entry takes the payment's category. Amount alone matches only autopay-notice payments or ones with no payee (decision 0057) | Must |

### Lending and borrowing

| ID | Requirement | Priority |
| --- | --- | --- |
| IOU-1 | Record money lent or borrowed: person, amount, reason, date and time (now by default), optional due date. A repayment recorded by hand also takes a time. From a bank entry, the payee is offered as the person but is only added as one if the user keeps them, since a loan is often paid to a shop on a friend's behalf. A person nothing refers to can be removed. A share the user paid or a loan from before the app can be recorded with no payment to link: only the person's balance moves, no account of the user's (decision 0032). "Link to a contact" on an entry, or "A person?" in Review, saves its payee on a person, so their payments are recognised and "Paid me back" knows who (decision 0063) | Must |
| IOU-2 | If the other person uses the app, they see the same item (one shared row, decision 0026): they accept or decline a share, and link their own bank entry for a loan or repayment. Only the creator changes it | Must |
| IOU-3 | Pay a person from their page: copy their UPI ID or mobile number and open a UPI app, show their UPI QR, or open a UPI pay link (UPI apps may block links for payments to people, decision 0029) | Must |
| IOU-4 | A repayment is its own item, linked to the bank entry it came in or went out by (decision 0026); it links itself when exactly one entry of the amount fits and its payee is the person. Before decision 0026: mark an IOU settled automatically when the matching payment SMS arrives; partial payments reduce the balance. A payment is matched by UPI ID, the exact name, or a bank name the user linked to the person before ("GOBAL NAIR" is Gobal). When it isn't matched, the user can say "Paid me back" (or "I paid back") on the entry: it settles their open IOUs with that bank entry, adds no new entry, and remembers the payee's name and UPI ID for next time. Review asks "Is this Gobal paying you back?" when exactly one person has an open IOU of exactly that amount | Must |
| IOU-5 | A shareable reminder message for people not on the app, with a UPI "pay me" link. Due-date reminders are not part of shared items (decision 0026) | Should |
| IOU-6 | Settle up with a person or from an open item: the amount (their whole balance by default) and how it was paid: a payment in the user's bank (linked), cash or another account (a typed entry), or settled another way, which moves no money in any account and writes the person's side against a hidden "Settled outside the app" account on each phone (decision 0027) | Must |

### Splits

Splits are personal in the MVP: they live in the payer's ledger, so friends don't need the app. A share with a linked friend (ACC-9) becomes a shared IOU they confirm. Shared groups between app users are a second wave of the friends release, built once two or three friends use the app (decision 0016).

| ID | Requirement | Priority |
| --- | --- | --- |
| SPL-1 | One "with someone" flow covers splits, loans, repayments and someone else paying (decision 0026; the screen is decision 0030). Any existing entry can be split or linked; it keeps its sources and its bank leg, and only its category part moves to the person | Must |
| SPL-2 | Record a split that someone else paid, as money the user owes. Reachable from the split screen (who paid), quick add (Someone else paid) and a Paid for me shortcut on People and a person's page (decision 0040) | Must |
| SPL-3 | Split one bill with several people on its own screen: equally, by amounts, by percent, by shares (units) or equally with adjustments (decision 0027). The user has a row too and keeps any odd paise; a bar says whether it adds up. One share per person, settled person by person through IOU-3, IOU-4 and IOU-6 (decision 0026, step 4). Named groups (a trip, flatmates) come later | Should |
| SPL-4 | Match payees to the phone's contacts by the phone number in a UPI ID or by payee name. Contacts are matched on the phone and never uploaded | Should |

### Scan and pay

The app never moves money. It hands the payment to the user's own UPI app and logs it.

| ID | Requirement | Priority |
| --- | --- | --- |
| PAY-1 | Pay first, details after: scan a UPI QR in a square viewfinder (with torch and scan from gallery) or type a UPI ID, enter the amount and an optional note on one screen, then open the UPI app through Android's own app chooser. After the payment, a sheet suggests the category and offers a split; skipping leaves the entry in Review | Should |
| PAY-2 | Log the hand-off as an entry with an app payment source. Confirm it from the UPI app's response, or ask the user when there is none. A later bank SMS merges into it. Until it is known to have gone through, it isn't counted in budgets or Activity's totals (decision 0063) | Should |

### Home, navigation and activity

| ID | Requirement | Priority |
| --- | --- | --- |
| HOME-1 | Home answers "is this month on track?": a greeting and profile avatar, the month's money in, money out and what's left against budget, shortcuts to scan and pay, review (with its count) and split (adding an entry is the floating + on every tab), the bills, EMIs and IOUs due in the next 7 days, the latest entries, and owed lines when not zero (decision 0015) | Must |
| HOME-2 | Activity shows a month at a time with In, Out and Net, each day's money in and out, transfers as "From → To", category icons and colours, one box that searches and asks (AI-2, decision 0060), and a filter sheet opened from that box (dates, accounts, categories, type, amount, source, needs review). An entry with a note shows the note as its title, with the payee on the second line. Every tab refreshes on pull (sync and SMS catch-up) | Must |
| HOME-3 | Settings → Health measures the success metrics on the phone over the last 30 days: share of entries captured automatically, share of automatic categories left unchanged, average time a day in Review, and the gap between each bank account's ledger balance and the balance in its latest SMS, each beside its target (decision 0014) | Must |
| HOME-4 | Android home screen widgets: This month (left to spend against budget, pace, money in, days left), Quick add (Spent, Got, Scan & pay, Review with its count) and Coming up (bills, EMIs and card bills due in 7 days). They read the phone's database, refresh after each change and every 30 minutes, open the app behind the app lock, and can hide amounts (Settings → App → Show amounts on widgets) (decision 0036) | Should |
| HOME-5 | Worth a look (leak finder): the phone checks for a recurring payment whose price went up, a double charge, bank charges in the quarter (from the SMS or the fees categories), a subscription's yearly cost, a first charge in a new currency and a big first payment to a new payee. At most three from the last 30 days on Home, all of the month's in the month review, every one on the Worth a look screen with its entries; "This is fine" hides it for good on every device. AI: "What is this?" (AI-3) names a cryptic payee on a note, and an accepted answer that files it as a subscription brings it into the yearly-cost check. Without AI: fixed sentences, the phone's numbers and the payee as the bank wrote it (decision 0059) | Should |
| HOME-6 | Safe to spend: Home shows what is safe to spend until the next income day, from money in the spending accounts the user picks, minus recurring payments and card dues before then, minus what is left in this month's budgets, as a line on the money card that opens a day-by-day line (decision 0060). The income day is detected from salary-like credits and confirmed, or set, or "irregular" (to month end). An income a few days late counts as still to come, and one paid a few days early as already in. Usual spending leaves out only recurring payments in spending categories, so a SIP is not taken off it (decision 0063). "Can I afford it?" takes an amount, a date and how it is paid (one go, card, N monthly parts) and says Comfortable, Tight or Short on a date by an amount. AI: Ask (AI-2) and Quick add's typing line (AI-1) open the what-if from "can I afford a 24k phone next week". Without AI: the phone's own line reader reads the amount and simple dates (decision 0059) | Should |
| HOME-7 | Fraud rescue: a debit the user didn't make stays in the ledger with a dispute, and a rescue screen shows the deadline for zero liability (from a dated rule table: 3 working days up to 31 December 2026, 5 calendar days from 1 January 2027) and steps to tick: block through the bank's helpline the user saved, call 1930, report on cybercrime.gov.in, and a complaint ready to copy. Reached from "I didn't make this" on an entry, Review's "Not mine", the notification after a one-tap remove, and "Was this you?" questions at capture (night debit, burst of debits, first charge in a new currency, big first payment; at most three a day). Disputes sync with their reference numbers and close when the refund links (LED-5). AI: "What is this?" (AI-3) names a cryptic payee. Without AI: the payee as the bank wrote it, with the entry's sources (decision 0064) | Should |
| NAV-1 | Five bottom tabs: Home, Activity, Budgets (with categories), Accounts (net worth, cash and cards, investments, recurring payments) and People (people, IOUs, groups). Settings sit behind the profile avatar | Must |
| NAV-2 | One searchable picker for categories, accounts and people everywhere, with recent choices first and "New" at the end to create one without leaving the screen. Every date and time uses the phone's date and time pickers | Must |

### AI assists (decision 0051)

| ID | Requirement | Priority |
| --- | --- | --- |
| AI-0 | AI is never required. Every feature works the same with AI off, out of its daily allowance or failing. Each AI feature has a manual way to do the same thing, never produces an amount or total the user sees (the phone works numbers out from the ledger), saves nothing without the user (except CAT-2 answers at 0.8 or more), falls back quietly to the manual way, and is turned off by the one AI switch in Settings. Where AI can easily make a feature better, it is built in from the start together with a complete path without AI, so a user without AI misses nothing that matters; each such row says what AI adds and what happens without it (decision 0059) | Must |
| AI-1 | Type it like a message: a line in Quick add ("450 lunch with Gobal, split half, HDFC card") fills in the add screen for the user to check and save. The phone reads what it can itself (amount, split, names of the user's people, accounts and categories) and asks AI only for the rest; people and account names go to the model as placeholders. With no answer in 10 seconds, the form opens with what the phone found and the typed line as the note | Should |
| AI-2 | Ask your money: a question in Activity ("What did I spend on Swiggy since Diwali?") becomes a query in a fixed shape (dates, categories, payee words, accounts, people, in or out, amount range; total, count, list or monthly average, grouped by nothing, category, payee, month or account). The phone runs it on the ledger and shows the answer, the filters it used, and the entries behind every figure. A question that names no dates covers the last 12 months. The phone reads simple questions itself and asks the model only about words it can't place (not payees it already knows). The model never sees entries or amounts. With no answer, the question opens Activity search | Should |
| AI-3 | What is this charge?: an entry or Review card with a cryptic payee can show a plain name, the kind of business, a suggested category and a one-line reason, marked "AI guess" ("Not sure" below 0.6 confidence). Accepting saves a rule for that payee (CAT-3); answers are never shared to the dictionary | Should |

## Key user flows

Six flows carry the MVP. Each should feel finished before anything else gets polished.

### First run (target: under 5 minutes)

1. Install the app (or open the web app on an iPhone) and sign in with an email and a code, after a quick captcha check (ACC-8). Someone a friend invited is linked with that friend on signing up (ACC-9).
2. Read the consent screen (SMS, sync, AI, what Deva can see) and accept, then add a name and UPI ID.
3. Android: grant SMS access and pick how far back to read (6 months by default). The app scans that range of bank SMS and lists the accounts and cards it found. iOS (later): follow the guided Shortcuts setup, then add accounts by hand.
4. Confirm or rename the detected accounts, and enter any opening balances the app couldn't find.
5. Optionally import a CAS PDF and add FDs.
6. Pick budgets: the app suggests one per category based on the past 3 months; accept or edit each.
7. Land on the home screen with real numbers and a "Finish setting up" card for the optional steps (ACC-10).

### Daily review (target: under 2 minutes)

1. A notification says "4 to review".
2. The review inbox shows each item with its suggested category and source.
3. Swipe to accept, or tap to change the category, split the entry among people, or mark it as an IOU. Each item says why it got its category.
4. After a change, the app offers "always do this for this merchant". After several similar changes, it proposes a pattern ("₹15 to ₹25 on weekday mornings is Transport > Bus").

### Splitting a restaurant bill

1. The bank SMS creates a ₹1,200 entry at the restaurant.
2. The user taps Split, ticks three friends in the people checklist, and splits equally.
3. The entry now counts ₹300 as Food > Eating out and ₹300 owed by each friend.
4. Each friend's share settles like an IOU, through a UPI link and the incoming SMS.

### Scan and pay

1. The user taps Scan, points the camera at a shop's UPI QR, and enters ₹80 with an optional note.
2. Android's chooser opens, and the user picks Google Pay (just once, or always).
3. Google Pay opens with the payee, amount and note filled in; the user enters their UPI PIN there.
4. Back in Money Plant, a "Paid ₹80" sheet suggests a category and offers a split. When the bank SMS arrives, it merges into the same entry.

### Lending to a friend and getting paid back

1. After the user pays a friend, the app asks what the payment was for. The user picks "lent" and adds a reason and due date.
2. If the friend uses the app, they get a request to confirm the IOU.
3. The friend taps Settle, which opens their UPI app with the amount filled in.
4. When the credit SMS reaches the lender's phone, the IOU is marked settled on both sides.

### Month review

1. On the 1st, a notification says the review is ready.
2. The review opens with the headline: total spent versus budget, and the main overspend.
3. It explains the causes with linked transactions ("4 weekend food orders added ₹3,200").
4. It proposes budget changes, and the user accepts, edits or ignores each one.

## Non-functional requirements

Accuracy and privacy rank above speed of delivery. A fast app with wrong totals fails as a product.

| Area | Requirement |
| --- | --- |
| Accuracy | No entry is created without a source. Amounts are stored as whole numbers in the smallest unit of their currency (paise for rupees), never floating point |
| Accuracy | The parser test suite of anonymised real SMS for each supported bank must pass before every release |
| Privacy | Raw SMS text never leaves the phone; only parsed fields sync. The one exception is CAP-9: an anonymised sample the user has seen and chooses to share |
| Security | Before each release and monthly after: tests prove one user can't read or change another's rows, Supabase's Security Advisor shows no warnings, every edge function checks the sign-in and its inputs and limits calls per user, dependencies and secrets are scanned, and Deva's admin accounts use two-factor sign-in (decisions 0016 and 0045). Admin work happens in Supabase only, never in the app |
| Fair use | AI jobs are capped at 300 a day per user; more wait for the next day (decision 0016). Typed adds (AI-1), questions (AI-2) and explains (AI-3) have their own caps of 30, 30 and 50 a day; past a cap the feature falls back to its manual way (decision 0051) |
| Privacy | AI calls send only what the task needs. No account numbers, phone numbers or other people's names beyond the payee label. In what the user types (AI-1, AI-2), the names of their people and accounts are replaced by placeholders on the phone, and the job's text is cleared once answered, within 1 hour (decision 0051) |
| Privacy | Contacts are read and matched only on the phone; the contact list is never uploaded |
| Security | Row-level security, so each user reads only their own rows and the IOUs they are part of. Encryption at rest, and an encrypted local database |
| Security | Secrets (AI keys, SMS provider keys) live only on the backend, never in the app |
| Offline | Capture, review and all screens work offline; sync catches up when the phone is back online, retrying with back-off while the app is open, and tabs show how many changes are waiting (decision 0035). Friend invites and links, the profile and statement imports need the internet and say so |
| UX | Home answers "is this month on track?" within 3 seconds of opening (HOME-1) |
| UX | A daily review takes under 2 minutes, with one tap or swipe per entry. Quick add takes 3 taps (CAP-7) |
| UX | Every automatic entry shows its source and why it got its category. Rupees use Indian grouping (₹1,25,000) and other currencies their own symbol, decimals and groups of three ($1,250.00), with one consistent colour for money in and one for money out |
| UX | One design system across all screens, in light and dark mode. Text scales with the phone's font size up to 1.15 times, so a large system font doesn't crowd screens (decision 0060), and tap targets are at least 48dp |
| Performance | The home screen opens in under 1 second with 2 years of data. An SMS becomes an entry within 5 seconds |
| Battery | No constant background service. Work is triggered by incoming SMS and notifications |
| Platforms | Android 10 and later. iPhone: the web app added to the home screen from Safari, iOS 16.4 and later (decision 0039). Native iOS 17 and later (needed for the Shortcuts message trigger) |
| Data residency | No promise of a country. The privacy policy states the region of the Supabase project in use (decision 0046) |
| Compliance | Consent, data export and account deletion in line with India's DPDP Act. No investment advice. The app never moves money |

## Out of scope and future phases

These items are deliberately left out of the MVP.

| Item | Why not now | Earliest |
| --- | --- | --- |
| Account Aggregator | Needs a regulated partner | Future |
| End-to-end encryption | Deferred by decision 0045: 4 to 6 weeks of work, and it breaks the shared merchant dictionary, server-side AI, shared items and server-side imports. Notes and account numbers may get per-user encryption | Later |
| Gmail and email parsing | Restricted Gmail access requires a yearly security assessment | Phase 2 (a forwarding inbox instead) |
| Splitwise import | Personal splits and shared groups cover the need | If friends ask for it |
| Finding friends on the app by phone number | Sign-in is email only, and hashed phone numbers are easy to reverse; friends are invited by email | With phone sign-in |
| Free-form AI chat, receipt photos, AI-learned SMS formats | AI-2 answers questions with numbers from the ledger, which a free-form chat can't promise. Photos are a large build, and SMS formats would break the raw SMS rule (decision 0051). The "can I afford it?" planner became HOME-6 (decision 0059) | Later |
| Live prices for foreign shares, UPI in other currencies | A foreign broker is a manual account in its currency; UPI is rupee-only (decision 0017) | When a tester needs it |
| Crypto, digital gold in apps, P2P lending, foreign shares, property, loan amortisation | These can be added as custom account types (ACC-6) in the meantime (decision 0014) | When a tester needs it |
| Broker APIs, live prices | Daily prices are enough for net worth | Phase 3 |
| Web app, family accounts | Phones come first | Phase 3 |
| Paying a typed phone number (was PAY-3) | Guessing a UPI handle from a number can reach the wrong person; UPI apps already pay numbers themselves (decision 0013) | Dropped |
| Per-account auto-confirm (was LED-10) | Rules and patterns already choose "confirms directly" per payee (decision 0013) | If friends ask for it |
| Play Store and App Store | No paid developer account for now; v2 stays Play-ready: privacy policy, account deletion page, current target SDK, SMS permission declaration notes (decision 0045) | When Deva decides |

## Build milestones

There are seven milestones, in order. Each one ends with something Deva can use on a real phone before friends see it.

1. **Foundation.** Repo, Expo app shell, Supabase project, sign-in, encrypted local database, and sync of a simple accounts table. *Exit:* sign in on two phones and see the same accounts.
2. **Ledger and capture on Android.** SMS reader, parser for Deva's own banks, double-entry ledger, dedupe, transfers, review inbox. *Exit:* one month of Deva's real SMS produces balances that match the bank.
3. **Categories and budgets.** Two-level default categories, custom account types, rules, learned patterns, merchant dictionary, "why" labels and a rules screen, fields the user set that never get overwritten, budgets, pace alerts, overspend breakdown. *Exit:* after a month of corrections, rules, patterns and the dictionary categorise most new entries.
4. **Recurring payments, IOUs, splits and scan to pay.** Recurring detection, reminders, IOU book, shared IOUs, UPI pay links, auto-settle, personal splits and groups, contact matching, QR scan and pay. *Exit:* a real loan between two testers settles end to end, and a real restaurant bill is split and settled.

Before milestone 3, a one-day test build checks how Google Pay, PhonePe, a bank app and slice handle a payment handed off from another app, for a shop QR and a friend's QR. It decides whether PAY-1 and IOU-3 open the UPI app directly or fall back to its own scanner.
Between milestones 3 and 4, a short design step (about a week) sets the look and navigation before the screen count grows. It adds a design system (colours, type, spacing and core components, light and dark), bottom tabs (Home, Activity, Budgets, Money, with a badge for items to review) and a redesign of the four daily screens: home, review inbox, transaction list and detail, and quick add. Clickable mockups come first, and Deva signs them off before any code. Later milestones build on the design system, and milestone 7, the friends release, adds a polish pass (onboarding, empty states, app icon, accessibility). *Exit:* the UX goals below hold on Deva's phone for the four daily screens.
After milestone 4, a second design step (decision 0008) follows Deva's end-to-end review: five tabs, settings behind a profile avatar, livelier Home and Activity, Budgets that hold categories, a grouped Accounts tab, one expense flow for people and groups, pay first in scan and pay, and shared pickers. Mockups were signed off on 24 Oct 2026, and the build ships in small PRs before milestone 5.
5. **Net worth, imports and month review.** Four builds in order (decision 0010): month review with numbers (no AI yet), FDs and RDs, mutual funds from a CAS import with daily NAV, then statement import. *Exit:* net worth matches the user's own sum within 1%.
After milestone 5, an investments step (decision 0014) adds Settings → Health (HOME-3), the demat statement import (NW-5) and long-term savings (NW-6), in that order, while milestone 6 waits on its open choices. Collecting friends' HDFC, HSBC and SBI samples for milestone 7 starts at the same time.
6. **AI.** A self-hosted open model on Deva's PC (decisions 0006 and 0012), in four builds: the AI job queue and PC worker, a model chosen by testing candidates on Deva's tagged merchants, AI categorisation as the last CAT-2 layer (with a per-user AI switch and icon suggestions for new categories), and the AI-written month review. *Exit:* 90% of a month's entries are categorised without edits, and the month review's figures all trace to real transactions.
After milestone 6's code, a UI revamp (decision 0015) gives the app a charcoal and sage look and reworks Home, Activity, Budgets, Accounts and entry detail, from mockups Deva signed off on 5 Nov 2026. It ships in three PRs.
7. **Android friends release** (decision 0016). In order: a security pass, invites and friend links, first run and empty states (the speed pass was measured on Deva's phone on 6 Nov 2026: Home opens in 176 ms and every screen loads in under 200 ms, so no changes were needed), bank sample sharing and the AI cap, then a release kit (APK on Drive with install steps, encrypted cloud backup, a friend install guide). Invites wait for multiple currencies and capture from any bank (decision 0017), so friends abroad and friends with other banks can join; the release APK becomes 0.11.0. A second wave adds shared groups between app users. Parser coverage for HDFC, HSBC and SBI grows from friends' shared samples. *Exit:* 10 friends use it daily for 2 weeks. iOS (Shortcuts capture, TestFlight) follows as its own milestone.

## Free-tier plan

Every MVP service fits in a free tier except phone OTP, so phone sign-in moves to after the MVP. AI uses hosted free tiers (decision 0045); when their daily limits are used up, AI jobs wait and the app keeps working without them.

| Service | Free option | Limit to watch |
| --- | --- | --- |
| Backend | Supabase Free, in the region chosen for the project | 500 MB database; the project pauses after a week with no activity |
| Email OTP | Supabase Auth with a free SMTP sender (for example Resend or Brevo) | A few hundred emails a day |
| Phone OTP | None: every Indian OTP SMS costs money and needs DLT registration | Moved out of the MVP |
| CAS and statement PDFs | Python service on Render's free tier, Singapore region (decision 0010) | Sleeps after 15 minutes idle, so the first import after a break waits about a minute; 750 free hours a month |
| Prices | AMFI NAV file, NSE and BSE closing-price files, NPS Trust NAV file | Free public files |
| Push | Expo push service | Free |
| Builds | EAS Build free tier, started by Deva by hand | Limited builds a month |
| Monitoring | Sentry free developer plan | Event quota |
| Android distribution | The APK from a shared Google Drive folder; the friend turns Play Protect scanning off while installing, then back on (decision 0016) | Play Protect in India blocks sideloaded apps that read SMS; Play internal testing would avoid this for a one-time $25 |
| Backup | To be set up for v2 with a tested restore (decision 0045); v1's weekly encrypted backup job runs from the v1 repo until everyone moves to v2's own project (decision 0046) | Nothing in v2 is automated until Deva asks |
| iOS distribution | Deferred along with iOS | The Apple Developer Program costs about $99 a year when needed |
| Exchange rates | Frankfurter (European Central Bank reference rates), with the fawazahmed0 currency API on jsDelivr for currencies the ECB doesn't publish (decision 0017) | Free, no key; rates are daily, not live |
| AI | Groq free tier first, Cloudflare Workers AI free tier when Groq's daily limit is used up (decision 0045). Gemini's free tier is ruled out because it may use the data | Groq: about 1,000 requests and 200,000 tokens a day; Cloudflare: 10,000 neurons a day |

## Resolved questions

- Banks to support first: ICICI Bank, HDFC Bank, HSBC and SBI (savings accounts and their credit cards).
- Running costs: none in the MVP. Use free tiers only; Deva pays only where a feature can't work without it.
- iOS ships after the Android MVP.
- Order in the "settle with" picker: Google Pay, PhonePe, the user's bank apps (iMobile, HDFC Bank, YONO SBI, HSBC India), then slice, then any other UPI app.
- Tabs and app review (24 Oct 2026, decision 0008): Home, Activity, Budgets, Accounts and People, with settings behind the profile avatar. Recurring payments live in Accounts and on Home's 7-day strip rather than in a tab of their own.
- AI provider: a self-hosted open model on Deva's PC, built in milestone 6 (decided 23 Oct 2026, decision 0006). This replaced the Anthropic API decision of 21 Oct 2026. For v2, hosted free tiers replace the PC (decision 0045).

## Open for v2

Decisions 0045, 0046 and 0048 settle sign-up, AI, the database, app identity and encryption. These still need Deva's call before their rows change:

- Who the users are and the success targets, now that anyone can sign up
- Android distribution while there is no Play Store listing
- The milestones for v2
