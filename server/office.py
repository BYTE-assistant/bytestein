"""Generates real, editable Office files (DOCX, PPTX, XLSX) and PDFs, and reads them back."""
from __future__ import annotations

import csv
import datetime as dt
import io
import json
import re
from pathlib import Path

from . import config

# ---------------------------------------------------------------- helpers

MIME = {
    ".docx": "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
    ".pptx": "application/vnd.openxmlformats-officedocument.presentationml.presentation",
    ".xlsx": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
    ".pdf": "application/pdf",
    ".txt": "text/plain", ".md": "text/markdown", ".csv": "text/csv", ".json": "application/json",
    ".png": "image/png", ".jpg": "image/jpeg", ".jpeg": "image/jpeg", ".webp": "image/webp",
}


def safe_name(name: str, ext: str) -> str:
    stem = re.sub(r"[^\w\- ]+", "", Path(name).stem).strip().replace(" ", "_")[:80] or "BYTESTEIN_file"
    return stem + ext


def out_path(folder: str, name: str, ext: str) -> Path:
    d = config.FILES_DIR / folder
    d.mkdir(parents=True, exist_ok=True)
    p = d / safe_name(name, ext)
    i = 2
    while p.exists():
        p = d / safe_name(f"{Path(name).stem}_{i}", ext)
        i += 1
    return p


def rel(p: Path) -> str:
    return str(p.relative_to(config.FILES_DIR))


def _hex(c: str) -> tuple[int, int, int]:
    c = c.lstrip("#")
    return int(c[0:2], 16), int(c[2:4], 16), int(c[4:6], 16)


# ---------------------------------------------------------------- DOCX

def create_docx(spec: dict) -> dict:
    from docx import Document
    from docx.enum.table import WD_TABLE_ALIGNMENT
    from docx.enum.text import WD_ALIGN_PARAGRAPH, WD_BREAK
    from docx.oxml import OxmlElement
    from docx.oxml.ns import qn
    from docx.shared import Pt, RGBColor, Inches

    accent = RGBColor(*_hex(spec.get("accent_color", "#2F3A4A")))
    doc = Document()
    sec = doc.sections[0]
    sec.left_margin = sec.right_margin = Inches(1)
    sec.top_margin = sec.bottom_margin = Inches(0.9)

    styles = doc.styles
    styles["Normal"].font.name = "Calibri"
    styles["Normal"].font.size = Pt(11)
    styles["Normal"].paragraph_format.space_after = Pt(6)
    styles["Normal"].paragraph_format.line_spacing = 1.15
    for lvl, size in ((1, 18), (2, 14), (3, 12)):
        st = styles[f"Heading {lvl}"]
        st.font.name = "Calibri"
        st.font.size = Pt(size)
        st.font.bold = True
        st.font.color.rgb = accent
        st.paragraph_format.space_before = Pt(14 if lvl == 1 else 10)
        st.paragraph_format.space_after = Pt(6)

    kind = spec.get("doc_type", "report")
    title = spec.get("title", "Untitled")
    if kind == "letter":
        if spec.get("sender"):
            for line in spec["sender"].split("\n"):
                doc.add_paragraph(line).paragraph_format.space_after = Pt(0)
        doc.add_paragraph(spec.get("date") or dt.date.today().strftime("%B %d, %Y"))
        if spec.get("recipient"):
            for line in spec["recipient"].split("\n"):
                doc.add_paragraph(line).paragraph_format.space_after = Pt(0)
            doc.add_paragraph()
    else:
        p = doc.add_paragraph()
        r = p.add_run(title)
        r.bold = True
        r.font.size = Pt(26)
        r.font.color.rgb = accent
        p.paragraph_format.space_after = Pt(4)
        if spec.get("subtitle"):
            p = doc.add_paragraph()
            r = p.add_run(spec["subtitle"])
            r.font.size = Pt(13)
            r.font.color.rgb = RGBColor(0x6B, 0x72, 0x80)
        meta = spec.get("meta") or f"{spec.get('author', 'Prepared by BYTESTEIN')} · {dt.date.today().strftime('%B %d, %Y')}"
        p = doc.add_paragraph()
        r = p.add_run(meta)
        r.font.size = Pt(9.5)
        r.font.color.rgb = RGBColor(0x8A, 0x90, 0x99)
        # accent rule
        pPr = p._p.get_or_add_pPr()
        bdr = OxmlElement("w:pBdr")
        bottom = OxmlElement("w:bottom")
        for k, v in (("w:val", "single"), ("w:sz", "8"), ("w:space", "6"), ("w:color", spec.get("accent_color", "#2F3A4A").lstrip("#"))):
            bottom.set(qn(k), v)
        bdr.append(bottom)
        pPr.append(bdr)
        doc.add_paragraph()

    def add_table(t: dict):
        headers = t.get("headers", [])
        rows = t.get("rows", [])
        table = doc.add_table(rows=1 if headers else 0, cols=max(len(headers), max((len(r) for r in rows), default=1)))
        table.style = "Light Grid Accent 1" if spec.get("table_style") == "grid" else "Light List Accent 1"
        table.alignment = WD_TABLE_ALIGNMENT.CENTER
        if headers:
            for i, h in enumerate(headers):
                cell = table.rows[0].cells[i]
                cell.text = str(h)
                cell.paragraphs[0].runs[0].bold = True
        for row in rows:
            cells = table.add_row().cells
            for i, v in enumerate(row[: len(cells)]):
                cells[i].text = "" if v is None else str(v)
        if t.get("caption"):
            cp = doc.add_paragraph(t["caption"])
            cp.runs[0].italic = True
            cp.runs[0].font.size = Pt(9)
        doc.add_paragraph()

    for s in spec.get("sections", []):
        if s.get("page_break_before"):
            doc.add_paragraph().add_run().add_break(WD_BREAK.PAGE)
        if s.get("heading"):
            doc.add_heading(s["heading"], level=min(max(int(s.get("level", 1)), 1), 3))
        for para in s.get("paragraphs", []) or []:
            p = doc.add_paragraph()
            # support **bold** inline
            for i, chunk in enumerate(re.split(r"\*\*(.+?)\*\*", para)):
                if chunk:
                    p.add_run(chunk).bold = i % 2 == 1
        for b in s.get("bullets", []) or []:
            doc.add_paragraph(str(b), style="List Bullet")
        for b in s.get("numbered", []) or []:
            doc.add_paragraph(str(b), style="List Number")
        if s.get("callout"):
            t = doc.add_table(rows=1, cols=1)
            t.style = "Light Shading Accent 1"
            t.rows[0].cells[0].text = s["callout"]
            doc.add_paragraph()
        if s.get("table"):
            add_table(s["table"])

    if kind == "letter" and spec.get("closing"):
        doc.add_paragraph()
        for line in spec["closing"].split("\n"):
            doc.add_paragraph(line).paragraph_format.space_after = Pt(0)

    # footer with page number field
    fp = sec.footer.paragraphs[0]
    fp.alignment = WD_ALIGN_PARAGRAPH.CENTER
    run = fp.add_run()
    for tag, text in (("begin", None), (None, "PAGE"), ("end", None)):
        if tag:
            el = OxmlElement("w:fldChar")
            el.set(qn("w:fldCharType"), tag)
        else:
            el = OxmlElement("w:instrText")
            el.set(qn("xml:space"), "preserve")
            el.text = text
        run._r.append(el)
    run.font.size = Pt(9)

    p = out_path("Documents", spec.get("filename") or title, ".docx")
    doc.save(p)
    return {"path": rel(p), "type": "docx", "title": title}


