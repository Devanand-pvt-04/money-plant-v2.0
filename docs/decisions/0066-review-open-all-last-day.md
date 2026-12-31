# 0066: The month review opens all of the last day, and shows what changed since you last looked

Decided by Deva on 2026-12-31, in the thread "Let the month review open anytime" (BUD-4, BUD-5). Replaces the timing setting of decisions 0043, 0044 and 0055.

## The problem

The review could open at midnight, or 1, 2 or 3 hours before the month ends, chosen in Settings. Deva asked to drop the setting: on the last day of a month the user should be able to open the review whenever they feel their month is over. Changes that come in afterwards must still reach the review, and the next time the user opens it the changes must be easy to see.

Mockups: https://claude.ai/artifact/CiMptJcXR4e3Ssx87QbErv (opening A; highlighting H1 to H3).

## What was already true

- Every number in the review is worked out from the entries each time it opens.
- Answered carries and covers are rules (0043): after each sync they are worked out again while their questions are open (the last day, then the whole next month).
- The AI write-up is asked for again when the month's facts change.

What was missing was a clear view of what changed.

## Decision

**Opening (A).** No setting. From 12 am on a month's last day its review is open, and the carry questions can be answered. "I'm done with <month>" closes the month whenever the user is ready, and asks for the AI write-up straight away if AI is on. If the user doesn't close it, the month closes by itself at midnight, as before. Reminders: one at 8 pm on the last day ("Done with December?"), which isn't sent once the month is closed, and the 9 am reminder on the 1st. The old setting is ignored.

**Highlighting (H1).** Each time a month's review is opened, the phone saves what it showed: the total spent and income, spending per category, each carry answer, and each entry (amount, category, place). The next time it opens:

- a "Since you last looked" card at the top lists what changed since then: new, removed, changed and recategorised entries, and carries that re-settled, with old → new amounts. At most six lines, then "and N more". A line for an entry opens it.
- the spent card and each carry card that changed get an "Updated" tag and a "Was …" line.

The marks stay for that visit and clear the next time the review opens, so each change is shown once. The first time a month's review opens there is nothing to compare with, so nothing is marked. The Budgets tab's "changed after you closed it" row stays and opens the review.

The saved view stays on the phone (kv), like the closed mark and the change notes. Nothing new is synced.

JS only. No migration, no new build.
