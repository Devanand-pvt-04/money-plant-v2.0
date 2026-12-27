# 0062: One page for every-month budgets, and a choice of when a change starts

Asked by Deva on 2026-12-27, in the thread "Add a page to manage all default budgets" (BUD-1). Builds on decision 0058.

## The problem

Each category's every-month budget sat on its own budget page, behind the Budgets tab. To see them all, or to add them up, the user had to open every category. Deva also asked to let the user choose whether a change to an every-month budget starts now or next month; decision 0058 always started it next month.

Deva picked layout A with C's "usually" line from the mockups: https://claude.ai/artifact/9Kwx4Y3ajtUvyWNResFMbm

## Choice

| Part | Choice | Why |
| --- | --- | --- |
| The page | "Every-month budgets": a card with every-month budgets added up, then one list of the categories with a budget, each sub-category budget under its category, then "No budget yet" | One place to see, add up and change every budget |
| Where it opens | The Budgets tab's ⋯ menu, and the "of <total>" on the money card | The total is what the page explains |
| Total | Every-month budgets added up, each part of a category counted once (BUD-1). When this month's budgets add up to a different amount, a line says so and names the categories with their own amount this month, which show a "<Mon> <amount>" chip | The every-month total and this month's total can differ, and the page says why |
| Usually | Each row shows the average spend a month over the last 3 full months, sub-categories included; in the warning colour, with "more than budget", when it is above the budget. The card adds them up for the budgeted categories | Helps pick an amount without opening each category |
| Changing an amount | Tapping a row opens the budget sheet. A category budgeted through its sub-categories opens its budget page, where it can get one budget of its own | The rule that a category has one budget or sub-category budgets stays (BUD-1) |
| When a change starts | Changing an existing every-month budget asks "Starts: Next month, <Month>" (the default) or "Now, from <Month>". The same choice is on every-month sheet of a category's budget page. A new budget, or one first set this month, still applies right away with no question | Decision 0058's next-month start stays the default; the user can now choose |
| What "Now" does | The new amount applies from this month: earlier months keep the old one (decision 0055), and this month's own amount, if any, is replaced. The choice says so when this month has its own amount | Picking "Now" asks for the new amount this month. A pin left by an earlier next-month change looks the same as an amount set for this month alone, so both are replaced |
| Removing | "Remove budget" follows the same choice | |

JS only, no migration and no new build.