# ---------------------------------------------------------------- PPTX

THEMES = {
    "midnight": {"bg": "14161B", "panel": "1F232B", "title": "FFFFFF", "text": "D4D8DF", "muted": "8B93A1", "accent": "C9D3E0", "accent2": "7FA7D9",
                 "series": ["C9D3E0", "7FA7D9", "8E9AAF", "5C6B80", "E0C9A6", "A7C4B5"]},
    "ivory": {"bg": "F7F6F3", "panel": "FFFFFF", "title": "1E2430", "text": "3A4150", "muted": "7A8190", "accent": "2F3A4A", "accent2": "B08D57",
              "series": ["2F3A4A", "B08D57", "6E8CA8", "9AA5B1", "C46B4E", "5E8C6A"]},
    "corporate": {"bg": "FFFFFF", "panel": "F2F5F9", "title": "0F2747", "text": "33415C", "muted": "7B879C", "accent": "1F5FAD", "accent2": "18A0A0",
                  "series": ["1F5FAD", "18A0A0", "F2A541", "8B5CF6", "E4572E", "7B879C"]},
}


def create_pptx(spec: dict) -> dict:
    from pptx import Presentation
    from pptx.chart.data import CategoryChartData
    from pptx.dml.color import RGBColor
    from pptx.enum.chart import XL_CHART_TYPE, XL_LEGEND_POSITION
    from pptx.enum.shapes import MSO_SHAPE
    from pptx.enum.text import PP_ALIGN, MSO_ANCHOR
    from pptx.util import Emu, Inches, Pt

    th = THEMES.get(spec.get("theme", "midnight"), THEMES["midnight"])
    C = lambda h: RGBColor(*_hex(h))  # noqa: E731
    prs = Presentation()
    prs.slide_width, prs.slide_height = Inches(13.333), Inches(7.5)
    W, H = prs.slide_width, prs.slide_height
    blank = prs.slide_layouts[6]
    font = spec.get("font", "Calibri")

    def bg(slide):
        f = slide.background.fill
        f.solid()
        f.fore_color.rgb = C(th["bg"])

    def text(slide, x, y, w, h, s, size=18, color=None, bold=False, align=PP_ALIGN.LEFT, anchor=MSO_ANCHOR.TOP, spacing=None):
        tb = slide.shapes.add_textbox(x, y, w, h)
        tf = tb.text_frame
        tf.word_wrap = True
        tf.vertical_anchor = anchor
        tf.margin_left = tf.margin_right = Inches(0.05)
        lines = s if isinstance(s, list) else [s]
        for i, line in enumerate(lines):
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.alignment = align
            r = p.add_run()
            r.text = str(line)
            r.font.size = Pt(size)
            r.font.bold = bold
            r.font.name = font
            r.font.color.rgb = C(color or th["text"])
            if spacing:
                p.space_after = Pt(spacing)
        return tb

    def rect(slide, x, y, w, h, color, shape=MSO_SHAPE.RECTANGLE):
        sh = slide.shapes.add_shape(shape, x, y, w, h)
        sh.fill.solid()
        sh.fill.fore_color.rgb = C(color)
        sh.line.fill.background()
        sh.shadow.inherit = False
        return sh

    def header(slide, title, num):
        rect(slide, Inches(0.6), Inches(0.55), Inches(0.08), Inches(0.62), th["accent2"])
        text(slide, Inches(0.85), Inches(0.42), Inches(11.5), Inches(0.9), title, 30, th["title"], True, anchor=MSO_ANCHOR.MIDDLE)
        text(slide, Inches(11.9), Inches(6.85), Inches(1.0), Inches(0.4), str(num), 11, th["muted"], align=PP_ALIGN.RIGHT)
        if spec.get("footer"):
            text(slide, Inches(0.6), Inches(6.85), Inches(8), Inches(0.4), spec["footer"], 11, th["muted"])

    def bullets(slide, items, x, y, w, h, size=20):
        tb = slide.shapes.add_textbox(x, y, w, h)
        tf = tb.text_frame
        tf.word_wrap = True
        if size == 20 and w > Inches(8):  # full-width list: fewer points get larger type so the slide doesn't look empty
            size = 26 if len(items) <= 3 else 23 if len(items) <= 4 else 20
        for i, it in enumerate(items):
            sub = isinstance(it, dict)
            label = it.get("text", "") if sub else str(it)
            p = tf.paragraphs[0] if i == 0 else tf.add_paragraph()
            p.space_after = Pt(18 if size >= 23 else 12)
            r = p.add_run()
            r.text = "—  " + label if not sub or not it.get("sub") else "      " + label
            r.font.size = Pt(size if not (sub and it.get("sub")) else size - 4)
            r.font.name = font
            r.font.color.rgb = C(th["text"] if not (sub and it.get("sub")) else th["muted"])

    chart_types = {
        "bar": XL_CHART_TYPE.BAR_CLUSTERED, "column": XL_CHART_TYPE.COLUMN_CLUSTERED,
        "stacked_column": XL_CHART_TYPE.COLUMN_STACKED, "line": XL_CHART_TYPE.LINE_MARKERS,
        "pie": XL_CHART_TYPE.PIE, "doughnut": XL_CHART_TYPE.DOUGHNUT, "area": XL_CHART_TYPE.AREA,
    }

    def chart(slide, ch, x, y, w, h):
        data = CategoryChartData()
        data.categories = ch.get("categories", [])
        for s in ch.get("series", []):
            data.add_series(s.get("name", "Series"), [float(v or 0) for v in s.get("values", [])])
        ctype = chart_types.get(ch.get("type", "column"), XL_CHART_TYPE.COLUMN_CLUSTERED)
        gf = slide.shapes.add_chart(ctype, x, y, w, h, data)
        c = gf.chart
        c.font.size = Pt(12)
        c.font.name = font
        c.font.color.rgb = C(th["text"])
        multi = len(ch.get("series", [])) > 1 or ctype in (XL_CHART_TYPE.PIE, XL_CHART_TYPE.DOUGHNUT)
        c.has_legend = multi
        if multi:
            c.legend.position = XL_LEGEND_POSITION.BOTTOM
            c.legend.include_in_layout = False
            c.legend.font.color.rgb = C(th["text"])
        plot = c.plots[0]
        if ctype in (XL_CHART_TYPE.PIE, XL_CHART_TYPE.DOUGHNUT):
            for i, pt in enumerate(plot.series[0].points):
                pt.format.fill.solid()
                pt.format.fill.fore_color.rgb = C(th["series"][i % len(th["series"])])
            plot.has_data_labels = True
            plot.data_labels.number_format = '0%' if ch.get("percent") else 'General'
            plot.data_labels.font.color.rgb = C(th["title"])
        else:
            for i, s in enumerate(plot.series):
                fmt = s.format
                if ctype == XL_CHART_TYPE.LINE_MARKERS:
                    fmt.line.color.rgb = C(th["series"][i % len(th["series"])])
                    fmt.line.width = Pt(2.75)
                else:
                    fmt.fill.solid()
                    fmt.fill.fore_color.rgb = C(th["series"][i % len(th["series"])])
            try:
                c.value_axis.major_gridlines.format.line.color.rgb = C(th["panel"] if th["bg"] != "FFFFFF" else "E3E7ED")
                c.value_axis.format.line.fill.background()
                c.value_axis.tick_labels.font.color.rgb = C(th["muted"])
                c.category_axis.tick_labels.font.color.rgb = C(th["muted"])
                c.category_axis.format.line.color.rgb = C(th["muted"])
            except Exception:
                pass
            if hasattr(plot, "gap_width"):
                plot.gap_width = 70
        if ch.get("title"):
            c.has_title = True
            c.chart_title.text_frame.text = ch["title"]
            r = c.chart_title.text_frame.paragraphs[0].runs[0]
            r.font.size = Pt(14)
            r.font.color.rgb = C(th["title"])
        else:
            c.has_title = False

    def table(slide, t, x, y, w, h):
        headers, rows = t.get("headers", []), t.get("rows", [])
        ncols = max(len(headers), max((len(r) for r in rows), default=1))
        gt = slide.shapes.add_table(len(rows) + (1 if headers else 0), ncols, x, y, w, h).table
        r0 = 0
        if headers:
            for i, hd in enumerate(headers):
                cell = gt.cell(0, i)
                cell.fill.solid()
                cell.fill.fore_color.rgb = C(th["accent"] if th["bg"] != "14161B" else "2B313B")
                cell.text = str(hd)
                run = cell.text_frame.paragraphs[0].runs[0]
                run.font.bold = True
                run.font.size = Pt(14)
                run.font.color.rgb = C("FFFFFF" if th["bg"] != "14161B" else th["title"])
            r0 = 1
        for ri, row in enumerate(rows):
            for ci in range(ncols):
                cell = gt.cell(ri + r0, ci)
                cell.fill.solid()
                cell.fill.fore_color.rgb = C(th["panel"] if ri % 2 == 0 else th["bg"])
                cell.text = "" if ci >= len(row) or row[ci] is None else str(row[ci])
                run = cell.text_frame.paragraphs[0].runs[0] if cell.text_frame.paragraphs[0].runs else None
                if run:
                    run.font.size = Pt(13)
                    run.font.color.rgb = C(th["text"])

    slides = spec.get("slides", [])
    title = spec.get("title", "Presentation")
    num = 0
    # cover
    s = prs.slides.add_slide(blank)
    bg(s)
    rect(s, 0, 0, Inches(0.35), H, th["accent2"])
    rect(s, Inches(0.9), Inches(4.35), Inches(2.2), Inches(0.06), th["accent"])
    text(s, Inches(0.9), Inches(2.0), Inches(11), Inches(2.2), title, 48, th["title"], True, anchor=MSO_ANCHOR.BOTTOM)
    if spec.get("subtitle"):
        text(s, Inches(0.9), Inches(4.6), Inches(11), Inches(1), spec["subtitle"], 22, th["muted"])
    text(s, Inches(0.9), Inches(6.5), Inches(11), Inches(0.5),
         spec.get("byline") or dt.date.today().strftime("%B %d, %Y"), 14, th["muted"])

    for sd in slides:
        num += 1
        lay = sd.get("layout", "bullets")
        s = prs.slides.add_slide(blank)
        bg(s)
        if lay == "section":
            rect(s, Inches(0.9), Inches(3.55), Inches(1.4), Inches(0.06), th["accent2"])
            text(s, Inches(0.9), Inches(2.2), Inches(11.5), Inches(1.3), sd.get("title", ""), 40, th["title"], True, anchor=MSO_ANCHOR.BOTTOM)
            if sd.get("subtitle"):
                text(s, Inches(0.9), Inches(3.8), Inches(11.5), Inches(1), sd["subtitle"], 20, th["muted"])
        elif lay == "quote":
            by = re.search(r'["“”]\s*[–—-]\s*([^"“”]+?)\s*["“”]?$', str(sd.get("quote", "")).strip())
            if by and not sd.get("attribution"):  # attribution written inside the quote: "… odds." – All Might
                sd = {**sd, "attribution": by.group(1), "quote": str(sd["quote"]).strip()[: by.start() + 1]}
            text(s, Inches(1.4), Inches(1.6), Inches(10.5), Inches(3.2), f"“{str(sd.get('quote', '')).strip().strip('\"“”').strip()}”", 34, th["title"], False,
                 PP_ALIGN.LEFT, MSO_ANCHOR.MIDDLE)
            if sd.get("attribution"):
                text(s, Inches(1.4), Inches(5.0), Inches(10.5), Inches(0.6), "— " + sd["attribution"], 18, th["muted"])
        elif lay == "closing":
            text(s, Inches(0.9), Inches(2.4), Inches(11.5), Inches(1.4), sd.get("title", "Thank you"), 48, th["title"], True,
                 PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE)
            if sd.get("subtitle"):
                text(s, Inches(0.9), Inches(3.9), Inches(11.5), Inches(1), sd["subtitle"], 20, th["muted"], align=PP_ALIGN.CENTER)
        else:
            header(s, sd.get("title", ""), num)
            top, left, cw, chh = Inches(1.55), Inches(0.85), Inches(11.65), Inches(5.1)
            if lay == "bullets":
                bullets(s, sd.get("bullets", []), left, top, cw, chh)
            elif lay == "two_column":
                half = Inches(5.6)
                for i, col in enumerate((sd.get("left", {}), sd.get("right", {}))):
                    x = left + i * (half + Inches(0.45))
                    rect(s, x, top, half, chh, th["panel"], MSO_SHAPE.ROUNDED_RECTANGLE).adjustments[0] = 0.04
                    text(s, x + Inches(0.3), top + Inches(0.25), half - Inches(0.6), Inches(0.6), col.get("heading", ""), 22, th["title"], True)
                    n = len(col.get("bullets", []))
                    bullets(s, col.get("bullets", []), x + Inches(0.3), top + Inches(1.0), half - Inches(0.6), chh - Inches(1.2), 20 if n <= 3 else 18)
            elif lay == "chart":
                if sd.get("bullets"):
                    chart(s, sd.get("chart", {}), left, top, Inches(7.6), chh)
                    bullets(s, sd["bullets"], left + Inches(8.0), top + Inches(0.3), Inches(3.6), chh, 16)
                else:
                    chart(s, sd.get("chart", {}), left, top, cw, chh)
            elif lay == "table":
                table(s, sd.get("table", {}), left, top, cw, Inches(0.5) * (len(sd.get("table", {}).get("rows", [])) + 1))
            elif lay == "stats":
                stats = sd.get("stats", [])[:4] or [{"value": "", "label": ""}]
                n = len(stats)
                gap = Inches(0.35)
                bw = int((cw - gap * (n - 1)) / n)
                for i, st in enumerate(stats):
                    x = left + i * (bw + gap)
                    rect(s, x, top + Inches(0.6), bw, Inches(3.2), th["panel"], MSO_SHAPE.ROUNDED_RECTANGLE).adjustments[0] = 0.06
                    text(s, x, top + Inches(1.0), bw, Inches(1.4), st.get("value", ""), 54, th["accent2"], True, PP_ALIGN.CENTER, MSO_ANCHOR.MIDDLE)
                    text(s, x + Inches(0.2), top + Inches(2.5), bw - Inches(0.4), Inches(1.1), st.get("label", ""), 16, th["text"], align=PP_ALIGN.CENTER)
                if sd.get("caption"):
                    text(s, left, top + Inches(4.3), cw, Inches(0.7), sd["caption"], 15, th["muted"])
            elif lay == "timeline":
                steps = sd.get("steps", [])[:6]
                n = max(len(steps), 1)
                y = top + Inches(2.0)
                rect(s, left, y, cw, Inches(0.05), th["muted"])
                seg = int(cw / n)
                for i, st in enumerate(steps):
                    cx = left + seg * i + seg // 2
                    rect(s, cx - Inches(0.16), y - Inches(0.14), Inches(0.33), Inches(0.33), th["accent2"], MSO_SHAPE.OVAL)
                    text(s, cx - seg // 2 + Inches(0.1), y - Inches(1.4), seg - Inches(0.2), Inches(1.1), st.get("label", ""), 18, th["title"], True,
                         PP_ALIGN.CENTER, MSO_ANCHOR.BOTTOM)
                    text(s, cx - seg // 2 + Inches(0.1), y + Inches(0.45), seg - Inches(0.2), Inches(2.2), st.get("detail", ""), 14, th["text"],
                         align=PP_ALIGN.CENTER)
            else:
                bullets(s, sd.get("bullets", []), left, top, cw, chh)
        if sd.get("notes"):
            s.notes_slide.notes_text_frame.text = sd["notes"]

    p = out_path("Presentations", spec.get("filename") or title, ".pptx")
    prs.save(p)
    return {"path": rel(p), "type": "pptx", "title": title, "slides": len(slides) + 1}


