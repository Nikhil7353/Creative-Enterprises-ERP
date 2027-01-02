"""A payment receipt on the company letterhead. Its number is the payment's own number, e.g. PAY-2027-001."""

import re
from decimal import Decimal
from io import BytesIO

from django.http import FileResponse
from rest_framework.response import Response

from .models import QuotationSettings, SalesPaymentCollection
from .quotation_pdf import ASSETS, BLUE, PdfNotPossible, _day, _letters, amount_in_words, indian_amount, pdf_text

CANNOT_SHOW = "This receipt has letters (for example Marathi or Hindi) that the PDF cannot show. Write the company, lead and account names in English letters, then try again."


def _so_far(payment) -> Decimal:
    """Received on the lead up to and including this payment, so an old receipt does not change later."""
    rows = payment.lead.sales_collections.values_list("payment_date", "id", "amount_inr")
    return sum((amount for day, pk, amount in rows if (day, pk) <= (payment.payment_date, payment.id)), Decimal("0.00"))


def receipt_pdf(payment) -> bytes:
    try:
        from reportlab.lib import colors
        from reportlab.lib.enums import TA_CENTER, TA_RIGHT
        from reportlab.lib.pagesizes import A4
        from reportlab.lib.styles import ParagraphStyle
        from reportlab.platypus import Image, Paragraph, SimpleDocTemplate, Spacer, Table, TableStyle
    except ImportError as exc:
        raise PdfNotPossible(
            "The PDF tool is not installed on this computer yet. Run scripts\\migrate.cmd once, then try again."
        ) from exc
    _letters()

    def text(value):
        return pdf_text(value, CANNOT_SHOW)

    def style(font="Carlito", size=11, align=0, lead=1.35):
        return ParagraphStyle("r", fontName=font, fontSize=size, leading=size * lead, alignment=align)

    P, black = Paragraph, colors.black
    plain, bold, small = style(), style("Carlito-Bold"), style(size=10, align=TA_CENTER)
    head_small = style("QuoteHead", 9.5, TA_CENTER, 1.4)
    margin = 14 * 72 / 25.4
    width = A4[0] - 2 * margin
    sides = [("BOX", (0, 0), (-1, -1), 1.5, black), ("VALIGN", (0, 0), (-1, -1), "MIDDLE")]

    def pad(x, y):
        return [(f"{side}PADDING", (0, 0), (-1, -1), x if side in ("LEFT", "RIGHT") else y) for side in ("LEFT", "RIGHT", "TOP", "BOTTOM")]

    h, customer, lead = QuotationSettings.load(), payment.customer, payment.lead
    about = [P(text(h.company_name), style("QuoteHead", 14.5, TA_CENTER)),
             P(text(h.address) + (f", Tel: {text(h.phone)}" if h.phone else ""), head_small)]
    if h.gstin:
        about.append(P(f"GSTIN: {text(h.gstin)}", head_small))
    letterhead = Table([[Image(str(ASSETS / "logo.png"), 63, 63), about, ""]], colWidths=[width * w for w in (0.14, 0.72, 0.14)],
                       style=TableStyle([*sides, *pad(4, 6)]))
    title = Table([[P("PAYMENT RECEIPT", style("QuoteHead", 15, TA_CENTER, 1.2))]], colWidths=[width],
                  style=TableStyle([*sides, *pad(4, 5), ("BACKGROUND", (0, 0), (-1, -1), BLUE)]))

    address = customer.billing_address or customer.address or ", ".join(p for p in (customer.city, customer.pincode) if p)
    method = payment.method_label + (f", reference {payment.reference_no}" if payment.reference_no else "")
    towards = payment.payment_type
    if lead:
        towards += f" for {lead.title} ({lead.lead_code})"
    elif payment.invoice_id:
        towards += f" for invoice {payment.invoice.invoice_number}"
    rows = [
        ("Receipt no.", text(payment.collection_number)),
        ("Date", _day(payment.payment_date)),
        ("Received from", f"<b>{text(customer.name)}</b>" + (f"<br/>{text(address)}" if address else "")
         + (f"<br/>GSTIN: {text(customer.gstin)}" if customer.gstin else "")),
        ("Amount", f"<b>Rs. {indian_amount(payment.amount_inr)}</b>"),
        ("In words", f"Rupees {amount_in_words(payment.amount_inr)}"),
        ("Paid by", text(method)),
        ("Towards", text(towards)),
    ]
    if payment.paid_to:
        rows.insert(-1, ("Received by", text(payment.paid_to)))
    details = Table([[P(label, bold), P(value, plain)] for label, value in rows], colWidths=[width * 0.24, width * 0.76],
                    style=TableStyle([*sides, *pad(9, 6), ("INNERGRID", (0, 0), (-1, -1), 0.5, colors.HexColor("#8b98a5")),
                                      ("VALIGN", (0, 0), (-1, -1), "TOP")]))
    story = [letterhead, title, details]

    if lead and lead.deal_value_inr is not None:
        so_far = _so_far(payment)
        cells = [("Order value", lead.deal_value_inr), ("Received so far", so_far), ("Balance", max(lead.deal_value_inr - so_far, Decimal("0")))]
        story.append(Table(
            [[[P(label, small), P(f"Rs. {indian_amount(value)}", style("Carlito-Bold", 12, TA_CENTER))] for label, value in cells]],
            colWidths=[width / 3] * 3, style=TableStyle([*sides, *pad(6, 6), ("INNERGRID", (0, 0), (-1, -1), 0.5, black)])))

    sign = [P(f"For {text(h.company_name)}", style("Carlito-Bold", align=TA_RIGHT)), Spacer(1, 34), P("Authorised signatory", style(align=TA_RIGHT))]
    story.append(Table([[sign]], colWidths=[width], style=TableStyle([*sides, *pad(10, 8)])))
    note = "This is a computer generated receipt."
    if payment.status != SalesPaymentCollection.STATUS_VERIFIED:
        note = "This receipt is subject to the payment being credited to our bank account. " + note
    story += [Spacer(1, 6), P(note, small)]

    out = BytesIO()
    SimpleDocTemplate(
        out, pagesize=A4, leftMargin=margin - 6, rightMargin=margin - 6, topMargin=margin, bottomMargin=margin,
        title=f"Receipt {payment.collection_number} {customer.name}", author=h.company_name,
    ).build(story)
    return out.getvalue()


def receipt_file(payment):
    try:
        content = receipt_pdf(payment)
    except PdfNotPossible as exc:
        return Response({"detail": str(exc)}, status=422)
    name = re.sub(r'[\\/:*?"<>|\x00-\x1f]+', "-", f"Receipt {payment.collection_number} {payment.customer.name}").strip()
    return FileResponse(BytesIO(content), as_attachment=True, filename=f"{name}.pdf", content_type="application/pdf")
