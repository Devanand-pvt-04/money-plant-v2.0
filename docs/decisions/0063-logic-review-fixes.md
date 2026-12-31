# 0063: Fixes from the December logic review

Asked by Deva on 2026-12-28, in the thread "Audit every app flow for discrepancies". After the IRCTC catch (a payee rule that missed "IRCTC Ticketing", fixed in PR 78), Deva asked for a deep pass over every flow. The review found 14 discrepancies and 6 enhancements; Deva added one more (link a payee to a contact) and said to fix them all. They ship in several pull requests, all JavaScript only (over-the-air, no new build).

## What changes

| # | Area | Problem | Choice |
| --- | --- | --- | --- |
| 1 | Recurring (REC-4) | A payment more than 3 days late, or one month missed, left the payment stuck on an old due date for good: later debits were a month away from it and never matched | A payee match counts up to 10 days late (monthly and longer; weekly keeps 3 days). When an occurrence was missed, a payee match near a later occurrence pays that one and the due date moves past it. Overdue payments no longer add to "may be short" (REC-3) |
| 2 | Recurring (REC-4) | A price rise over 10% (₹499 to ₹649) never matched | A payee match between half and twice the amount pays it at the new price, when it is the only payee match in the window; the payment takes the new amount. A close amount still wins. The leak finder's price-rise note then shows the change |
| 3 | Spending totals (HOME-1, BUD-1, AI-2) | Activity counted what left the user's account, so a split dinner counted in full, a share someone else paid counted nothing, and a refund counted as money in. Budgets and Home count spending categories | Activity's "Spent" and "In" and Ask's answers use the category postings, the same as Budgets and Home: the user's share, refunds netted against spending |
| 4 | Transfers (LED-4) | A wrong "possible transfer" pairing could only be deleted; its payee was wiped. Entries a rule or the dictionary had named could be paired too | "Not a transfer" in Review and on the entry page splits it back into its two entries with their payees, and the pair is never matched again. Pairing skips entries a rule, pattern or the dictionary categorised |
| 5 | Capture (CAT-2) | A payee name learned from a second SMS or a statement row never ran the rules | Any source that adds a payee to an uncategorised entry categorises it again, as notifications already did |
| 6 | People (CAT-4) | Two-word shop names counted as people, so the dictionary and prefix rules were skipped for them | Rules remember whether the user filed a business or a person. Shop UPI IDs (QR and merchant handles) and merchant codes count as businesses before the name check |
| 6a | People (IOU-1) | A payee could be tied to a person only as a side effect of a loan or repayment | "Link to a contact" on the entry page and Review rows saves the payee's UPI ID, name and number on a person; their payments are then recognised and "Paid me back" knows who |
| 7 | Capture | Entries from statements lost their UPI ID and channel when categorised again, matched to recurring payments or checked for a person | These read the UPI ID and channel from any source, not only an SMS |
| 8 | Refunds (LED-5) | A refund from a statement didn't take the refunded payment's category | Statement rows go through the same refund step as SMS |
| 9 | Refunds (LED-5) | A refund could match any same-amount payment, and one payment could be refunded twice | A same-amount payment to a different named payee no longer counts, only one with the same payee or no payee name; a payment is never refunded for more than it cost |
| 10 | Safe to spend (HOME-6) | SIPs and other payments into investments were taken off usual spending, though they were never in it | Only recurring payments on spending categories come off |
| 11 | Safe to spend (HOME-6) | On payday, or when salary came a day or two late, the page assumed it had arrived and spread today's balance over a month | Income counts as still to come until a credit like the usual one arrives, for up to 5 days after the usual day |
| 12 | Rules and transfers | Amount ranges and transfer pairing ignored currency | Rules and patterns with amounts match only entries in the home currency; transfers pair only same-currency legs |
| 13 | Dictionary (CAT-2) | Too-broad words ("vi", "idea", "rent", "shell", "district", "apollo"), Jio Cinema under Recharge, Amazon Prime under Shopping | Tighter patterns; streaming before telecom, Prime before Amazon |
| 14 | UPI payments (PAY-2) | A payment started from the app counted as spent before anyone knew it went through | Budgets and totals leave out entries still waiting on "Did it go through?" |

## Not changed

Balance anchors keep using the earliest bank-reported balance (decision 0002). Payments to people still match rules by the whole name.

## Update 2026-12-31: names the SMS cut short

Asked by Deva on 2026-12-31: a rule for "Abhinandan Kadak" missed an ICICI SMS that cut the name to "ABHINANDAN KADA", so the entry waited as a payment to a person. Banks cut long payee names in SMS, and that cut is no sign of a different person. A rule now also matches when one name is a cut-off start of the other and the shorter one keeps at least 12 letters (spaces ignored), for people and businesses alike. "Ravi Kumar" still never stands for "Ravi Kumarasamy", and spelling is still never guessed. A rule that matches the name whole wins; when two rules match only this way and file to different categories, the entry is left to the user. No AI is involved.