# ---------------------------------------------------------------- XLSX

def create_xlsx(spec: dict) -> dict:
    from openpyxl import Workbook
    from openpyxl.chart import BarChart, LineChart, PieChart, Reference, DoughnutChart, AreaChart
    from openpyxl.formatting.rule import DataBarRule
    from openpyxl.styles import Alignment, Border, Font, PatternFill, Side
    from openpyxl.utils import get_column_letter
    from openpyxl.worksheet.table import Table, TableStyleInfo

    wb = Workbook()
    wb.remove(wb.active)
    thin = Side(style="thin", color="D5DAE1")
    fmt_map = {"currency": '"$"#,##0.00', "number": "#,##0.00", "integer": "#,##0", "percent": "0.0%", "date": "yyyy-mm-dd", "text": "@"}

    for si, sh in enumerate(spec.get("sheets", [])):
        ws = wb.create_sheet(re.sub(r"[\[\]:*?/\\]", "", sh.get("name", f"Sheet{si + 1}"))[:31])
        cols = sh.get("columns", [])
        rows = sh.get("rows", [])
        start_row = 1
        if sh.get("title"):
            ws.cell(row=1, column=1, value=sh["title"]).font = Font(size=16, bold=True, color="1E2430")
            if sh.get("subtitle"):
                ws.cell(row=2, column=1, value=sh["subtitle"]).font = Font(size=10, italic=True, color="7A8190")
            start_row = 4
        for kpi_i, kpi in enumerate(sh.get("kpis", [])):  # dashboard tiles
            col = 1 + kpi_i * 2
            ws.cell(row=start_row, column=col, value=kpi.get("label", "")).font = Font(size=9, bold=True, color="7A8190")
            c = ws.cell(row=start_row + 1, column=col, value=kpi.get("value"))
            c.font = Font(size=18, bold=True, color="1F5FAD")
            if kpi.get("format") in fmt_map:
                c.number_format = fmt_map[kpi["format"]]
        if sh.get("kpis"):
            start_row += 3
        hdr_row = start_row
        for ci, col in enumerate(cols, start=1):
            c = ws.cell(row=hdr_row, column=ci, value=col.get("header", f"Column {ci}"))
            c.font = Font(bold=True, color="FFFFFF")
            c.fill = PatternFill("solid", fgColor="2F3A4A")
            c.alignment = Alignment(horizontal="center", vertical="center", wrap_text=True)
            ws.column_dimensions[get_column_letter(ci)].width = col.get("width") or max(12, min(45, len(str(col.get("header", ""))) + 6))
        for ri, row in enumerate(rows, start=hdr_row + 1):
            for ci, v in enumerate(row, start=1):
                if isinstance(v, str) and re.fullmatch(r"\d{4}-\d{2}-\d{2}", v):
                    v = dt.date.fromisoformat(v)
                elif isinstance(v, str) and v.startswith("="):
                    v = v.replace("{r}", str(ri)).replace("{first}", str(hdr_row + 1)).replace("{last}", str(hdr_row + len(rows)))
                c = ws.cell(row=ri, column=ci, value=v)
                c.border = Border(bottom=thin)
                if ci <= len(cols) and cols[ci - 1].get("format") in fmt_map:
                    c.number_format = fmt_map[cols[ci - 1]["format"]]
        last = hdr_row + len(rows)
        if sh.get("totals") and rows and cols:
            last += 1
            ws.cell(row=last, column=1, value="Total").font = Font(bold=True)
            for ci, col in enumerate(cols, start=1):
                if ci == 1:
                    continue
                agg = (sh["totals"] if isinstance(sh["totals"], dict) else {}).get(col.get("header"), "SUM" if col.get("format") in ("currency", "number", "integer") else None)
                if agg:
                    L = get_column_letter(ci)
                    c = ws.cell(row=last, column=ci, value=f"={agg}({L}{hdr_row + 1}:{L}{last - 1})")
                    c.font = Font(bold=True)
                    c.border = Border(top=Side(style="double", color="2F3A4A"))
                    if col.get("format") in fmt_map:
                        c.number_format = fmt_map[col["format"]]
        if cols and rows and sh.get("as_table", True) and not sh.get("totals"):
            ref = f"A{hdr_row}:{get_column_letter(len(cols))}{hdr_row + len(rows)}"
            tname = re.sub(r"\W", "", ws.title) or f"T{si}"
            tbl = Table(displayName=f"tbl_{tname}_{si}", ref=ref)
            tbl.tableStyleInfo = TableStyleInfo(name="TableStyleMedium2", showRowStripes=True)
            ws.add_table(tbl)
            # re-apply header style after table (table styles also style headers)
        ws.freeze_panes = ws.cell(row=hdr_row + 1, column=1)
        for db in sh.get("data_bars", []):  # column headers to visualise with data bars
            if db in [c.get("header") for c in cols]:
                ci = [c.get("header") for c in cols].index(db) + 1
                L = get_column_letter(ci)
                ws.conditional_formatting.add(f"{L}{hdr_row + 1}:{L}{hdr_row + len(rows)}",
                                              DataBarRule(start_type="min", end_type="max", color="7FA7D9"))
        for ch in sh.get("charts", []):
            kind = ch.get("type", "column")
            if kind == "pie":
                chart = PieChart()
            elif kind == "doughnut":
                chart = DoughnutChart()
            elif kind == "line":
                chart = LineChart()
            elif kind == "area":
                chart = AreaChart()
            else:
                chart = BarChart()
                chart.type = "bar" if kind == "bar" else "col"
                if ch.get("stacked"):
                    chart.grouping = "stacked"
                    chart.overlap = 100
            chart.title = ch.get("title")
            chart.height, chart.width = ch.get("height", 8), ch.get("width", 16)
            headers = [c.get("header") for c in cols]
            cat_col = headers.index(ch["category_column"]) + 1 if ch.get("category_column") in headers else 1
            n = len(rows)
            for vc in ch.get("value_columns", headers[1:2]):
                if vc not in headers:
                    continue
                ci = headers.index(vc) + 1
                chart.add_data(Reference(ws, min_col=ci, min_row=hdr_row, max_row=hdr_row + n), titles_from_data=True)
            chart.set_categories(Reference(ws, min_col=cat_col, min_row=hdr_row + 1, max_row=hdr_row + n))
            anchor = ch.get("anchor") or f"{get_column_letter(len(cols) + 2)}{hdr_row}"
            ws.add_chart(chart, anchor)
        for cell_ref, formula in (sh.get("cells") or {}).items():  # free-form cells, e.g. {"H2": "=SUM(B:B)"}
            ws[cell_ref] = formula
    if not wb.sheetnames:
        wb.create_sheet("Sheet1")
    title = spec.get("title") or spec.get("filename") or "Workbook"
    p = out_path("Spreadsheets", spec.get("filename") or title, ".xlsx")
    wb.save(p)
    return {"path": rel(p), "type": "xlsx", "title": title, "sheets": wb.sheetnames}


