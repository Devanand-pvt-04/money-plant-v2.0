# 0040: "Someone else paid" from every split flow

Asked for by Deva on 2026-11-29, in the thread "Make "Someone else paid for me" easier to reach" (SPL-1, SPL-2).

## The problem

A share someone else paid could only be saved on the With someone screen (decision 0030), as its fourth action, Paid for me. The only ways there were Lend, Borrow or Repayment on the People tab or a person's page. Every Split button (Home, People, a person, Review, an entry, after Scan & pay) and quick add assumed the user paid. [Mockups](https://claude.ai/artifact/DT8vpf9N8kXt9xeC4Sefvm): A (the split screen asks who paid), B (a "Who paid?" sheet before every split), C (quick add's From list offers "Someone else paid") and D (Paid for me gets its own shortcut). Deva picked A, C and D.

## Choices

| Part | Choice | Why |
| --- | --- | --- |
| Split screen (A) | A "Who paid" row of chips: You, then each person in the split. Picking a person keeps the split maths (any method) to work out the user's part, but saves only that part, as a share the user owes the payer, with a category ("Your part counts as"). The others' rows say their part is between them and the payer, and "You paid with" gives way to the category. The footer and Save say "you'll owe <name> <amount>". Split from an entry always means the user paid, so the row is not shown there. `?payer=<id>` opens with that person as the payer | Every Split button reaches it with no extra step; each phone writes only its own money (decision 0026), so the others' parts are theirs to record |
| Quick add (C) | For Spent, the From list starts with "Someone else paid", which opens the people sheet. The From tile then shows "Paid by <name>", the amount is in the home currency, and Save says "you'll owe <name> <amount>". Picking an account again goes back to a normal spend | The quickest case ("a friend paid for my lunch") in the place the user already goes; widgets' Spent button gets it too |
| Shortcuts (D) | Paid for me is a shortcut on the People tab and on a person's page, opening With someone on Paid for me | It was only findable behind Lend |
| With someone | When Paid for me is picked with a person, the split link reads "Split a bill <name> paid" and opens the split screen with them as the payer | The two screens point at each other in both directions |
| Not changed | Entries, Review and Scan & pay keep their actions: they start from money that left the user's account | Someone else paying doesn't fit them |

Nothing about how items are stored changes: every path builds the same `createItem` call as Paid for me (`kind: 'share'`, `flow: 'to_me'`, `{ categoryId }`).

## Code

JS only, no new build, no migration.

- `apps/mobile/src/app/split.tsx`: the Who paid row, the category, saving the user's part.
- `apps/mobile/src/app/quick-add.tsx` and `components/account-picker.tsx` (an optional `lead` row above the accounts).
- `apps/mobile/src/app/(tabs)/people.tsx`, `app/person/[id].tsx`: the shortcut.
- `apps/mobile/src/app/item/new.tsx`: the split link.
