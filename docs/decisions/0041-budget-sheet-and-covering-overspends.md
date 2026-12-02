# 0041: The budget in one sheet, and covering a sub-category's overspend

Asked for by Deva on 2026-11-29, in the thread "Tidy the budgets page" (BUD-3, BUD-6).

## The problem

After decision 0038 the budget page felt messy. The budget itself was the last thing on the Insights tab, under five other sections. The chips under the money card repeated the Insights tiles, and the "Edit" button opened the category, not the budget.

Deva also asked what happens when a sub-category goes over its whole category. Say Food is budgeted through Groceries (₹5,000) and Eating out (₹3,000), and Eating out spends ₹9,000. Each sub-category is its own budget (decision 0009), so Eating out is ₹6,000 over and Groceries' ₹3,000 left can't help it. The carry questions next month are also asked one sub-category at a time. Deva wants the user to be able to cover the overspend from the other sub-categories, as a choice.

One more problem turned up. The Food card on the Budgets tab counted spending in sub-categories without a budget, while the month's total counts that spending as outside budgets, so the two numbers disagreed.

## Choices

Deva looked at three layouts (the budget on the money card, a third Budget tab, a budget strip under the card) and three ways to handle the overspend (keep separate and explain it, cover from siblings at month end, one shared pool). Deva picked the first layout and asked for covering, as an option.

| Part | Choice | Why |
| --- | --- | --- |
| Where the budget lives | The "of ₹8,000" on the money card is a button. It opens one sheet with every month, this month only, carry-over, overspends coming off (Change and Stop) and, for a category budgeted through its sub-categories, the list of those budgets. A category with no budget shows "Set a budget" there. A sub-category counted in its parent's budget shows "In Food's budget" | The amount you want to change is where you look first |
| Insights | Keeps the tiles, 6 months, where it went and payments still due. It no longer holds the budget or the overspends | Insights only has insights |
| Chips | Removed | They repeated the tiles |
| Header | "Edit category" | Says what it opens |
| A category's number on the Budgets tab | When it is budgeted through its sub-categories, it counts what those sub-categories spent against their budgets added up. Anything else in the category is named under it as counted outside budgets | Matches the month's total |
| Saying it plainly | When a sub-category is over, its category's card says so in words: "Eating out is ₹6,000 over. Groceries has ₹3,000 left, so Food is ₹3,000 over." | Answers "what does this mean for Food" without sums |
| Covering (BUD-6) | An over sub-category can take money left in its siblings' budgets for that month. The over budget goes up by what they give and theirs go down by the same amount, as one-month overrides (BUD-1), so the category's total stays the same | Uses the existing month override, so there is no new table and no new build |
| Which siblings | Sub-categories of the same parent that have a budget and money left. The one with the most left gives first. None gives more than it has left or more than its own budget, and each keeps at least one unit of the currency, because a stored budget is above zero | Never takes a budget negative |
| Where it is offered | This month: under the over sub-category on the Budgets tab, and in its budget sheet, each after a confirmation. Last month: in the month review's carry questions, before "Take off", while the siblings' own carry questions are still open. Covering there updates the questions, so only what is still over is asked about | At month end, the leftover isn't used twice |
| Undo | Reset the month on each budget ("reset to ₹5,000") | Same as any one-month change |
| Optional | Nothing is covered unless the user taps Cover | Deva asked for it as a choice |

## Code

- `packages/core/src/budget.ts`: `coverPlan` (tests in `budget.test.ts`).
- `apps/mobile/src/lib/budgets.ts`: `coverOption`, `coverNames` and `coverOverspend`. `carryChoices` adds `cover` to over sub-categories.
- `apps/mobile/src/app/budget/[id].tsx`: the budget button on the money card and the `BudgetSettings` sheet. The chips and the Budget section are gone.
- `apps/mobile/src/app/(tabs)/budgets.tsx`: the category's number, the sentence, and "Cover from …" under an over sub-category.
- `apps/mobile/src/app/month-review.tsx`: "Cover … from …" on a carry question.

JavaScript only: it ships over the air.
