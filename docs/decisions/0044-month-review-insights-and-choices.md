# 0044: A fuller month review: habits, clearer carry-over and suggestions, and an Ignored section

Asked for by Deva on 2026-12-01, in the thread "Improve the month review" (BUD-4, BUD-5).

## The problem

After decision 0043, Deva had four complaints about the month review:

1. The AI write-up was two or three sentences. It said little about how the money was spent.
2. Carrying over looked unfinished. The ways to take an overspend off (as it fits, or spread over months) were behind a "How?" link, and no choice said what it would do to next month's budget.
3. Suggested budgets were the average of 3 months rounded up to ₹500, so ₹9,117 became ₹9,500. One unusual month or purchase pulled the amount, and the card only showed "₹8,000 → ₹9,500".
4. An ignored suggestion vanished, so there was no way to see it again or change your mind.

Deva also asked for the review to open up to 3 hours early. That went in as a fourth choice in the setting from decision 0043.

## Choices

Deva saw three mockups each for the write-up, carry-over and suggestions, and two for ignored suggestions (https://claude.ai/artifact/FBGmdhZTXzy1wLchoDzjf8). Deva took the recommended picks: write-up A (a full report) with B's tiles above it, carry-over B (an option list), suggestions A (Lean, Typical, Roomy) and ignored A (a folded section).

| Part | Choice | Why |
| --- | --- | --- |
| Habit numbers | The phone works out the month's habits from its entries: average spent per weekday and per weekend day, payments under ₹300 (count, total, share), payments from 10 pm to 5 am, the share spent in days 1 to 15, no-spend days, the busiest day and weekday, the top 5 places, the share of income kept, and the top-level categories that moved most against their usual. For a month that is still open, the days count up to today | A 7B model is poor at arithmetic. The phone gives exact numbers, and the model only puts them into words |
| Habit tiles | Up to 6 tiles above the write-up: weekend day (with "2.1× a weekday"), under ₹300, after 10 pm, no-spend days, top place and busiest day. They come from the phone, so they show with AI off and while the PC is still writing | Deva's pick: B's tiles on top of A |
| The write-up | The model writes a 3 to 4 sentence summary, 3 to 6 habits (a short title and a sentence or two each), what went well, up to 3 ideas for next month ("Try in December"), and a cause for each overspend. It gives no investment, loan or tax advice | Write-up A: a report with sections |
| Checks | As in decision 0012, every ₹ figure must be in the facts (2% rounding). Every percent must be one of the facts' percents, give or take a point. A summary with an unknown figure fails the job, which is retried once. A habit, went-well or next-month item with one is dropped, and the rest stays | More text means more chances to make up a number, so each item is checked on its own |
| Privacy | Only totals, counts and place names leave the phone, with long digit runs removed as before. Times are read on the phone, and no raw SMS text or account numbers are sent | Same rule as every AI job |
| Older phones and write-ups | The facts' `habits` and the write-up's sections are optional. An old phone's job gets a write-up without habit numbers. An old write-up shows only its summary and causes. Because the facts change, last month's write-up is written again once | Nothing breaks during the change |
| Carry-over | Each open question is a list of choices, and each one says what it does: "Carry into December: December's Travel becomes ₹5,900"; "Take it off as it fits: December ₹0, January ₹1,500, then back to ₹4,000"; "Spread over 2, 3 or 6 months: about ₹2,167 off December to February, about ₹1,833 left in each"; "Leave it: December keeps ₹4,000". Covering from sibling sub-categories (decision 0041) is the first choice when it's possible. A tap saves. An answered card folds to one line with Change. A spread of 4 or 5 months chosen before stays listed. The budget page still offers every spread from 2 to 6 | Carry-over B: nothing hidden, and every choice shows what it does |
| Suggested amount | Typical is the middle of the 3 months (the median), with one-offs left out, rounded to the nearest ₹100 (in another home currency, a fifth of the first-run step). Lean is the lowest month and Roomy the highest, both rounded the same way. "Set ₹9,200" (or "Start at") saves the picked amount, and "Other amount" opens the budget sheet with it | Closer to what is really spent, and the user picks how tight |
| One-offs | An entry is left out when it is at least 3 times the category's usual entry (the median), at least ₹1,500, and its place has no other entry of even half its size in the 3 months. It takes 5 entries to know what's usual, and at most 2 are left out per category. The card names them: "Left out a one-off: Croma ₹4,999 on 12 Oct" | A one-time purchase shouldn't set a budget for every month |
| When to suggest | Unchanged: raise when over in at least 2 of 3 months, lower when under 3/4 of the budget in all 3, start when a top-level category's typical month is ₹2,000 or more (the largest 3). The card shows the 3 months as bars against today's budget | The rules worked. Only the amount was wrong |
| Ignored | Ignore moves the suggestion to a folded "Ignored (n)" section at the end of the suggestions, with Bring back. It stays there for that month's review. A later month's review offers it again only when the amount moved by more than 10%, so the finer rounding doesn't ask every month. What was ignored is kept on the phone, as before. An ignore saved before this change is treated as from an unknown month | Ignored A: nothing vanishes |
| Early start | Settings › Month review now offers On the 1st, 1 hr early, 2 hrs or 3 hrs. With 3 hours the review opens at 9 pm on the last day | Deva's first ask, an extension of decision 0043 |

## Code

- `packages/core/src/review.ts`: `reviewSuggestions` (median, Lean and Roomy, one-offs), `findOneOffs`, `roundToStep`, `median`, `stillIgnored`, `spendingHabits` and the facts' `habits`, with tests in `review.test.ts`. `REVIEW_EARLY_CHOICES` gains 3.
- `apps/mobile/src/lib/budgets.ts`: `reviewItems` (the month's spending entries with places), and `nextBudget` and `everyMonth` on carry choices.
- `apps/mobile/src/lib/review.ts`: suggestions with one-offs, the Ignored list, habits, `ignoreSuggestion` with the month, and `unignoreSuggestion`.
- `apps/mobile/src/lib/ai-review.ts`: the habit facts, and the write-up's sections.
- `services/ai-worker/src/jobs/month-review.ts`: the prompt, the schema and the checks for the sections and percents (tests in `month-review.test.ts`).
- `apps/mobile/src/app/month-review.tsx`: the habit tiles, the write-up sections, the suggestion card, the Ignored section and the carry-over option list.

The change is JavaScript only, so it ships over the air. The worker on Deva's PC needs `git pull` before it writes the longer write-ups. Until then, it keeps writing the short ones from the new facts.
