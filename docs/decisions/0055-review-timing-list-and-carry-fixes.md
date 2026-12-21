# 0055: Review timing as a list, budget-by-budget review, and carry-over fixes

Decided by Deva on 2026-12-21, in the thread "Redesign the month review and fix overspend carry-over" (BUD-1, BUD-4, BUD-5). Builds on decisions 0034, 0041, 0043 and 0044.

## The problem

Deva didn't like the four chips in Settings that set when the month review opens ("On the 1st" wrapped onto two lines), and asked for an in-depth look at how overspends carry over several months.

Mockups: https://claude.ai/artifact/Dgh8ttLMFyenGLv1j7hdgs (timing A to D, review screen R1 to R3).

## How carries chain (unchanged)

Food has ₹10,000 a month. November spends ₹19,000 and the ₹9,000 overspend is spread over 3 months. December's budget is ₹7,000, and it spends ₹8,500. The December review asks only about the new ₹1,500, because November's remaining ₹6,000 keeps coming off by itself, oldest overspend first. Taking the ₹1,500 off too leaves January ₹10,000 − ₹3,000 − ₹1,500 = ₹5,500. What is still owed always equals how far the category has gone over its budgets in total, so nothing is counted twice.

## What was wrong, and the fix

| Problem | Fix |
| --- | --- |
| Review suggestions compared spending with the budget after carries. In the example December looks like a ₹7,000 budget, so "raise to ₹8,500" would lower the ₹10,000 every-month budget | Suggestions compare with the budget set for every month (`ReviewLine.everyMonth`); "What went over" still uses the budget after carries |
| The carry choices' previews ("Leave it: January keeps ₹10,000", as it fits, spread) ignored older overspends still coming off | Each choice is previewed against the months ahead after older overspends (`budgetsAhead`, `carryPreview`), and says what already comes off |
| The review showed "₹8,500 of ₹7,000" without saying why the budget was ₹7,000 | Each budget's card shows how its limit came about: set, carried in, taken off for which month's overspend (`MonthReview.limits`) |
| Changing the every-month budget worked out every past month again with the new amount, so an old overspend could vanish or grow, and what carries took off could change after the fact | Deva chose "Keep past months fixed": before the every-month budget changes or is removed, each past month without its own budget gets the old amount as its own (`keepPastMonths`, `monthsToKeep`), from the month the old budget was set (or the month before the category's first carry) up to last month, at most 24 months |
| An overspend on a category that later had no budget at that level waited forever and was shown nowhere | The review lists "Still coming off", including overspends waiting for a budget |

## Screens

- Settings: the month review is one row ("Opens at 9 pm on the last day") that opens a sheet with four choices: At midnight, 11 pm, 10 pm, 9 pm (mockup A). The review's "Open early" note has a Timing link to the same sheet.
- Month review (R1): the money card first, then "Decide for <next month>" with one card per budget holding its numbers, how its limit came about, the top payees and the AI's cause for an overspend, and the choices; then other overspends, "Still coming off", habits and the AI write-up, then uncategorised entries and suggestions.

JS only. No migration, no new build.
