# 0042: Autopays say what they go into

Asked for by Deva on 2026-11-30, in the thread "Link UPI autopays to the right investment" (REC-1, REC-4, REC-5).

## The problem

UPI apps' autopay mandates send a notice worded "will be debited for Rs 9000.00 on 01-Dec-26 towards Autopay for ACME FINANCE , UPI Mandate, Unique Mandate Number …". The parser stopped the payee at "for", so it saved a recurring payment called "Autopay" with no category, and it missed the mandate number. Autopays pay subscriptions and bills, but also RDs, mutual fund SIPs and other investments, and a recurring payment could only point at a spending category. [Mockups](https://claude.ai/artifact/DY9phixVqHPFXDsGRZzmpt): A (link quietly), B (link, and let the user change it), C (B plus a Review question). Deva picked B.

## Choices

| Part | Choice | Why |
| --- | --- | --- |
| Payee | Notices and debits read the payee after "Autopay for", "mandate for" and similar. The mandate word itself ("Autopay", "UPI Mandate") is never a payee. "Unique Mandate Number" is read as the mandate reference | Any bank or UPI app using this wording works, not one bank |
| Older entries | A payment saved as "Autopay" takes the payee from the next notice (same account and amount) or from the debit that pays it, instead of a duplicate appearing | Fixes entries already on phones without a migration |
| Goes into | The payment's existing `category_account_id` may now hold an investment account (mutual fund, FD, RD, stock, NPS, savings scheme), not only a category. The screen calls the row "Goes into"; the form lists investments and savings, then a spending category | No migration; the column already references any account |
| Linking by itself | For autopays found in bank notices with nothing chosen: an open RD whose payee is part of the autopay's payee and whose instalment equals the amount; a PPF-type scheme whose payee is part of it; else an RD with no payee paid from the same account for the same amount, or a fund whose SIP is within ₹1 and whose payee looks like a fund house. Only when exactly one fits (`autopayTarget` in `@money-plant/core`) | Same rules deposits and SIP debits already match by (NW-2, NW-3); no spelling guesses |
| Paid | A debit that pays a payment going into an investment becomes a transfer into it, unless the user set the entry's kind. Deposits and funds already do this for their own matches; this covers links the user picked | Saving is not spending |
| Not done | No Review question for unmatched autopays (option C), and no way to create an RD or fund from the payment screen | Kept small during the maintenance month |

Clearing "Goes into" on a notice-found autopay lets it link again on the next refresh; picking a category stops that.

## Code

JS only, no new build, no migration.

- `packages/parser/src/predebit.ts`, `extract.ts`: payee after the autopay word, `GENERIC_PAYEE`, mandate number.
- `packages/matcher/src/recurring.ts`: renaming payments saved as "Autopay".
- `packages/core/src/autopay.ts`: `autopayTarget`.
- `apps/mobile/src/lib/recurring.ts`: linking and moving paid debits into the investment.
- `apps/mobile/src/app/recurring/[id].tsx`: the "Goes into" row and picker.
