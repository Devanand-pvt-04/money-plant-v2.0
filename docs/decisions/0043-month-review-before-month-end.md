# 0043: The month review opens before the month ends

Asked for by Deva on 2026-11-30, in the thread "Start the month review before month end" (BUD-4, BUD-5, BUD-6).

## The problem

The month review only opens once the month is over: a notification at 9 am on the 1st, or the review row on the Budgets tab, which shows last month's review. Deva often knows on the last evening that the month's entries are all in. Deva wants to start the review an hour or two before midnight and, when sure nothing else is coming, to run all of it there and then: the AI write-up, carrying over and covering overspends.

Opening it early is easy, because the review is worked out on the phone from the ledger. The hard part is the choices. Until now a carry was fixed when answered (decision 0034): "carry ₹850" stays ₹850 even if an entry lands later. Covering an overspend (decision 0041) moves a fixed amount between budgets. An 11:55 pm autopay, an SMS that arrives late, or a refund dated in the month would leave both wrong, and nothing fixed them.

## Choices

Deva looked at three options: an early look with choices only from the 1st (A), choices made early as rules that settle from the final numbers (B), and choices made early with fixed amounts (C). Deva picked B, and asked to be able to close the month early and get the whole review straight away. Deva saw mockups (https://claude.ai/artifact/YHwmLjKrg6Ty36qNoVbhAg) and kept two additions: Reopen after closing, and naming the overspend option "Take off December".

| Part | Choice | Why |
| --- | --- | --- |
| When the review opens | A setting in Settings › App, "Month review": On the 1st (as before, the default), 1, 2 or 3 hours early (3 hours added on 2026-12-01 at Deva's request). It is kept on this phone | Nothing changes for anyone who doesn't choose it |
| The notification | With an early setting it comes at 9, 10 or 11 pm on the last day ("Your November review is open"). With "On the 1st" it stays at 9 am on the 1st | The notification says when to start |
| Before midnight | From that time, the Budgets tab shows a "November review is open" card, and the review of the current month can be opened. It says the month is still open and that entries can still come in. Its carry and cover questions are asked into next month, the same as on the 1st | The same screen, a day early |
| Choices are rules | Answering a carry question means "carry what's left" or "take off what went over", not a fixed amount. While the questions are open (the early window, then the whole of the next month), each answered carry follows the month's numbers: the amount is worked out again whenever the month changes. If a leftover becomes an overspend (or the reverse), or the category lands exactly on its budget, the answer is cleared and the question is asked again. "Leave it" stays as it is. Once the next month ends, the amounts stay as they are, as before | A late entry can't leave the budgets wrong |
| Covers are rules | A cover made from the month review remembers which siblings gave and their budgets before. When the month changes, the cover is worked out again from the same siblings: it grows if the sub-category went further over (as far as they have left), shrinks if a refund brought it back, and is undone if it is no longer over. Covers made during the month from the Budgets tab stay fixed | The review's cover is an end-of-month choice; a mid-month cover is the user's own budget change |
| "I'm done with November" | In the early window the review has a button that closes the month on this phone. Closing asks the PC for the AI write-up straight away (it used to wait for the month to end). Carries and covers already work early, so closing doesn't change them. Without the button, the month closes by itself at midnight | Everything in the review, tonight |
| Reopen | A closed month shows "You closed November at 10:12 pm" with Reopen, which takes back the close: the write-up is hidden again until the next close or midnight | The user can change their mind |
| Late entries | When a re-settle changes an answered carry or a cover, the phone notes it. The Budgets tab then shows "November changed after you closed it" (or "after you chose") with what moved, for example "Food cover from Shopping ₹1,200 → ₹1,549", until the user taps OK. The AI write-up is rewritten as before, because its facts changed | The user sees why December's budget moved |
| Where it runs | Re-settling runs after each sync that succeeds (on opening the app and on pull to refresh), never before one, so a phone that hasn't caught up can't move amounts. Every phone works out the same amounts from the same synced entries, so the rows agree. Remembered covers and the closed mark are kept on the phone that made them | No server job, no new table |

## Code

- `packages/core/src/review.ts`: `reviewOpensAt`, `reviewWindowOpen` and `REVIEW_EARLY_CHOICES` (tests in `review.test.ts`).
- `packages/core/src/budget.ts`: `resettleCarry` and `resettleCover` (tests in `budget.test.ts`).
- `apps/mobile/src/lib/review-window.ts`: the setting, the closed mark, `settleReviewChoices` and the late-entry notes.
- `apps/mobile/src/lib/budgets.ts`: `carryChoices` also asks for the current month in the early window. `coverFromReview` covers and remembers the cover.
- `apps/mobile/src/lib/review.ts`: the notification time.
- `apps/mobile/src/lib/ai-review.ts`: the write-up for a closed month, and the catch-up for it.
- `apps/mobile/src/app/month-review.tsx`: the open and closed notes, "I'm done", Reopen, and the next month on the arrows while the review is open early.
- `apps/mobile/src/app/(tabs)/budgets.tsx`: the "review is open" card and the late-entry note.
- `apps/mobile/src/app/settings.tsx`: the Month review setting.

This changes BUD-5's "the amount is fixed when answered" (decision 0034) for answers made from now on and those still open. The change is JavaScript only, so it ships over the air.
