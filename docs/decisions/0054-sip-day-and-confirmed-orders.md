# 0054: The SIP day comes from the bank, and orders can be confirmed

Decided by Deva on 2026-12-15, in the thread "Fix how SIP dates and orders are tracked" (NW-3). Builds on decision 0031.

## The problem

Deva's SIP is debited on the 15th, but the fund priced the units at the NAV of the 16th. The CAS lists purchases by that NAV day, and the import took the SIP day from it, so the fund page said the SIP was on the 16th ("Next one tomorrow" on the 15th). Nothing in the app could change the day. The order stages of decision 0031 ran on their own, so when the app guessed the NAV day wrong there was no way to put it right before the next CAS.

## Choices

| Part | Choice | Why |
| --- | --- | --- |
| SIP day | The day money left the bank: the import pairs the CAS's last SIP purchase with the bank debit it already matched (up to 7 days before it) and takes that debit's day. With no matched debit it keeps the statement's day and the fund page asks the user to check it | The debit day is the SIP date; the NAV day can be one to three days later |
| Changing the SIP | The fund page's SIP card has **Change**: debit day, amount, or **SIP stopped**. A fund with no SIP offers **Add a SIP**. What the user sets is kept (`holdings.sip_user_set`) and a later CAS import no longer overwrites it | Deva asked for a way to update it |
| Late debits | Unchanged: a debit a few days off the SIP day still pays that month's SIP (the nearest SIP day wins), so a holiday or weekend shift needs nothing | Already worked |
| Stages | Option B of four mockups (https://claude.ai/artifact/9dqWPYXpA6fr6jJhALkLM9): **Due → Debited → In progress → Allotted**, automatic as in 0031. The fund page shows the next SIP as Due, and says when no debit has arrived three days after the SIP day | Deva picked B: nothing waits on the user |
| Confirming an order | Each debited order offers **Enter exact units** and **Wrong NAV day**. Both open one sheet with the NAV day (from the debit day to a week after) and, optionally, the units from the fund house's SMS or email. Units given are used as they are ("Confirmed by you"); a NAV day alone is priced at that day's AMFI NAV | Exact numbers when the user has them, without making every SIP a chore |
| Learning | A NAV day the user confirms also teaches the fund's lag (same day or next day, decision 0031) | One correction fixes the following months too |
| Storage | New synced table `sip_confirmations`, one row per payment (id derived from the entry), with the entry, the fund account, the NAV day and optional units. It cascades with the entry and the account | Confirmations must survive a reinstall and reach the user's other devices |

The next CAS still replaces all of this with the statement's units, as before.

## Code

- Migration `20261218000000_sip_orders.sql`: `holdings.sip_user_set`, table `sip_confirmations` with row-level security; cases in `supabase/tests/database/rls.test.sql`.
- `packages/core/src/fund.ts`: `detectSip` returns the last SIP's date; `sipDayFromDebits` picks the debit day.
- `packages/core/src/sip-order.ts`: `sipOrder` takes a confirmation (stage `confirmed`); `sipDue` gives the next SIP's Due or late state.
- `packages/db-schema`: local and remote `sip_confirmations`, `holdings.sip_user_set`.
- `apps/mobile/src/lib/funds.ts`: `importCas` keeps a user-set SIP and takes the debit day; `setSip`, `confirmOrder`; confirmed NAV days are fetched like other orders.
- `apps/mobile/src/lib/sync.ts`: pushes and pulls `sip_confirmations` after holdings.
- `apps/mobile/src/components/fund-view.tsx`, `sip-sheets.tsx`: the SIP card, Due card and the two sheets.

JS and one migration. No new build.
