"""Builds an anonymised statement PDF laid out like HSBC India's statement of
accounts (December 2026): Date, Transaction Details, Deposits, Withdrawals and
Balance columns, a date only on each day's first row, each row's remarks
stacked above the line with its amount, balance brought and carried forward
lines on every page, a row split by a page break, and a closing summary.

HSBC draws every run of text as a small picture, so its PDF has no text layer.
With `pictures=True` this builder does the same, so the reader has to use
OCR. The people, references and amounts are made up."""

import io
from pathlib import Path

import reportlab
from PIL import Image, ImageDraw, ImageFont
from reportlab.lib.pagesizes import A4
from reportlab.lib.utils import ImageReader
from reportlab.pdfbase import pdfmetrics
from reportlab.pdfbase.ttfonts import TTFont
from reportlab.pdfgen import canvas

FONT = str(Path(reportlab.__file__).parent / "fonts" / "Vera.ttf")
pdfmetrics.registerFont(TTFont("Vera", FONT))

# (date, remarks lines, deposit, withdrawal); the amount sits on the last line.
ROWS = [
    ("16Nov2026", ["UPI20261116000123456", "600000000001", "TEA STALL"], None, "42.00"),
    ("16Nov2026", ["UPI20261116000123457", "600000000002", "A GROCER"], None, "1,120.00"),
    ("17Nov2026", ["TRANSFER FROM", "100-000000-001", "SOME EMPLOYER PVT LTD", "SAL NOV2026"], "50,000.00", None),
    ("17Nov2026", ["UPI20261117000123458", "600000000003", "Mr RAVI KUMAR"], None, "1,111.00"),
    ("18Nov2026", ["UPI20261118000123459", "600000000004", "ZEN CAFE"], None, "287.40"),
    ("18Nov2026", ["UPI20261118000123460", "600000000005", "A FRIEND"], "11.00", None),
]
OPENING = 1012345  # paise
HOLDER = ["MS A PERSON", "1 SOME STREET", "SOMEWHERE 400001"]
ACCOUNT = "100-200300-006"

WIDTH, HEIGHT = A4
LEFT, DETAILS, DEPOSITS, WITHDRAWALS, BALANCE = 40, 105, 370, 440, 555
LINE = 13
SIZE = 7


def _money(paise: int) -> str:
    return f"{paise // 100:,}.{paise % 100:02d}"


def _paise(text: str) -> int:
    whole, _, frac = text.replace(",", "").partition(".")
    return int(whole) * 100 + int(frac)


class _Page:
    """Draws text as real text, or as a 300 dpi picture of it like HSBC."""

    def __init__(self, c, pictures):
        self.c, self.pictures = c, pictures
        self.font = ImageFont.truetype(FONT, round(SIZE * 300 / 72))

    def text(self, x, y, text, align="left"):
        width = pdfmetrics.stringWidth(text, "Vera", SIZE)
        x = x - width if align == "right" else x
        if not self.pictures:
            self.c.setFont("Vera", SIZE)
            self.c.drawString(x, y, text)
            return
        left, top, right, bottom = self.font.getbbox(text)
        picture = Image.new("L", (right + 2, round(SIZE * 1.3 * 300 / 72)), 255)
        ImageDraw.Draw(picture).text((1, 0), text, font=self.font, fill=0)
        height = picture.height * 72 / 300
        self.c.drawImage(ImageReader(picture), x, y - height * 0.25, picture.width * 72 / 300, height)


def _header(page, c, y):
    c.rect(LEFT - 5, y - 4, BALANCE - LEFT + 10, 0.1, fill=1)
    page.text(LEFT, y + 6, "Date")
    page.text(DETAILS, y + 6, "Transaction Details")
    page.text(DEPOSITS, y + 6, "Deposits", "right")
    page.text(WITHDRAWALS + 20, y + 6, "Withdrawals", "right")
    page.text(BALANCE, y + 6, "Balance", "right")
    page.text(BALANCE, y - 2, "(DR=Debit)", "right")
    return y - 24


def build(rows=ROWS, per_page=4, pictures=True) -> bytes:
    out = io.BytesIO()
    c = canvas.Canvas(out, pagesize=A4)
    balance, printed = OPENING, []
    for _date, _lines, deposit, withdrawal in rows:
        balance += _paise(deposit) if deposit else -_paise(withdrawal)
        printed.append(balance)
    pages = [rows[i:i + per_page] for i in range(0, len(rows), per_page)]
    n, carried, total_in, total_out = 0, OPENING, 0, 0
    last_date = None
    for page_no, page_rows in enumerate(pages, 1):
        page = _Page(c, pictures)
        page.text(LEFT, HEIGHT - 50, "HSBC")
        page.text(BALANCE, HEIGHT - 50, "Statement of Accounts", "right")
        page.text(BALANCE, HEIGHT - 70, f"Page {page_no} of {len(pages)}", "right")
        y = HEIGHT - 100
        if page_no == 1:
            for line in HOLDER:
                page.text(LEFT, y, line)
                y -= LINE
            y -= LINE
        page.text(LEFT, y, "SAVINGS ACCOUNT-RES")
        page.text(LEFT + 120, y, ACCOUNT)
        y = _header(page, c, y - 20)
        if page_no == 1:
            page.text(LEFT, y, "13Nov2026")
            page.text(DETAILS, y, "BALANCE BROUGHT FORWARD")
        else:
            page.text(DETAILS, y, "Balance Brought Forward")
        page.text(BALANCE, y, _money(carried), "right")
        y -= LINE
        for i, (date, lines, deposit, withdrawal) in enumerate(page_rows):
            # The last row on a page that isn't the last page breaks: its first line stays here.
            split = page_no < len(pages) and i == len(page_rows) - 1
            if date != last_date:
                page.text(LEFT, y, date)
                last_date = date
            for j, line in enumerate(lines):
                if split and j == 1:
                    break
                page.text(DETAILS, y, line)
                if j == len(lines) - 1:
                    if deposit:
                        page.text(DEPOSITS, y, deposit, "right")
                        total_in += _paise(deposit)
                    else:
                        page.text(WITHDRAWALS, y, withdrawal, "right")
                        total_out += _paise(withdrawal)
                    page.text(BALANCE, y, _money(printed[n]), "right")
                    carried = printed[n]
                y -= LINE
            if split:
                rows_left = pages[page_no]
                pages[page_no] = [(date, lines[1:], deposit, withdrawal)] + rows_left
                last_date = date
                n -= 1
            n += 1
        if page_no == len(pages):
            page.text(DETAILS, y, "CLOSING BALANCE")
            page.text(BALANCE, y, _money(carried), "right")
            y -= LINE
            page.text(DETAILS, y, "Transaction Turnover")
            page.text(DEPOSITS, y, _money(total_in), "right")
            page.text(WITHDRAWALS, y, _money(total_out), "right")
            y -= LINE
        else:
            page.text(DETAILS, y, "Balance Carried Forward")
            page.text(BALANCE, y, _money(carried), "right")
        c.rect(LEFT - 5, 90, BALANCE - LEFT + 10, 0.1, fill=1)
        page.text(LEFT, 75, "The Hongkong and Shanghai Banking Corporation Limited, 1 Some Road, Mumbai 400 001.")
        page.text(LEFT, 65, "Please examine your statement within 30 days of receiving it.")
        c.showPage()
    c.save()
    return out.getvalue()
