# 0049: Read statements whose text is drawn as pictures, and rows dated once a day

Asked for by Deva on 2026-12-14, in the thread "Support the new bank statement" (CAP-5).

## The problem

An HSBC India statement of accounts (December 2026) couldn't be imported. Two things stood in the way:

1. The PDF has no text layer. HSBC's statement generator draws every run of text as a small black-and-white picture, so the reader answered `no_text`, the same as for a copy saved through "Print to PDF".
2. Its table prints a date only on a day's first row. Each row's remarks are stacked one item per line (`UPI20261116000123456`, then the 12-digit UPI reference, then the payee), and the amount sits on the row's last line. The reader started a row at each date, so most rows would have been joined.

## Choices

| Part | Choice | Why |
| --- | --- | --- |
| Reading pictures | When no page has text, the parser service reads the pictures with Tesseract through `tesserocr`. Each picture up to 20 pt tall is read as one line, and its words are placed where the picture sits, so the table reader gets the same words and positions as from a text layer. Taller pictures (a scanned page) are read as sparse text | Reading each line on its own is far more accurate than reading the whole page: page-level OCR dropped the 1s in numbers like `11,234.56`. Positions come from the PDF, not from OCR |
| Where it runs | In the existing Render service. The `tesserocr` wheel bundles the engine, and the English model (`tessdata_fast` 4.1.0, about 4 MB, Apache-2.0) is in `services/cas-parser/tessdata/` | Free, no new service, no system packages, so Render's Python runtime and build command stay as they are. Nothing leaves the service, as before |
| Split numbers | Digits on both sides of a gap narrower than half the line's height are joined (`12 345.67` back to `12345.67`) | Tesseract splits some numbers at a narrow 1 or a comma |
| Rows dated once a day | When an amount in the withdrawal or deposit column has no date on its line, rows end at their amount line instead of starting at a date. A row takes the last date printed at or above it, and its remarks are the lines since the previous amount. Lines with only a balance (brought or carried forward) belong to no row, so a row split by a page break continues on the next page. The table on a page ends at its last amount, and a line starting "Closing balance", "Transaction turnover" or "Total" ends it | Works for any bank with this shape, not only HSBC. The other shapes keep their reading |
| Stacked remarks | In the app's row parser, remarks with no slash in their first two lines, starting `UPI` and digits or with a line of digits second, are read as stacked: the channel from the first word, the reference from a 12-digit line, and the payee from the first line with letters after the first line of digits. No UPI ID is taken, since the one printed is often the holder's own | The 12-digit reference is the same as on the SMS, so statement rows merge with SMS entries |
| Speed | A 12-page statement takes about 7 seconds of CPU to read. Repeated pictures (headers, footers, payees) are read once | Render's free plan is slower; the edge function waits up to 120 seconds |

## Checked

The real statement (12 pages, 132 rows) read with every row's running balance matching, and the deposit and withdrawal counts and totals equal to the statement's own "Transaction Turnover" line. The row parser found the payee and UPI reference for all 131 UPI rows. The statement itself is not in the repository; `services/cas-parser/tests/synthetic_hsbc_statement.py` builds a made-up one in the same shape, with text drawn as pictures, and `packages/parser/fixtures/hsbc/statement/rows.json` has made-up rows.
