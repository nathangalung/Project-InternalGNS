"""The verification script renders for a synthetic model (no database)."""

from __future__ import annotations

import pytest

import verify_seed
from fixture_builders import inputs, invoice_doc, line, po_doc, staged
from seed_model import build


def test_every_check_is_a_single_insert_inside_a_rolled_back_transaction(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rec = staged("a.xlsx#S", "Q-1/GNS/I/2026", "2026-10-01", [line(1, 1000)])
    po = po_doc(rec, [{"no": 1, "qty": 1, "unit_price": 1000, "quote_row": 15}])
    data = inputs([rec], [po], [invoice_doc(po, "1/INV", "2026-10-02")])
    monkeypatch.setattr(verify_seed, "load_inputs", lambda: data)
    model = build(data)
    sql = verify_seed.script(model)
    names = [name for name, _ in verify_seed.checks(model)]
    assert "every PO product line is priced above 0" in names
    assert "invoice buyers are the printed buyers" in names
    assert "invoice status equals the last history move" in names
    assert "numbers restart at 00001 each year without gaps" in names
    assert "doc_counters at or above the highest number of each type and year" in names
    assert "every offered line past draft keeps its offer" in names
    assert "invoice numbers are their delivery note's" in names
    assert "('DN', 2026, 1),\n('Q', 2026, 1)" in sql
    assert any(n.startswith("paid exactly where invoice_date is before") for n in names)
    assert "fn_expire_quotations" not in sql
    assert sql.startswith("BEGIN;") and sql.rstrip().endswith("ROLLBACK;")
    assert sql.count("INSERT INTO verify_result SELECT") == len(names)
    assert "'INV-00001/GNS/X/2026'" in sql


def test_main_needs_a_dsn(monkeypatch: pytest.MonkeyPatch) -> None:
    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert verify_seed.main([]) == 2


def test_only_a_delivered_po_needs_a_delivery_note_number(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    rec = staged("a.xlsx#S", "Q-1/GNS/I/2026", "2026-10-01", [line(1, 1000)])
    po = po_doc(rec, [{"no": 1, "qty": 1, "unit_price": 1000, "quote_row": 15}])
    data = inputs([rec], [po], [])
    monkeypatch.setattr(verify_seed, "load_inputs", lambda: data)
    found = dict(verify_seed.checks(build(data)))
    sql = found["delivery-note numbers have the new format, DELIVERED has a number"]
    assert "(delivery_note_number IS NULL AND status = 'DELIVERED')" in sql
