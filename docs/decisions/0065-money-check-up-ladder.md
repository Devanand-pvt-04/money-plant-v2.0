# 0065: The money check-up becomes a ladder with workings

Decided by Deva on 2026-12-30, in the thread "Reimagine the money check-up",
from a plan page with three layouts (Deva picked "C ladder + monthly
moves"). Replaces the NW-8 part of decision 0064. JavaScript and
packages/core only (over-the-air, no new build), no new table.

## Why

The first check-up gave a score out of 100 and six generic lines. Deva:
"that doesn't really help with anything". It didn't say how a number was
worked out, how much money a gap is, or what to do about it. It also asked
about insurance, which Money Plant doesn't track.

## What it becomes

The page says which of five steps the user is on, the gap on that step in
money, and up to three moves for this month, each with a button that does
it. Every step opens to its workings: the rows that make each number.

| Step | Done when | Workings shown |
| --- | --- | --- |
| 1. Bills covered | Money in the spending accounts (less goal set-asides) covers the recurring payments and card bills of the next 30 days | Each bill and its date, the money in spending accounts, the day it would run short |
| 2. Safety net | Ready money reaches the emergency target | See below |
| 3. Debt under control | Every card with a limit at 30% use or less, no card bill overdue, no card interest or late fee in 90 days, loan payments at 30% of income or less | Each card's use and the payment before its statement date that brings it under 30%; each loan's monthly payment and when it ends at that pace; money friends have owed for more than 60 days |
| 4. Spending in plan | No budget over two or more full months running | Those budgets with their usual spend and a one-tap budget at that usual (from next month, decision 0058); budgets always far under; subscriptions' yearly cost, price rises and bank charges from Worth a look (HOME-5) |
| 5. Growing | 20% or more of income kept, every goal on track, no SIP missed last month | Money kept in each of the last six months; how much of it went into investments and deposits; each goal behind and its monthly amount; money above the safety net and next month's bills, with what it would earn at the user's own latest deposit rate |

The user is on the first step that is not done. A step without data (no
cards, no loans, no budgets) doesn't block the ladder. Step 4 with no
budgets at all offers to set them from the usual spend.

## The emergency fund

| Part | Choice | Why |
| --- | --- | --- |
| A month of essentials | The average over the last six full months of the categories marked essential, plus yearly costs (BUD-7) divided by 12 | In an emergency, takeaways and trips stop; rent and groceries don't |
| Essential by default | Standard keys housing, bills, food.groceries, transport, health, education, loans, insurance, family.support and their sub-categories. The user ticks categories in or out; the choice rides in the user's metadata under `checkup` | Works for the default categories and for renamed ones |
| How many months | 6, or 9 when safe to spend's income is "irregular". The user picks 3, 6, 9 or 12 | Common guidance; irregular income needs more room |
| Ready money | Bank, cash, wallets, FDs and RDs by default, or the accounts the user picks; minus bills still due this month (recurring and card bills), minus money set aside for other goals | The same money is never counted twice |
| Gap and date | Target minus ready; months to close it at a monthly amount, starting from the user's usual money kept a month | Answers "how much more, and by when" |
| Make it a goal | Adds a goal "Emergency fund" (BUD-7) for the gap by that date, so each payday plan sets money aside for it; its own set-asides stay counted as ready | Turns the number into a habit |
| Both views | One line: how long ready money lasts on full spending and on essentials only | The first check-up only used full spending |

## Moves

Up to three a month, in ladder order, each one sentence with the money
and a button: put money into the safety net (Make it a goal), set an
over-budget category to its usual, pay a card down before its statement
date, look at subscriptions (Worth a look), settle with a friend (their
page), get a goal back on track (Goals), clear Review.

## Trust line

Under the steps: the share of last three months' spending that is filed
in a category, entries waiting in Review, and accounts with no entry in
30 days. Under 90% filed, it says the numbers may be off and links to
Review.

## What goes

- The score out of 100 and its words. The month review shows the step,
  its gap and the change in ready money since the month before (kept in
  the user's metadata under `checkup.history`, last 12 months).
- The insurance questions. Premiums still count: as essentials, and in
  yearly costs. Saved answers are ignored.

## AI

The month review write-up gets the step, the gap, the emergency numbers
and the moves, and may explain the step in plain words. Without AI: the
fixed sentences on the page. No new job kind.

## Order of work

| Part | What |
| --- | --- |
| 1 | The ladder in packages/core with tests, the emergency fund with its settings and Make it a goal, the page and the Money tab line, insurance removed |
| 2 | The other steps' workings, the moves' buttons, the trust line, the month review and the AI facts |
