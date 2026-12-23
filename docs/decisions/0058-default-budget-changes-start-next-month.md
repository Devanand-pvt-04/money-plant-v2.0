# 0058: A change to the every-month budget starts next month

Asked by Deva on 2026-12-23, in the thread "Apply default budget changes from next month" (BUD-1). Builds on decision 0055.

## The problem

Changing a budget's "Every month" amount changed the current month as well as every month after it. Decision 0055 kept past months at the old amount, but the month in progress moved to the new one, part way through. Deva expected a change to the default to apply from next month, with "<Month> only" as the way to change the current month.

## Choice

| Part | Choice | Why |
| --- | --- | --- |
| When a change applies | From next month. Before the default changes or is removed, the current month keeps the old amount as its own budget, the same way past months do (`keepOldMonths`, `monthsToKeep` up to the first month the change applies) | The month in progress keeps the budget it started with, so its pace and what's left don't jump |
| Changing this month | "<Month> only" sets it; "Reset to <new amount>" on that row applies the new default now | No new control needed |
| A month with its own amount | Keeps it, as before | |
| A budget first set this month | Changing it applies to this month too (`changeStartsFrom`) | It is still being settled, so pinning the first try would surprise |
| A brand-new budget | Applies from this month, as before | There is no old amount to keep |
| Month review suggestions | Apply from the month after the reviewed month, or from this month for an older review (`reviewChangeStartsFrom`). Reviewing December in January changes January; starting December's review early changes January, not December | The review sets the budget for the month that follows it |
| What the screens say | The "Every month" row says "A change applies from <next month>"; its sheet says this month stays at its amount and to change it with "<Month> only". The review's budget sheet says which month the budget applies from | |

JS only, no migration and no new build.
