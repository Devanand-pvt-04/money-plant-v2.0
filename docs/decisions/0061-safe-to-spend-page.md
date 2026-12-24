# 0061: A calmer Safe to spend page

Asked by Deva on 2026-12-24, in the thread "Plan the next UI revamp", after the first build of the Safe to spend page (HOME-6, decision 0059). Deva picked fix B from the mockups (today, A and B side by side): https://claude.ai/artifact/5FtaADckMk9QtwVKD3nMN3

## What was broken

- Text in the four cards touched their edges: the cards had no inner padding, so words were cut at the left and amounts at the right.
- "How you pay" used the full-size chips, which wrapped into six rows on a large font.
- "Left in this month's budgets" read "− ₹0" when nothing was left.
- Four bordered boxes stacked one after another, with settings that are set once taking as much room as the forecast.

## Choice (fix B)

| Part | Choice |
| --- | --- |
| Order | The forecast card, a "Can I afford it?" button, how it's worked out, then settings |
| Can I afford it? | Opens in a sheet: amount and day side by side, how you pay as one row of small chips that scrolls sideways ("3 parts"), and the verdict. A question that opened the page opens the sheet straight away. After closing, the verdict stays under the button, and the chart keeps the purchase as its second line |
| How it's worked out | One card of padded rows with dividers. "Nothing left" in place of "− ₹0" |
| Income day and money to spend from | Two rows in one Settings card, each with a short summary, opening a sheet with the same choices as before |

JS only, no migration and no new build.
