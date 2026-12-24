# 0060: UI round 3, small fixes for real gaps

Asked by Deva on 2026-12-24, in the thread "Plan the next UI revamp". Deva's rule for this round: don't fix something that is not broken. Each fix below changes only the gap it names; the rest of each screen stays as it was. Budgets is left alone (decision 0053). Mockups, today next to each fix: https://claude.ai/artifact/5FtaADckMk9QtwVKD3nMN3

## Gaps and fixes

| Gap | Fix | Where |
| --- | --- | --- |
| Nothing limited how far the phone's font size grew text. On a large system font the Home amount went from 40 to about 52 and a screen showed about a third less | Text and text fields grow with the phone's font size up to 1.15 times (`MAX_FONT_SCALE`). Every screen imports `Text` and `TextInput` from `components/text`, which sets `maxFontSizeMultiplier`; tab names and tab titles use it too | Whole app |
| Quick add's + floated on Home only, though HOME-1 says it is on every tab | The + floats over every tab, in the same spot, from the tabs layout. Lists leave room under their last row | Whole app |
| Safe to spend (HOME-6) was a card of its own between the shortcuts and the rest of Home | One line at the foot of the money card: the amount, and per day or when it runs short. It opens the Safe to spend page, which keeps the day-by-day line | Home |
| Worth a look (HOME-5) had no place yet | Between the shortcuts and Coming up, up to three rows in one card | Home |
| Activity stacked month arrows, a search button, a filter button, the Ask box and two total cards before the first entry | One box searches as you type; Enter or the arrow asks the words as a question (AI-2, also without AI). Filters open from the box's right end. The two total cards become one line: spent, per day, and money in | Activity |
| Recurring payments and Import investments were links at the bottom of Accounts; the You own and You owe tiles sat apart from the card | Recurring and Import are two small buttons just under the net worth card. You own and You owe move into the card | Accounts |
| A friend's item waiting for an answer or a link was a banner above the list | It sits on that person's row, first in the list, in orange with a dot, like an unread chat; a "To answer" filter lists them. Tapping opens the item when there is one. Only an item whose person isn't in the list keeps a banner | People |

## Not changed

Budgets, Review, the entry page, Quick add and Settings. The stock title bar on Activity, Budgets and People stays.

JS only, no migration and no new build.
