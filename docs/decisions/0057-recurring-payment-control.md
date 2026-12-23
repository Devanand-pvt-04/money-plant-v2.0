# 0057: The user decides which entry paid a recurring payment

Asked by Deva on 2026-12-23, in the thread "Improve recurring payment matching and control" (REC-4, REC-6). Builds on decision 0042.

## The problem

Deva's YT Premium payment (₹149 a month to Google Play, from ICICI) was counted as paid by an earlier, unrelated debit. That moved its due date a month on, so the real debit that night fell outside the 3-day window and wasn't recognised. There was no way to say "that wasn't it" or "this is it": Deva pressed "I paid this one", which moved the date on a second time (next due 23 Feb instead of 23 Jan), and set the entry's category by hand.

## Gaps found

1. A debit of the same amount from the same account counted as the payment even when the payment had its own payee and the debit's was different (the decision 0042 fallback applied to every payment).
2. A wrong match couldn't be undone, and the right entry couldn't be picked.
3. "I paid this one" always moved the due date on, even when the occurrence was already counted.
4. An entry that paid a recurring payment didn't take its "Goes into" category.
5. An entry didn't show which recurring payment it paid; "Recurring" only started a new one.

## Choice

| Part | Choice | Why |
| --- | --- | --- |
| Amount-only matching | Only for payments from a bank's autopay notice (where the notice and the debit name the payee differently) or with no payee set. Otherwise the payee must match | Stops unrelated debits of the same amount being taken |
| Tie-break | Debits from the payment's own account first, then nearest the due date | |
| Pick the entry | "I paid this one" and a new "Wrong payment?" row open "Which entry paid it?": recent money-out entries whose payee or amount fits, best first, with "Paid outside the app" (the old behaviour) | The user, not the matcher, has the last word |
| Due date after a pick | The occurrence nearest the entry's date counts as paid and the next due date is the one after it (`occurrenceNear`, `linkPayment`), so it never moves on twice | |
| Unlink | "Not paid by the counted entry" reopens the due date it was counted for, and the entry goes on `recurring.not_paid_by`, never matched again (`unlinkPayment`). Picking another entry does the same for the old one | Survives sync to other phones |
| From the entry | An entry shows "Recurring: <name>" when it paid one. "Recurring" offers the existing payments first, then "A new recurring payment" | |
| Category | A debit that pays a recurring payment with a spending category takes it (`category_reason = 'recurring'`, the payment's id in `category_rule_id`), unless the user picked one or it is a refund; it settles a category question in Review. Rules and AI leave it alone. Unlinking hands it back to the usual categorising | "Goes into" now means it |

Migration `20261223000000_recurring_control.sql` adds `recurring.not_paid_by` and allows the new category reason. JS only, no new build.