# ---------------------------------------------------------------- PDF

def create_pdf(spec: dict) -> dict:
    from reportlab.lib import colors
    from reportlab.lib.enums import TA_LEFT
    from reportlab.lib.pagesizes import A4
    from reportlab.lib.styles import ParagraphStyle, getSampleStyleSheet
    from reportlab.lib.units import cm
    from reportlab.platypus import ListFlowable, ListItem, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    from xml.sax.saxutils import escape

    title = spec.get("title", "Document")
    p = out_path("Documents", spec.get("filename") or title, ".pdf")
    ss = getSampleStyleSheet()
    accent = colors.HexColor(spec.get("accent_color", "#2F3A4A"))
    st_title = ParagraphStyle("T", parent=ss["Title"], fontName="Helvetica-Bold", fontSize=24, textColor=accent, alignment=TA_LEFT, spaceAfter=6)
    st_sub = ParagraphStyle("S", parent=ss["Normal"], fontSize=12, textColor=colors.HexColor("#6B7280"), spaceAfter=14)
    st_h = ParagraphStyle("H", parent=ss["Heading2"], fontName="Helvetica-Bold", textColor=accent, spaceBefore=12, spaceAfter=6)
    st_b = ParagraphStyle("B", parent=ss["Normal"], fontSize=10.5, leading=15, spaceAfter=6)
    story = [Paragraph(escape(title), st_title)]
    if spec.get("subtitle"):
        story.append(Paragraph(escape(spec["subtitle"]), st_sub))
    story.append(Paragraph(f"{escape(spec.get('author', 'Prepared by BYTESTEIN'))} · {dt.date.today().strftime('%B %d, %Y')}", st_sub))
    for s in spec.get("sections", []):
        if s.get("heading"):
            story.append(Paragraph(escape(s["heading"]), st_h))
        for para in s.get("paragraphs", []) or []:
            story.append(Paragraph(re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", escape(para)), st_b))
        if s.get("bullets"):
            story.append(ListFlowable([ListItem(Paragraph(escape(str(b)), st_b)) for b in s["bullets"]], bulletType="bullet", start="•"))
        if s.get("table"):
            t = s["table"]
            data = ([t.get("headers")] if t.get("headers") else []) + [[("" if v is None else str(v)) for v in r] for r in t.get("rows", [])]
            tbl = Table(data, repeatRows=1 if t.get("headers") else 0)
            tbl.setStyle(TableStyle([
                ("BACKGROUND", (0, 0), (-1, 0), accent), ("TEXTCOLOR", (0, 0), (-1, 0), colors.white),
                ("FONTNAME", (0, 0), (-1, 0), "Helvetica-Bold"), ("FONTSIZE", (0, 0), (-1, -1), 9.5),
                ("ROWBACKGROUNDS", (0, 1), (-1, -1), [colors.white, colors.HexColor("#F2F4F7")]),
                ("GRID", (0, 0), (-1, -1), 0.25, colors.HexColor("#D5DAE1")), ("VALIGN", (0, 0), (-1, -1), "TOP"),
                ("TOPPADDING", (0, 0), (-1, -1), 5), ("BOTTOMPADDING", (0, 0), (-1, -1), 5),
            ]))
            story += [Spacer(1, 6), tbl, Spacer(1, 10)]

    def footer(canvas, doc):
        canvas.saveState()
        canvas.setFont("Helvetica", 8.5)
        canvas.setFillColor(colors.HexColor("#8A9099"))
        canvas.drawCentredString(A4[0] / 2, 1.2 * cm, str(doc.page))
        canvas.restoreState()

    SimpleDocTemplate(str(p), pagesize=A4, leftMargin=2.2 * cm, rightMargin=2.2 * cm, topMargin=2 * cm, bottomMargin=2 * cm,
                      title=title, author="BYTESTEIN").build(story, onFirstPage=footer, onLaterPages=footer)
    return {"path": rel(p), "type": "pdf", "title": title}


# ---------------------------------------------------------------- readers

def extract_text(data: bytes, filename: str, limit: int = 60000) -> str:
    ext = Path(filename).suffix.lower()
    try:
        if ext == ".pdf":
            from pypdf import PdfReader
            r = PdfReader(io.BytesIO(data))
            parts = [f"[Page {i + 1}]\n{pg.extract_text() or ''}" for i, pg in enumerate(r.pages)]
            text = "\n\n".join(parts)
            if not text.replace("[Page", "").strip(" \n0123456789]"):
                text = "(This PDF has no extractable text; it may be scanned images.)"
        elif ext == ".docx":
            from docx import Document
            d = Document(io.BytesIO(data))
            lines = [p.text for p in d.paragraphs]
            for t in d.tables:
                for row in t.rows:
                    lines.append(" | ".join(c.text for c in row.cells))
            text = "\n".join(lines)
        elif ext == ".pptx":
            from pptx import Presentation
            prs = Presentation(io.BytesIO(data))
            out = []
            for i, s in enumerate(prs.slides, 1):
                texts = [sh.text_frame.text for sh in s.shapes if sh.has_text_frame and sh.text_frame.text.strip()]
                out.append(f"[Slide {i}] " + " / ".join(texts))
            text = "\n".join(out)
        elif ext == ".xlsx":
            from openpyxl import load_workbook
            wb = load_workbook(io.BytesIO(data), data_only=False, read_only=True)
            out = []
            for ws in wb.worksheets:
                out.append(f"[Sheet {ws.title}]")
                for i, row in enumerate(ws.iter_rows(values_only=True)):
                    if i > 300:
                        out.append("…(truncated)")
                        break
                    if any(v is not None for v in row):
                        out.append(" | ".join("" if v is None else str(v) for v in row))
            text = "\n".join(out)
        elif ext == ".csv":
            text = "\n".join(" | ".join(r) for r in csv.reader(io.StringIO(data.decode("utf-8", "replace"))))
        elif ext in (".txt", ".md", ".json", ".html", ".xml", ".log"):
            text = data.decode("utf-8", "replace")
        else:
            return f"(Cannot extract text from {ext} files.)"
    except Exception as e:  # corrupt or encrypted file
        return f"(Could not read {filename}: {e})"
    if len(text) > limit:
        text = text[:limit] + f"\n…(truncated, {len(text)} characters total)"
    return text


def outline(path: Path) -> dict:
    """Light preview for the Files window."""
    text = extract_text(path.read_bytes(), path.name, limit=4000)
    return {"preview": text}


def to_json(obj) -> str:
    return json.dumps(obj, ensure_ascii=False, default=str)
