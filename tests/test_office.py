"""Generates one of each Office file and verifies it re-opens with the real libraries."""
import os, sys, json
from pathlib import Path
sys.path.insert(0, str(Path(__file__).resolve().parent.parent))
from server import office, config

def main():
    d = office.create_docx({"title": "Q1 Operations Report", "subtitle": "Prepared for Mahdi Sir", "sections": [
        {"heading": "Executive Summary", "paragraphs": ["Revenue grew **18%** quarter over quarter.", "Costs held flat."]},
        {"heading": "Highlights", "bullets": ["New client onboarded", "Two launches shipped"]},
        {"heading": "Figures", "table": {"headers": ["Metric", "Q4", "Q1"], "rows": [["Revenue", "$1.2M", "$1.42M"], ["Margin", "31%", "34%"]]}},
    ]})
    p = office.create_pptx({"title": "BYTESTEIN Strategy 2027", "subtitle": "Board review", "theme": "midnight", "footer": "Confidential", "slides": [
        {"layout": "bullets", "title": "Agenda", "bullets": ["Market", "Product", "Financials", {"text": "Hiring plan", "sub": True}], "notes": "Keep it short."},
        {"layout": "stats", "title": "Year in numbers", "stats": [{"value": "18%", "label": "Revenue growth"}, {"value": "42", "label": "Clients"}, {"value": "3", "label": "Launches"}]},
        {"layout": "chart", "title": "Revenue by quarter", "chart": {"type": "column", "categories": ["Q1","Q2","Q3","Q4"], "series": [{"name": "2026", "values": [1.1,1.2,1.3,1.42]}, {"name": "2025", "values": [0.9,1.0,1.0,1.1]}]}, "bullets": ["Steady growth", "Q4 record"]},
        {"layout": "chart", "title": "Revenue mix", "chart": {"type": "doughnut", "categories": ["Services","Licenses","Support"], "series": [{"name": "Mix", "values": [55,30,15]}]}},
        {"layout": "two_column", "title": "Risks & mitigations", "left": {"heading": "Risks", "bullets": ["Supplier delay", "FX exposure"]}, "right": {"heading": "Mitigations", "bullets": ["Dual sourcing", "Hedging"]}},
        {"layout": "timeline", "title": "Roadmap", "steps": [{"label": "Q1", "detail": "Pilot"}, {"label": "Q2", "detail": "Launch"}, {"label": "Q3", "detail": "Scale"}, {"label": "Q4", "detail": "Expand"}]},
        {"layout": "table", "title": "Budget", "table": {"headers": ["Item", "Cost"], "rows": [["Cloud", "$40k"], ["People", "$600k"]]}},
        {"layout": "closing", "title": "Thank you", "subtitle": "Questions?"},
    ]})
    x = office.create_xlsx({"title": "Household Budget", "sheets": [
        {"name": "Budget", "title": "Monthly Budget", "columns": [{"header": "Category", "width": 22}, {"header": "Planned", "format": "currency"}, {"header": "Actual", "format": "currency"}, {"header": "Variance", "format": "currency"}],
         "rows": [["Rent", 1200, 1200, "=B5-C5"], ["Food", 500, 540, "=B6-C6"], ["Transport", 200, 150, "=B7-C7"], ["Fun", 150, 210, "=B8-C8"]],
         "totals": True, "charts": [{"type": "column", "title": "Planned vs Actual", "category_column": "Category", "value_columns": ["Planned", "Actual"]}]},
        {"name": "Tracker", "columns": [{"header": "Task"}, {"header": "Due", "format": "date"}, {"header": "Progress", "format": "percent"}], "rows": [["Report", "2027-01-05", 0.5], ["Deck", "2027-01-09", 0.2]], "data_bars": ["Progress"],
         "charts": [{"type": "pie", "title": "Progress", "category_column": "Task", "value_columns": ["Progress"]}]},
    ]})
    f = office.create_pdf({"title": "Research Brief", "sections": [{"heading": "Findings", "paragraphs": ["Point **one**."], "bullets": ["a", "b"], "table": {"headers": ["A","B"], "rows": [[1,2]]}}]})
    for r in (d, p, x, f):
        path = config.FILES_DIR / r["path"]
        assert path.exists() and path.stat().st_size > 1000, r
        txt = office.extract_text(path.read_bytes(), path.name)
        assert len(txt) > 20, (r, txt)
        print("OK", r["type"], r["path"], path.stat().st_size, "bytes |", txt[:70].replace("\n", " "))
    from openpyxl import load_workbook
    wb = load_workbook(config.FILES_DIR / x["path"])
    assert wb["Budget"]["D5"].value == "=B5-C5" and wb["Budget"]["B9"].value.startswith("=SUM"), "formulas"
    assert len(wb["Budget"]._charts) == 1 and len(wb["Tracker"]._charts) == 1, "charts"
    print("OK xlsx formulas + charts present")
    print(json.dumps([d["path"], p["path"], x["path"], f["path"]]))

if __name__ == "__main__":
    main()


def test_office_files():
    main()
