import io

import pytest

import statement
from synthetic_hsbc_statement import build


def read(data):
    return statement.read_statement(io.BytesIO(data), None)


EXPECTED = [
    {"date": "2026-11-16", "lines": ["UPI20261116000123456", "600000000001", "TEA STALL"], "debit": "42.00", "credit": None, "balance": "10081.45"},
    {"date": "2026-11-16", "lines": ["UPI20261116000123457", "600000000002", "A GROCER"], "debit": "1120.00", "credit": None, "balance": "8961.45"},
    {"date": "2026-11-17", "lines": ["TRANSFER FROM", "100-000000-001", "SOME EMPLOYER PVT LTD", "SAL NOV2026"], "debit": None, "credit": "50000.00", "balance": "58961.45"},
    {"date": "2026-11-17", "lines": ["UPI20261117000123458", "600000000003", "Mr RAVI KUMAR"], "debit": "1111.00", "credit": None, "balance": "57850.45"},
    {"date": "2026-11-18", "lines": ["UPI20261118000123459", "600000000004", "ZEN CAFE"], "debit": "287.40", "credit": None, "balance": "57563.05"},
    {"date": "2026-11-18", "lines": ["UPI20261118000123460", "600000000005", "A FRIEND"], "debit": None, "credit": "11.00", "balance": "57574.05"},
]


def test_reads_rows_that_end_at_their_amount():
    # The text layer version: the same layout, read without OCR.
    result = read(build(pictures=False))
    assert result["bank"] == "hsbc"
    assert result["warnings"] == []
    # The row split by the page break keeps its first line; the summary lines aren't rows.
    assert result["rows"] == EXPECTED


@pytest.mark.skipif(statement.tesserocr is None, reason="tesserocr is not installed")
def test_reads_text_drawn_as_pictures():
    result = read(build(pictures=True))
    assert result["bank"] == "hsbc"
    assert result["warnings"] == []
    assert result["rows"] == EXPECTED


@pytest.mark.skipif(statement.tesserocr is None, reason="tesserocr is not installed")
def test_never_returns_the_holder_or_full_account_number():
    text = repr(read(build(pictures=True)))
    assert "A PERSON" not in text and "SOME STREET" not in text and "100-200300-006" not in text
    assert "Hongkong" not in text and "examine" not in text
