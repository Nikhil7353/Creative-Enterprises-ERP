"""The quotation as a PDF file, in the same format as the print page (QuotationPrintPage.tsx)."""

import re
from datetime import date, datetime
from decimal import Decimal
from functools import lru_cache
from io import BytesIO
from pathlib import Path
from xml.sax.saxutils import escape

from django.utils import timezone

ASSETS = Path(__file__).resolve().parent / "pdf_assets"
BLUE = "#b8cce4"
FINAL = ("Approved", "Accepted")

ONES = ["", "One", "Two", "Three", "Four", "Five", "Six", "Seven", "Eight", "Nine", "Ten", "Eleven", "Twelve", "Thirteen",
        "Fourteen", "Fifteen", "Sixteen", "Seventeen", "Eighteen", "Nineteen"]
TENS = ["", "", "Twenty", "Thirty", "Forty", "Fifty", "Sixty", "Seventy", "Eighty", "Ninety"]


class PdfNotPossible(Exception):
    """The message is shown to the person who pressed Download PDF."""


def _words(n: int) -> str:
    for size, name in ((10_000_000, "Crore"), (100_000, "Lakh"), (1000, "Thousand"), (100, "Hundred")):
        if n >= size:
            return f"{_words(n // size)} {name} {_words(n % size)}".strip()
    return f"{TENS[n // 10]} {ONES[n % 10]}".strip() if n >= 20 else ONES[n]


def amount_in_words(value) -> str:
    """Same wording as amountInWords.ts on the print page."""
    rupees, paise = divmod(int((Decimal(value) * 100).quantize(Decimal(1))), 100)
    return f"{_words(rupees) or 'Zero'}{f' and {_words(paise)} Paise' if paise else ''} Only"


def indian_amount(value) -> str:
    """107500 -> 1,07,500 and 1234.5 -> 1,234.50"""
    whole, _, paise = f"{Decimal(value):.2f}".partition(".")
    head, tail = whole[:-3], whole[-3:]
    if head:
        tail = f"{re.sub(r'(?<=[0-9])(?=([0-9]{2})+$)', ',', head)},{tail}"
    return tail if paise == "00" else f"{tail}.{paise}"


def _day(value) -> str:
    if not value:
        return "-"
    if isinstance(value, str):
        value = datetime.fromisoformat(value) if len(value) > 10 else date.fromisoformat(value)
    if isinstance(value, datetime):
        value = timezone.localtime(value)
    return value.strftime("%d-%b-%y")


def quote_label(doc: dict) -> str:
    return doc["quote_number"] + (f" Rev {doc['version']}" if doc["version"] > 1 else "")


@lru_cache(maxsize=1)
def _letters() -> frozenset:
    """Registers the fonts once; returns every character they can all show."""
    from reportlab.lib.fonts import addMapping
    from reportlab.pdfbase import pdfmetrics
    from reportlab.pdfbase.ttfonts import TTFont

    fonts = {"Carlito": "Carlito-Regular", "Carlito-Bold": "Carlito-Bold", "Carlito-BoldItalic": "Carlito-BoldItalic",
             "QuoteHead": "DejaVuSerif-Bold"}
    shared = None
    for name, file in fonts.items():
        font = TTFont(name, str(ASSETS / f"{file}.ttf"))
        pdfmetrics.registerFont(font)
        known = set(font.face.charToGlyph)
        shared = known if shared is None else shared & known
    for name in fonts:
        addMapping(name, 0, 0, name)
    addMapping("Carlito", 1, 0, "Carlito-Bold")
    return frozenset(shared)


def pdf_text(value, cannot_show: str) -> str:
    """Typed text made safe for the PDF. Letters the fonts cannot show stop it, instead of printing empty boxes."""
    known = _letters()
    value = str(value or "").replace("\r\n", "\n").replace("\t", " ").replace("\u2300", "\u00d8")
    value = "".join(c for c in value if c == "\n" or c.isprintable())
    if any(ord(c) not in known for c in value if c != "\n"):
        raise PdfNotPossible(cannot_show)
    return escape(value).replace("\n", "<br/>")


