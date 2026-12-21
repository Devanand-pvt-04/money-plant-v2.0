# 0056: Cover part of an overspend

Decided by Deva on 2026-12-21, in the thread "Redesign the month review and fix overspend carry-over" (BUD-6). Builds on decisions 0041 and 0043.

## The problem

Cover (decision 0041) always moved as much as the sibling sub-categories had left, up to the whole overspend. Deva asked whether a portion could be covered from the others. It could not.

## Choice

| Part | Choice | Why |
| --- | --- | --- |
| Amount | Cover opens a sheet with the amount, starting at the most the siblings can give. The user can lower it, but not raise it | Deva picked "Add an editable amount"; the usual case stays one tap |
| Order | A lower amount takes from the sibling with the most left first, as the full cover does (`capPlan`, `capCover`) | Same rule as before, cut short |
| Where | Budgets tab "Needs a look" row, the category page's budget sheet, and the month review's overspend card. The sheet replaces the old confirm dialog | One way to cover everywhere |
| Review covers | A cover chosen in the month review and cut short remembers the amount (`CoverRecord.cap`). When late entries move the month's numbers it never grows past that amount; it still shrinks after a refund | Settling (decision 0043) used to grow a cover to the whole overspend |
| The rest | What isn't covered stays an overspend, and the review asks what happens to it next month | Unchanged |

JS only. No migration, no new build.