def quotation_pdf(doc: dict) -> bytes:
    """`doc` is what quotation_document() returns."""
    try:
        from reportlab.lib import colors
        from reportlab.lib.enums import TA_CENTER
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.styles import ParagraphStyle
        from reportlab.platypus import BaseDocTemplate, Frame, Image, PageBreak, PageTemplate, Paragraph, Table, TableStyle
    except ImportError as exc:
        raise PdfNotPossible(
            "The PDF tool is not installed on this computer yet. Run scripts\\migrate.cmd once, then try again."
        ) from exc

    _letters()

    def text(value) -> str:
        return pdf_text(value, (
            "This quotation has letters (for example Marathi or Hindi) that Download PDF cannot show. "
            "Press Print and choose “Save as PDF” instead."
        ))

    def style(font="Carlito-Bold", size=9.75, center=False, lead=1.32):
        return ParagraphStyle("q", fontName=font, fontSize=size, leading=size * lead, alignment=TA_CENTER if center else 0)

    bold, mid = style(), style(center=True)
    cell, cell_head = style("Carlito", 10.5, True), style("Carlito-Bold", 10.1, True)
    note = style("Carlito", 10.5, True)
    P = Paragraph

    margin = 14 * 72 / 25.4
    width = A4[0] - 2 * margin
    edge, thin, thick = 1.9, 0.75, 1.5
    black = colors.black
    sides = [("LINEBEFORE", (0, 0), (0, -1), edge, black), ("LINEAFTER", (-1, 0), (-1, -1), edge, black)]

    def pad(x=3.75, y=2.25):
        return [("LEFTPADDING", (0, 0), (-1, -1), x), ("RIGHTPADDING", (0, 0), (-1, -1), x),
                ("TOPPADDING", (0, 0), (-1, -1), y), ("BOTTOMPADDING", (0, 0), (-1, -1), y)]

    def table(rows, widths, extra, x=3.75, y=2.25, **kw):
        return Table(rows, colWidths=[w * width for w in widths], style=TableStyle([*pad(x, y), *extra]), **kw)

    h, customer = doc["letterhead"], doc["customer"]
    number = quote_label(doc)
    dash = lambda value: text(value) or "-"  # noqa: E731

    title = table([[P("QUOTATION", style("QuoteHead", 20, True, 1.2))]], [1], [
        *sides, ("BACKGROUND", (0, 0), (-1, -1), BLUE), ("LINEABOVE", (0, 0), (-1, 0), edge, black),
        ("LINEBELOW", (0, 0), (-1, -1), edge, black)], y=4)

    head_small = style("QuoteHead", 9.5, True, 1.4)
    about = [P(text(h["company_name"]), style("QuoteHead", 14.5, True)),
             P(text(h["address"]) + (f", Tel: {text(h['phone'])}" if h["phone"] else ""), head_small)]
    if h["gstin"]:
        about.append(P(f"GSTIN: {text(h['gstin'])}", head_small))
    head = table([[Image(str(ASSETS / "logo.png"), 63, 63), about, ""]], [0.14, 0.72, 0.14],
                 [*sides, ("VALIGN", (0, 0), (-1, -1), "MIDDLE")], y=4.5)

    meta_rows = [
        ("Quotation No:", text(number), "Delivery Term", dash(doc["delivery_term"]), "Payment Mode:", dash(doc["payment_mode"])),
        ("Quotation Date:", _day(doc["date"]), "Despatch Mode", dash(doc["despatch_mode"]), "Payment term:", dash(doc["payment_term"])),
        ("Enq Ref:", dash(doc["enquiry_ref"]), "Vendor Code", dash(doc["vendor_code"]), "Quote validity:", dash(doc["quote_validity"])),
        ("Enq Date:", _day(doc["enquiry_date"]), "State Code", dash(customer["state_code"]), "Destination:", dash(doc["destination"])),
    ]
    meta = table([[P(v, mid if i % 2 else bold) for i, v in enumerate(row)] for row in meta_rows], [0.15, 0.1833] * 3, [
        ("GRID", (0, 0), (-1, -1), thin, black), ("LINEABOVE", (0, 0), (-1, 0), thick, black),
        ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), *sides])

    def state_line(with_code):
        return f"State: {dash(customer['state'])}", f"Code: {dash(customer['state_code'])}" if with_code else ""

    quote_to = [P("Quote To,", bold), P(f"Name: {text(customer['name'])}", bold), P(f"Address: {dash(customer['address'])}", bold)]
    ship_to = [P("Ship To,", bold), P(text(doc["ship_to"]) or "Name: Same As Quote To", bold)]
    left_state = [P(v, bold) for v in state_line(True)]
    right_state = [P(state_line(False)[0] if not doc["ship_to"] else "", bold), ""]
    parties = table([[quote_to, "", ship_to, ""], [*left_state, *right_state]], [0.36, 0.14, 0.36, 0.14], [
        ("SPAN", (0, 0), (1, 0)), ("SPAN", (2, 0), (3, 0)), ("VALIGN", (0, 0), (-1, -1), "TOP"),
        ("LINEABOVE", (0, 1), (1, 1), thin, black), *([] if doc["ship_to"] else [("LINEABOVE", (2, 1), (3, 1), thin, black)]),
        ("LINEBEFORE", (2, 0), (2, -1), thick, black), ("BOTTOMPADDING", (0, 0), (-1, 0), 9), *sides])

    rows = [[P(v, cell_head) for v in ("Sr. No.", "Product Description/Services", "Qty", "Unit", "Rate", "Total")]]
    for i, line in enumerate(doc["lines"], 1):
        detail = f"<br/>{text(line['detail'])}" if line["detail"] else ""
        rows.append([P(v, cell) for v in (str(i), text(line["description"]) + detail, text(line["quantity"]), text(line["unit"]),
                                          indian_amount(line["rate"]), indian_amount(line["amount"]))])
    lines = table(rows, [0.10, 0.42, 0.09, 0.09, 0.15, 0.15], [
        ("GRID", (0, 0), (-1, -1), thin, black), ("LINEABOVE", (0, 0), (-1, 0), thick, black),
        ("BACKGROUND", (0, 0), (-1, 0), BLUE), ("VALIGN", (0, 0), (-1, -1), "MIDDLE"), *sides,
    ], y=6.5, repeatRows=1)

    bank = [P("Bank Details:", bold)]
    for label, key in (("Bank Name:", "bank_name"), ("A/c No.", "bank_account_no"), ("Branch &amp; IFS Code:", "bank_branch_ifsc")):
        if h[key]:
            bank.append(P(f"{label} {text(h[key])}", bold))
    gst = P(text(h["gst_text"]), style("Carlito", center=True))
    foot = table([
        [P(f"Rupees: {amount_in_words(doc['total'])}", bold), P("SGST", mid), gst],
        ["", P("CGST", mid), gst],
        ["", P("Total Amount after Tax:", bold), P(indian_amount(doc["total"]), mid)],
        ["", P("GST on Reverse Charge", bold), ""],
        [bank, "", ""],
        ["", P("Authorised signatory", mid), ""],
    ], [0.52, 0.2976, 0.1824], [
        ("SPAN", (0, 0), (0, 3)), ("SPAN", (0, 4), (0, 5)), ("SPAN", (1, 4), (2, 4)), ("SPAN", (1, 5), (2, 5)),
        ("VALIGN", (0, 0), (0, 3), "TOP"), ("TOPPADDING", (0, 0), (0, 0), 10), ("VALIGN", (0, 4), (0, 5), "BOTTOM"),
        ("VALIGN", (1, 0), (2, 3), "MIDDLE"), ("GRID", (1, 0), (2, 3), thin, black), ("LINEBEFORE", (1, 0), (1, -1), thick, black),
        ("LINEABOVE", (1, 5), (2, 5), thick, black), ("LINEBELOW", (0, -1), (-1, -1), edge, black),
        ("NOSPLIT", (0, 0), (-1, -1)), *sides,
    ], rowHeights=[None, None, None, None, 62, None])

    story = [title, head, meta, parties, lines, foot,
             P("This is computer generated document hence no signature required.", note)]

    clauses = [b.strip() for b in re.split(r"\n\s*\n", h["terms"].replace("\r\n", "\n")) if b.strip()]
    if clauses:
        heading, body = style("Carlito-BoldItalic", 10.5), style("Carlito", 10.1, lead=1.35)
        terms = [["", P("Standard Terms And Conditions:", style("Carlito-BoldItalic", 11.25))]]
        for i, block in enumerate(clauses, 1):
            name, _, rest = block.partition("\n")
            detail = rest.replace("\n", " ")
            terms.append([P(f"{i}.", heading), [P(text(name), heading), *([P(text(detail), body)] if rest else [])]])
        story += [PageBreak(), table(terms, [0.055, 0.945], [
            ("VALIGN", (0, 0), (-1, -1), "TOP"), ("LEFTPADDING", (0, 0), (0, -1), 12),
            ("RIGHTPADDING", (1, 0), (1, -1), 12), ("LINEABOVE", (0, 0), (-1, 0), edge, black),
            ("LINEBELOW", (0, -1), (-1, -1), edge, black), *sides], x=2, y=4, splitInRow=1),
            P("!!Thank you for having business with us!!", style("Carlito-Bold", 10.5, True))]

    stamp = None if doc["status"] in FINAL else "SUPERSEDED" if doc["status"] == "Superseded" else "NOT APPROVED"

    def draw_stamp(canvas, _):
        if stamp:
            canvas.saveState()
            canvas.translate(A4[0] / 2, A4[1] * 0.55)
            canvas.rotate(28)
            canvas.setFillColor(colors.HexColor("#b91c1c"), alpha=0.18)
            canvas.setFont("Carlito-Bold", 62)
            canvas.drawCentredString(0, -20, stamp)
            canvas.restoreState()

    out = BytesIO()
    pdf = BaseDocTemplate(out, pagesize=A4, title=f"Quotation {number} {customer['name']}", author=h["company_name"])
    frame = Frame(margin, margin, width, A4[1] - 2 * margin, leftPadding=0, rightPadding=0, topPadding=0, bottomPadding=0)
    pdf.addPageTemplates(PageTemplate(frames=[frame], onPageEnd=draw_stamp))
    pdf.build(story)
    return out.getvalue()


def pdf_file_name(doc: dict) -> str:
    """Matches the name the print page suggests, without characters Windows refuses."""
    name = f"Quotation {quote_label(doc)} {doc['customer']['name']}"
    return re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "-", name).strip() + ".pdf"
